import {useRef} from 'react';
import type {Editor} from '../app/useEditor';
import {aspectCrop, uncroppedSize} from '../develop';
import {t} from '../i18n';
import {Icon} from './Icons';

type Crop = [number, number, number, number];
const ASPECTS: Array<{label: string; ratio: number | null}> = [
  {label: 'free', ratio: null}, {label: '1:1', ratio: 1}, {label: '4:3', ratio: 4 / 3}, {label: '3:2', ratio: 3 / 2}, {label: '16:9', ratio: 16 / 9},
];

function Tone({editor, name, label, min = -100, max = 100, step = 1}: {editor: Editor; name: 'exposure' | 'contrast' | 'highlights' | 'shadows' | 'saturation' | 'temperature' | 'tint'; label: string; min?: number; max?: number; step?: number}) {
  const value = editor.develop[name];
  return (
    <label className="slider">
      <span className="slider-label slider-head"><span>{label}</span><output>{name === 'exposure' ? value.toFixed(2) : Math.round(value)}</output></span>
      <input type="range" min={min} max={max} step={step} value={value} onDoubleClick={() => editor.setDevelop({[name]: 0})}
        onChange={event => editor.setDevelop({[name]: Number(event.target.value)})} />
    </label>
  );
}

export function AdjustPanel({editor}: {editor: Editor}) {
  const d = editor.develop, photo = editor.present!.photo;
  const size = uncroppedSize(photo, d);
  return (
    <section className="panel">
      <h2>{t('adjust.title')}</h2>
      <div className="adjust-group">
        <span className="section-label">{t('adjust.geometry')}</span>
        <div className="button-row three">
          <button className="secondary-button" title={t('adjust.rotateLeft')} aria-label={t('adjust.rotateLeft')} onClick={() => editor.setDevelop({rotate: ((d.rotate + 270) % 360) as 0, crop: null})}><Icon name="undo" size={16} /></button>
          <button className="secondary-button" title={t('adjust.rotateRight')} aria-label={t('adjust.rotateRight')} onClick={() => editor.setDevelop({rotate: ((d.rotate + 90) % 360) as 0, crop: null})}><Icon name="redo" size={16} /></button>
          <button className="secondary-button" aria-pressed={d.flip} onClick={() => editor.setDevelop({flip: !d.flip})}>{t('adjust.flip')}</button>
        </div>
        <label className="slider">
          <span className="slider-label slider-head"><span>{t('adjust.straighten')}</span><output>{d.straighten.toFixed(1)}°</output></span>
          <input type="range" min={-15} max={15} step={.1} value={d.straighten} onDoubleClick={() => editor.setDevelop({straighten: 0})} onChange={event => editor.setDevelop({straighten: Number(event.target.value), crop: null})} />
        </label>
        <div className="segmented" role="group" aria-label={t('adjust.crop')}>
          {ASPECTS.map(aspect => (
            <button key={aspect.label} aria-pressed={aspect.ratio === null ? !d.crop : false}
              onClick={() => editor.setDevelop({crop: aspectCrop(size, aspect.ratio) ?? null})}>{aspect.ratio === null ? t('adjust.free') : aspect.label}</button>
          ))}
        </div>
        <p className="hint">{t('adjust.cropHint')}</p>
      </div>
      <div className="adjust-group">
        <div className="slider-head"><span className="section-label">{t('adjust.light')}</span><button className="link-button" onClick={() => void editor.autoDevelop()}>{t('adjust.auto')}</button></div>
        <Tone editor={editor} name="exposure" label={t('adjust.exposure')} min={-3} max={3} step={.05} />
        <Tone editor={editor} name="contrast" label={t('adjust.contrast')} />
        <Tone editor={editor} name="highlights" label={t('adjust.highlights')} />
        <Tone editor={editor} name="shadows" label={t('adjust.shadows')} />
      </div>
      <div className="adjust-group">
        <span className="section-label">{t('adjust.color')}</span>
        <Tone editor={editor} name="saturation" label={t('adjust.saturation')} />
        <Tone editor={editor} name="temperature" label={t('adjust.temperature')} />
        <Tone editor={editor} name="tint" label={t('adjust.tint')} />
      </div>
      <div className="button-row">
        <button className="secondary-button" disabled={editor.developIdentity} onClick={editor.resetDevelop}>{t('adjust.reset')}</button>
        <button className="primary-button" disabled={editor.developIdentity || editor.blocked} onClick={() => void editor.applyDevelop()}>{t('preview.apply')}</button>
      </div>
    </section>
  );
}

/** Draggable crop frame in normalized coordinates of the displayed (uncropped) image. */
export function CropOverlay({crop, onChange}: {crop: Crop | null; onChange(crop: Crop): void}) {
  const frame = useRef<HTMLDivElement>(null);
  const value: Crop = crop ?? [0, 0, 1, 1];
  const start = (mode: string) => (event: React.PointerEvent) => {
    event.stopPropagation();
    event.preventDefault();
    const host = frame.current!.parentElement!.getBoundingClientRect();
    const origin = {x: event.clientX, y: event.clientY, crop: value};
    const ratio = crop ? (value[2] * host.width) / (value[3] * host.height) : null;
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent) => {
      const dx = (e.clientX - origin.x) / host.width, dy = (e.clientY - origin.y) / host.height;
      let [x, y, w, h] = origin.crop;
      if (mode === 'move') { x = Math.min(1 - w, Math.max(0, x + dx)); y = Math.min(1 - h, Math.max(0, y + dy)); }
      else {
        if (mode.includes('w')) { const nx = Math.min(x + w - .05, Math.max(0, x + dx)); w += x - nx; x = nx; }
        if (mode.includes('e')) w = Math.min(1 - x, Math.max(.05, w + dx));
        if (mode.includes('n')) { const ny = Math.min(y + h - .05, Math.max(0, y + dy)); h += y - ny; y = ny; }
        if (mode.includes('s')) h = Math.min(1 - y, Math.max(.05, h + dy));
        if (ratio && mode.length === 2) { h = Math.min(1 - y, w * host.width / ratio / host.height); }
      }
      onChange([x, y, w, h]);
    };
    const up = () => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', up); };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
  };
  const [x, y, w, h] = value;
  return (
    <div className="crop-layer" ref={frame}>
      <div className="crop-frame" style={{left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%`}} onPointerDown={start('move')}>
        {['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(handle => <span key={handle} className={`crop-handle ${handle}`} onPointerDown={start(handle)} />)}
      </div>
    </div>
  );
}
