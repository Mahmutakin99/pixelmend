import type {Editor} from '../app/useEditor';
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
