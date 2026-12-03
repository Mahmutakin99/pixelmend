import {forwardRef, useEffect, useImperativeHandle, useRef, type ReactNode} from 'react';
import type {Point, Stroke} from '../document';
import {type Camera, actualPixelsScale, clampPan, fittedSize, wheelFactor, zoomAt} from './camera';
import {drawPath, drawSegment, drawStrokes, type Layer} from './brush';

export const PREVIEW_MAX_EDGE = 2048;
export type Tool = {target: Layer; mode: 'draw' | 'erase' | 'pick'; size: number; color: string; opacity: number};
export type Photo = {uri: string; width: number; height: number};

export type CameraState = Camera & {actual: number};
type Listener = () => void;
export class CameraStore {
  private value: CameraState = {scale: 1, x: 0, y: 0, actual: 1};
  private listeners = new Set<Listener>();
  get = () => this.value;
  subscribe = (listener: Listener) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  set(value: CameraState) { this.value = value; for (const listener of this.listeners) listener(); }
}

export type ViewportHandle = {
  fit(): void;
  actualPixels(): void;
  zoomBy(factor: number): void;
  resync(): void;
  camera: CameraStore;
};

type Props = {
  camera?: CameraStore;
  photo: Photo;
  /** Shown instead of the photo (result preview); layers hide while it is visible. */
  displayUri?: string;
  /** Pixel size of displayUri when it differs from the photo (rotation, straighten). */
  displaySize?: {width: number; height: number};
  /** Rendered inside the transformed canvas (e.g. the crop frame). */
  overlay?: ReactNode;
  /** Fetch true-resolution pixels for a visible image region when zoomed past the preview. */
  detail?(rect: {x: number; y: number; w: number; h: number}, width: number): Promise<string>;
  /** With a result showing: fraction (0..1) of the width that reveals the original. */
  compareSplit?: number | null;
  paint: Stroke[];
  selection: Stroke[];
  tool: Tool | null;
  enabled: boolean;
  sensitivity: number;
  onStroke(target: Layer, stroke: Stroke): void;
  onPick?(point: Point): void;
  onCompareSplit?(split: number): void;
  label: string;
};

function previewSize(width: number, height: number) {
  const scale = Math.min(1, PREVIEW_MAX_EDGE / Math.max(width, height));
  return {width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scale};
}

const editsText = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/**
 * Imperative editor surface. React renders the DOM once per document/tool change;
 * pointer moves, zoom and panning write styles directly and never re-render React.
 */
export const Viewport = forwardRef<ViewportHandle, Props>(function Viewport(props, ref) {
  const stage = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null);
  const paintCanvas = useRef<HTMLCanvasElement>(null), liveCanvas = useRef<HTMLCanvasElement>(null), maskCanvas = useRef<HTMLCanvasElement>(null);
  const ring = useRef<HTMLDivElement>(null), split = useRef<HTMLDivElement>(null), detail = useRef<HTMLDivElement>(null);
  const detailState = useRef({timer: 0 as ReturnType<typeof setTimeout> | 0, request: 0}).current;
  const latest = useRef(props);
  latest.current = props;
  const own = useRef(new CameraStore()).current;
  const store = props.camera ?? own;
  const state = useRef({
    camera: {scale: 1, x: 0, y: 0} as Camera,
    fitted: {width: 1, height: 1}, stage: {width: 1, height: 1},
    frame: 0, pending: false,
    drawn: {paint: [] as Stroke[], selection: [] as Stroke[]},
    committed: new Set<string>(),
    active: null as null | {pointer: number; target: Layer; stroke: Stroke; live: boolean},
    pan: null as null | {pointer: number; x: number; y: number; camera: Camera},
    space: false, photoKey: '',
  }).current;

  const apply = () => {
    state.pending = false;
    const element = content.current;
    if (!element) return;
    const {camera, fitted} = state;
    element.style.width = `${fitted.width}px`;
    element.style.height = `${fitted.height}px`;
    element.style.transform = `translate(-50%, -50%) translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
    // Controls inside the zoomed canvas (compare handle) keep their on-screen size.
    element.style.setProperty('--unzoom', String(1 / camera.scale));
    const photo = latest.current.photo;
    store.set({...camera, actual: camera.scale / actualPixelsScale(photo, fitted)});
    // Show crisp source pixels once each image pixel spans several screen pixels.
    element.dataset.pixelated = camera.scale * fitted.width / previewSize(photo.width, photo.height).width >= 3 ? 'true' : 'false';
    scheduleDetail();
  };
  // Once each preview pixel spans more than one screen pixel, load the visible region at true resolution.
  const scheduleDetail = () => {
    clearTimeout(detailState.timer as ReturnType<typeof setTimeout>);
    detailState.timer = setTimeout(loadDetail, 160);
  };
  const loadDetail = () => {
    const image = detail.current, element = content.current, host = stage.current, {photo, detail: fetchDetail, displayUri} = latest.current;
    if (!image || !element || !host) return;
    const ratio = window.devicePixelRatio || 1;
    const screenPerImage = state.camera.scale * state.fitted.width / photo.width * ratio;
    if (!fetchDetail || displayUri || screenPerImage <= previewSize(photo.width, photo.height).scale * 1.05) { image.hidden = true; return; }
    const rect = element.getBoundingClientRect(), view = host.getBoundingClientRect();
    const left = Math.max(rect.left, view.left), top = Math.max(rect.top, view.top);
    const right = Math.min(rect.right, view.right), bottom = Math.min(rect.bottom, view.bottom);
    if (right <= left || bottom <= top) { image.hidden = true; return; }
    const sx = photo.width / rect.width, sy = photo.height / rect.height;
    const x = Math.max(0, Math.floor((left - rect.left) * sx)), y = Math.max(0, Math.floor((top - rect.top) * sy));
    const w = Math.min(photo.width - x, Math.ceil((right - left) * sx) + 1), h = Math.min(photo.height - y, Math.ceil((bottom - top) * sy) + 1);
    const width = Math.max(1, Math.min(w, Math.round((right - left) * ratio)));
    const request = ++detailState.request;
    fetchDetail({x, y, w, h}, width).then(uri => {
      if (request !== detailState.request || !detail.current) return;
      const target = detail.current, loader = new Image();
      loader.onload = () => {
        if (request !== detailState.request) return;
        Object.assign(target.style, {left: `${x / photo.width * 100}%`, top: `${y / photo.height * 100}%`, width: `${w / photo.width * 100}%`, height: `${h / photo.height * 100}%`, backgroundImage: `url("${uri}")`});
        target.hidden = false;
      };
      loader.src = uri;
    }, () => {});
  };
  const schedule = () => {
    if (state.pending) return;
    state.pending = true;
    state.frame = requestAnimationFrame(apply);
  };
  const setCamera = (camera: Camera) => {
    state.camera = clampPan(camera, state.fitted, state.stage);
    schedule();
  };
  const measure = () => {
    const element = stage.current;
    if (!element) return;
    state.stage = {width: element.clientWidth, height: element.clientHeight};
    state.fitted = fittedSize(latest.current.displaySize ?? latest.current.photo, state.stage);
    setCamera(state.camera);
  };

  const context = (layer: Layer) => (layer === 'paint' ? paintCanvas : maskCanvas).current?.getContext('2d') ?? null;
  const replay = (layer: Layer, strokes: Stroke[]) => {
    const canvas = (layer === 'paint' ? paintCanvas : maskCanvas).current;
    const ctx = context(layer);
    if (!canvas || !ctx) return;
    const {scale} = previewSize(latest.current.photo.width, latest.current.photo.height);
    const drawn = state.drawn[layer];
    const appended = strokes.length >= drawn.length && drawn.every((stroke, index) => strokes[index] === stroke);
    if (appended) {
      // Long strokes are chunked as id, id:offset… — all chunks were already drawn live.
      const fresh = strokes.slice(drawn.length).filter(stroke => !state.committed.has(stroke.id.split(':')[0]));
      for (const stroke of strokes.slice(drawn.length)) state.committed.delete(stroke.id.split(':')[0]);
      drawStrokes(ctx, fresh, layer, scale);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawStrokes(ctx, strokes, layer, scale);
      state.committed.clear();
    }
    state.drawn[layer] = strokes;
  };

  // Photo size changes reallocate layers and refit the camera.
  useEffect(() => {
    const {width, height} = props.photo;
    const display = previewSize(width, height);
    for (const canvas of [paintCanvas.current, liveCanvas.current, maskCanvas.current]) {
      if (canvas) { canvas.width = display.width; canvas.height = display.height; }
    }
    state.drawn = {paint: [], selection: []};
    state.committed.clear();
    detailState.request++;
    if (detail.current) detail.current.hidden = true;
    const key = `${props.photo.uri}:${width}x${height}`;
    if (state.photoKey.split(':').pop() !== `${width}x${height}` || !state.photoKey) state.camera = {scale: 1, x: 0, y: 0};
    state.photoKey = key;
    measure();
    replay('paint', latest.current.paint);
    replay('selection', latest.current.selection);
  }, [props.photo.width, props.photo.height]);

  useEffect(() => { measure(); }, [props.displaySize?.width, props.displaySize?.height]);
  // The detail layer holds the photo's own pixels: drop it the moment a result shows, reload it when the result goes.
  useEffect(() => {
    detailState.request++;
    if (detail.current) detail.current.hidden = true;
    scheduleDetail();
  }, [props.displayUri]);
  useEffect(() => { replay('paint', props.paint); }, [props.paint]);
  useEffect(() => { replay('selection', props.selection); }, [props.selection]);

  useEffect(() => {
    const element = stage.current!;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    const point = (event: PointerEvent): Point => {
      const rect = content.current!.getBoundingClientRect();
      const {width, height} = latest.current.photo;
      // The engine rejects x === width; an edge pointer maps to the last pixel.
      return {
        x: Math.max(0, Math.min(width - 1, Math.round((event.clientX - rect.left) * width / rect.width))),
        y: Math.max(0, Math.min(height - 1, Math.round((event.clientY - rect.top) * height / rect.height))),
      };
    };
    const showRing = (event: PointerEvent) => {
      const indicator = ring.current, tool = latest.current.tool;
      if (!indicator) return;
      if (!tool || tool.mode === 'pick' || !latest.current.enabled || state.pan || state.space) { indicator.hidden = true; return; }
      const box = element.getBoundingClientRect(), rect = content.current!.getBoundingClientRect();
      const diameter = Math.max(4, tool.size * rect.width / latest.current.photo.width);
      indicator.hidden = false;
      indicator.style.width = indicator.style.height = `${diameter}px`;
      indicator.style.transform = `translate(${event.clientX - box.left - diameter / 2}px, ${event.clientY - box.top - diameter / 2}px)`;
      indicator.dataset.erase = String(tool.mode === 'erase');
    };
    const drawLive = () => {
      const active = state.active, canvas = liveCanvas.current;
      if (!active?.live || !canvas) return;
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawPath(ctx, [active.stroke], 'paint', previewSize(latest.current.photo.width, latest.current.photo.height).scale);
    };
    let liveFrame = 0;
    const down = (event: PointerEvent) => {
      if (event.button === 1 || (event.button === 0 && (state.space || !latest.current.tool))) {
        event.preventDefault();
        element.setPointerCapture(event.pointerId);
        state.pan = {pointer: event.pointerId, x: event.clientX, y: event.clientY, camera: state.camera};
        element.dataset.panning = 'true';
        if (ring.current) ring.current.hidden = true;
        return;
      }
      const {tool, enabled} = latest.current;
      if (event.button !== 0 || !tool || !enabled || state.active) return;
      const rect = content.current!.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return;
      if (tool.mode === 'pick') { latest.current.onPick?.(point(event)); return; }
      element.setPointerCapture(event.pointerId);
      const start = point(event);
      const stroke: Stroke = {
        id: crypto.randomUUID(), mode: tool.mode === 'erase' ? 'erase' : 'draw', points: [start], brush: 2, hardness: 1,
        color: tool.target === 'paint' ? tool.color : '#ff3b6b',
        opacity: tool.mode === 'erase' || tool.target === 'selection' ? 1 : tool.opacity,
        size: tool.size,
      };
      const live = tool.target === 'paint' && tool.mode === 'draw' && stroke.opacity < 1;
      state.active = {pointer: event.pointerId, target: tool.target, stroke, live};
      const scale = previewSize(latest.current.photo.width, latest.current.photo.height).scale;
      if (live) drawLive();
      else { const ctx = context(tool.target); if (ctx) drawSegment(ctx, stroke, tool.target, scale, start, start); }
    };
    const move = (event: PointerEvent) => {
      if (state.pan?.pointer === event.pointerId) {
        const {x, y, camera} = state.pan;
        setCamera({scale: camera.scale, x: camera.x + event.clientX - x, y: camera.y + event.clientY - y});
        return;
      }
      showRing(event);
      const active = state.active;
      if (!active || active.pointer !== event.pointerId) return;
      const scale = previewSize(latest.current.photo.width, latest.current.photo.height).scale;
      const ctx = active.live ? null : context(active.target);
      const events = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
      for (const sample of events.length ? events : [event]) {
        const next = point(sample), points = active.stroke.points, previous = points[points.length - 1];
        if (next.x === previous.x && next.y === previous.y) continue;
        if (points.length >= 8192 * 16) break;
        points.push(next);
        if (ctx) drawSegment(ctx, active.stroke, active.target, scale, previous, next);
      }
      if (active.live && !liveFrame) liveFrame = requestAnimationFrame(() => { liveFrame = 0; drawLive(); });
    };
    const up = (event: PointerEvent) => {
      if (state.pan?.pointer === event.pointerId) {
        state.pan = null;
        delete element.dataset.panning;
        showRing(event);
        return;
      }
      const active = state.active;
      if (!active || active.pointer !== event.pointerId) return;
      state.active = null;
      cancelAnimationFrame(liveFrame);
      liveFrame = 0;
      const scale = previewSize(latest.current.photo.width, latest.current.photo.height).scale;
      if (active.live) {
        const live = liveCanvas.current!;
        live.getContext('2d')!.clearRect(0, 0, live.width, live.height);
      }
      if (event.type === 'pointercancel') { replay(active.target, []); replay(active.target, latest.current[active.target === 'paint' ? 'paint' : 'selection']); return; }
      if (active.live) { const ctx = context('paint'); if (ctx) drawPath(ctx, [active.stroke], 'paint', scale); }
      state.committed.add(active.stroke.id);
      latest.current.onStroke(active.target, active.stroke);
    };
    const leave = () => { if (ring.current && !state.active) ring.current.hidden = true; };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = element.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) {
        const at = {x: event.clientX - box.left - box.width / 2, y: event.clientY - box.top - box.height / 2};
        setCamera(zoomAt(state.camera, wheelFactor(event.deltaY, latest.current.sensitivity, event.deltaMode), at));
      } else {
        setCamera({...state.camera, x: state.camera.x - event.deltaX, y: state.camera.y - event.deltaY});
      }
    };
    const key = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || editsText(event.target)) return;
      const pressed = event.type === 'keydown';
      if (pressed) event.preventDefault();
      if (state.space === pressed) return;
      state.space = pressed;
      element.dataset.hand = String(pressed);
      if (ring.current && pressed) ring.current.hidden = true;
    };
    element.addEventListener('pointerdown', down);
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', up);
    element.addEventListener('pointercancel', up);
    element.addEventListener('pointerleave', leave);
    element.addEventListener('wheel', wheel, {passive: false});
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(state.frame);
      cancelAnimationFrame(liveFrame);
      element.removeEventListener('pointerdown', down);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', up);
      element.removeEventListener('pointercancel', up);
      element.removeEventListener('pointerleave', leave);
      element.removeEventListener('wheel', wheel);
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
    };
  }, []);

  // Compare divider: dragging writes the clip directly, then reports the final split.
  useEffect(() => {
    const handle = split.current;
    if (!handle) return;
    let dragging = false;
    const update = (event: PointerEvent) => {
      const rect = content.current!.getBoundingClientRect();
      const value = Math.max(0, Math.min(.999, (event.clientX - rect.left) / rect.width));
      content.current!.style.setProperty('--split', String(value));
      return value;
    };
    const down = (event: PointerEvent) => { event.stopPropagation(); dragging = true; handle.setPointerCapture(event.pointerId); update(event); };
    const move = (event: PointerEvent) => { if (dragging) { event.stopPropagation(); update(event); } };
    const up = (event: PointerEvent) => { if (dragging) { dragging = false; latest.current.onCompareSplit?.(update(event)); } };
    handle.addEventListener('pointerdown', down);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    return () => { handle.removeEventListener('pointerdown', down); handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); };
  }, [props.compareSplit != null]);

  useImperativeHandle(ref, () => ({
    camera: store,
    fit: () => setCamera({scale: 1, x: 0, y: 0}),
    actualPixels: () => setCamera({scale: actualPixelsScale(latest.current.photo, state.fitted), x: 0, y: 0}),
    zoomBy: (factor: number) => setCamera(zoomAt(state.camera, factor, {x: 0, y: 0})),
    resync: () => {
      for (const layer of ['paint', 'selection'] as const) {
        state.drawn[layer] = [];
        state.committed.clear();
        const canvas = (layer === 'paint' ? paintCanvas : maskCanvas).current;
        canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
        replay(layer, latest.current[layer]);
      }
    },
  }), []);

  const showingResult = !!props.displayUri;
  const comparing = showingResult && props.compareSplit != null;
  return (
    <div ref={stage} className="stage" data-editing={String(!!props.tool && props.enabled)} data-pick={String(props.tool?.mode === 'pick')} aria-label={props.label} role="application">
      <div ref={content} className="canvas" style={{['--split' as string]: String(props.compareSplit ?? .5)}}>
        <img src={props.displayUri || props.photo.uri} alt={props.label} draggable={false} />
        <div ref={detail} className="detail" aria-hidden="true" hidden />
        {comparing && <img className="compare-original" src={props.photo.uri} alt="" aria-hidden="true" draggable={false} />}
        <canvas ref={paintCanvas} className="paint" hidden={showingResult} />
        <canvas ref={liveCanvas} className="live" hidden={showingResult} />
        <canvas ref={maskCanvas} className="mask" hidden={showingResult} />
        {props.overlay}
        {comparing && <div ref={split} className="compare-split" role="slider" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((props.compareSplit ?? .5) * 100)} aria-label="Önce / sonra" tabIndex={0} />}
      </div>
      <div ref={ring} className="cursor-ring" hidden aria-hidden="true" />
    </div>
  );
});
