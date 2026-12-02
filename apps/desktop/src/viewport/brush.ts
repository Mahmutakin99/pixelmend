import type {Point, Stroke} from '../document';

export type Layer = 'paint' | 'selection';
type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Brush 2 strokes plus their continuation chunks render as one path (one composite). */
export function strokeGroups(strokes: Stroke[]): Stroke[][] {
  const groups: Stroke[][] = [];
  for (const stroke of strokes) {
    const last = groups.at(-1);
    if (stroke.brush === 2 && stroke.continuation && last?.[0].brush === 2) last.push(stroke);
    else groups.push([stroke]);
  }
  return groups;
}

function style(context: Context, stroke: Stroke, layer: Layer, alpha: number) {
  context.globalCompositeOperation = stroke.mode === 'erase' ? 'destination-out' : 'source-over';
  context.globalAlpha = stroke.mode === 'erase' || layer === 'selection' ? 1 : alpha;
  context.fillStyle = context.strokeStyle = stroke.color;
  context.lineCap = 'round';
  context.lineJoin = 'round';
}

/** Draw one whole stroke path; Canvas composites a path once, so overlaps never bead. */
export function drawPath(context: Context, group: Stroke[], layer: Layer, scale: number) {
  const first = group[0];
  const points: Point[] = group.flatMap((stroke, index) => index ? stroke.points.slice(1) : stroke.points);
  if (!points.length) return;
  context.save();
  style(context, first, layer, first.opacity);
  context.lineWidth = first.size * scale;
  context.beginPath();
  if (points.length === 1 || points.every(p => p.x === points[0].x && p.y === points[0].y)) {
    context.arc(points[0].x * scale, points[0].y * scale, first.size * scale / 2, 0, Math.PI * 2);
    context.fill();
  } else {
    context.moveTo(points[0].x * scale, points[0].y * scale);
    for (let i = 1; i < points.length; i++) context.lineTo(points[i].x * scale, points[i].y * scale);
    context.stroke();
  }
  context.restore();
}

/** Pre-2.0 strokes: every dab and segment composites separately (kept for old projects). */
function drawLegacy(context: Context, stroke: Stroke, layer: Layer, scale: number) {
  const segment = (from: Point, to: Point) => {
    context.beginPath();
    context.moveTo(from.x * scale, from.y * scale);
    context.lineTo(to.x * scale, to.y * scale);
    context.stroke();
  };
  context.save();
  style(context, stroke, layer, stroke.opacity);
  context.lineWidth = stroke.size * scale;
  if (!stroke.continuation) {
    context.beginPath();
    context.arc(stroke.points[0].x * scale, stroke.points[0].y * scale, stroke.size * scale / 2, 0, Math.PI * 2);
    context.fill();
  }
  for (let i = 1; i < stroke.points.length; i++) {
    const from = stroke.points[i - 1], to = stroke.points[i];
    if (from.x !== to.x || from.y !== to.y) segment(from, to);
  }
  context.restore();
}

export function drawStrokes(context: Context, strokes: Stroke[], layer: Layer, scale: number) {
  for (const group of strokeGroups(strokes)) {
    if (group[0].brush === 2) drawPath(context, group, layer, scale);
    else drawLegacy(context, group[0], layer, scale);
  }
}

/** Draw the newest segment of an in-progress stroke whose union equals its final path. */
export function drawSegment(context: Context, stroke: Stroke, layer: Layer, scale: number, from: Point, to: Point) {
  context.save();
  style(context, stroke, layer, 1);
  context.lineWidth = stroke.size * scale;
  context.beginPath();
  if (from.x === to.x && from.y === to.y) {
    context.arc(to.x * scale, to.y * scale, stroke.size * scale / 2, 0, Math.PI * 2);
    context.fill();
  } else {
    context.moveTo(from.x * scale, from.y * scale);
    context.lineTo(to.x * scale, to.y * scale);
    context.stroke();
  }
  context.restore();
}
