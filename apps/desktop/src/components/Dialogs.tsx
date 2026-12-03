import {useState} from 'react';
import type {Editor} from '../app/useEditor';
import type {ExportFormat} from '../bridge';
import {t} from '../i18n';
import {Dialog} from './Dialog';

export function ErrorDialog({editor}: {editor: Editor}) {
  if (!editor.error) return null;
  const close = () => editor.setError(null);
  return (
    <Dialog label={editor.error.title} role="alertdialog" onCancel={close}>
      <h2>{editor.error.title}</h2>
      <p>{editor.error.message}</p>
      <div className="sheet-actions"><button className="primary-button" autoFocus onClick={close}>{t('common.ok')}</button></div>
    </Dialog>
  );
}

export function ExitDialogs({editor}: {editor: Editor}) {
  if (editor.exitPrompt === 'ask') return (
    <Dialog label={t('exit.title')} role="alertdialog" onCancel={editor.cancelExit}>
      <h2>{t('exit.title')}</h2>
      <p>{t('exit.body')}</p>
      <div className="sheet-actions">
        <button className="secondary-button" autoFocus onClick={editor.cancelExit}>{t('common.cancel')}</button>
        <button className="secondary-button" onClick={editor.leave}>{t('exit.discard')}</button>
        <button className="primary-button" onClick={() => editor.setExitPrompt('save')}>{t('toolbar.save')}</button>
      </div>
    </Dialog>
  );
  if (editor.exitPrompt === 'save') return (
    <Dialog label={t('exit.saveTitle')} onCancel={editor.cancelExit}>
      <h2>{t('exit.saveTitle')}</h2>
      <p>{t('exit.saveBody')}</p>
      <div className="sheet-actions">
        <button className="secondary-button" autoFocus onClick={editor.cancelExit}>{t('common.cancel')}</button>
        <button className="primary-button" onClick={async () => { if (await editor.saveImage()) editor.leave(); }}>{t('exit.savePng')}</button>
        <button className="secondary-button" onClick={async () => { if (await editor.saveProject()) editor.leave(); }}>{t('exit.saveProject')}</button>
      </div>
    </Dialog>
  );
  return null;
}

const SHORTCUTS: Array<[string, Parameters<typeof t>[0]]> = [
  ['B', 'rail.draw'], ['R', 'rail.remove'], ['U', 'rail.upscale'], ['T', 'rail.textEdit'],
  ['X', 'shortcuts.toggleErase'], ['[ / ]', 'shortcuts.brushSize'], ['Space', 'shortcuts.pan'],
  ['⌘ + scroll / pinch', 'shortcuts.zoom'], ['⌘0', 'zoom.fit'], ['⌘1', 'zoom.actual'], ['⌘= / ⌘−', 'shortcuts.zoomStep'],
  ['⌘Z / ⇧⌘Z', 'shortcuts.undoRedo'], ['⌘O', 'home.openImage'], ['⌘S', 'toolbar.saveProject'], ['⇧⌘E', 'toolbar.saveImage'],
  ['Enter / Esc', 'shortcuts.applyDiscard'], ['C', 'preview.compare'], ['?', 'rail.shortcuts'],
];

export function ShortcutsDialog({editor}: {editor: Editor}) {
  if (!editor.showShortcuts) return null;
  const close = () => editor.setShowShortcuts(false);
  return (
    <Dialog label={t('rail.shortcuts')} onCancel={close} className="shortcuts">
      <h2>{t('rail.shortcuts')}</h2>
      <dl>{SHORTCUTS.map(([keys, label]) => <div key={keys}><dt>{t(label)}</dt><dd><kbd>{keys}</kbd></dd></div>)}</dl>
      <div className="sheet-actions"><button className="primary-button" autoFocus onClick={close}>{t('common.done')}</button></div>
    </Dialog>
  );
}

const FORMATS: Array<{format: ExportFormat; label: string; lossy: boolean; mac?: boolean}> = [
  {format: 'PNG', label: 'PNG', lossy: false}, {format: 'JPEG', label: 'JPEG', lossy: true},
  {format: 'HEIC', label: 'HEIC', lossy: true, mac: true}, {format: 'AVIF', label: 'AVIF', lossy: true},
  {format: 'WEBP', label: 'WebP', lossy: true}, {format: 'TIFF', label: 'TIFF', lossy: false},
];

export function ExportDialog({editor}: {editor: Editor}) {
  const [format, setFormat] = useState<ExportFormat>('PNG');
  const [quality, setQuality] = useState(90);
  if (!editor.showExport) return null;
  const mac = navigator.platform.toLowerCase().includes('mac');
  const choice = FORMATS.find(item => item.format === format)!;
  const close = () => editor.setShowExport(false);
  const photo = editor.present?.photo;
  return (
    <Dialog label={t('export.title')} onCancel={close} className="export">
      <h2>{t('export.title')}</h2>
      {photo && <p>{t('export.size', {width: photo.width, height: photo.height})}</p>}
      <section className="sheet-card"><h3>{t('export.format')}</h3>
      <div className="export-formats" role="radiogroup" aria-label={t('export.format')}>
        {FORMATS.filter(item => mac || !item.mac).map(item => (
          <label key={item.format} className="choice"><input type="radio" name="export-format" checked={format === item.format} onChange={() => setFormat(item.format)} />
            <span><strong>{item.label}</strong><small>{t(`export.hint.${item.format}` as Parameters<typeof t>[0])}</small></span></label>
        ))}
      </div>
      </section>
      {choice.lossy && (<section className="sheet-card"><h3>{t('export.options')}</h3>
        <label className="slider"><span className="slider-label">{t('export.quality')}</span>
          <span className="slider-row"><input type="range" min={40} max={100} value={quality} onChange={event => setQuality(+event.target.value)} />
            <input aria-label={t('export.qualityPercent')} type="number" min={40} max={100} value={quality} onChange={event => setQuality(Math.max(40, Math.min(100, +event.target.value || 40)))} /><span className="unit">%</span></span>
        </label>
      </section>)}
      <p className="hint export-privacy">{t('export.privacy')}</p>
      <div className="sheet-actions">
        <button className="secondary-button" onClick={close}>{t('common.cancel')}</button>
        <button className="primary-button" autoFocus onClick={async () => { close(); await editor.saveImage({format, ...(choice.lossy ? {quality} : {})}); }}>{t('export.save')}</button>
      </div>
    </Dialog>
  );
}
