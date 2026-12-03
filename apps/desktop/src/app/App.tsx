import {Component, useEffect, useRef, type ReactNode} from 'react';
import {useEditor, type Editor} from './useEditor';
import {Viewport, CameraStore, type ViewportHandle} from '../viewport/Viewport';
import {ActionBar, Inspector, NoticeToast, ProcessingToast, Toolbar, ToolRail, ZoomHUD} from '../components/Editor';
import {ErrorDialog, ExitDialogs, ExportDialog, ShortcutsDialog} from '../components/Dialogs';
import {Home} from '../components/Home';
import {CropOverlay} from '../components/Adjust';
import {BatchDialog} from '../components/Batch';
import {Dialog} from '../components/Dialog';
import {Settings} from '../Settings';
import {GenerativePanel} from '../GenerativePanel';
import {editsText} from '../text-focus';
import {t, useLanguage} from '../i18n';

/** Keyboard map for tools, brush, zoom, preview and files. Text fields keep their own keys. */
function useShortcuts(editor: Editor, viewport: React.RefObject<ViewportHandle | null>) {
  const latest = useRef(editor);
  latest.current = editor;
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const e = latest.current;
      if (editsText(event.target as Element) || document.querySelector('dialog[open]')) return;
      const mod = event.metaKey || event.ctrlKey;
      // ⌘O, ⌘S, ⇧⌘E and zoom shortcuts are menu accelerators (menu.cjs).
      if (!e.doc) return;
      if (mod || event.altKey) return;
      const previewing = !!e.preview || e.hasCandidate;
      if (previewing) {
        if (event.key === 'Enter') { event.preventDefault(); e.applyPreview(); }
        else if (event.key === 'Escape') { event.preventDefault(); e.discardPreview(); }
        else if (event.key.toLowerCase() === 'c') e.setCompareSplit(e.compareSplit === null ? .5 : null);
        return;
      }
      if (e.busy) return;
      switch (event.key) {
        case 'b': case 'B': e.setMode('draw'); e.setPaintTool('brush'); break;
        case 'r': case 'R': e.setMode('remove'); break;
        case 'u': case 'U': e.setMode('upscale'); break;
        case 't': case 'T': e.setMode('text_edit'); break;
        case 'k': case 'K': e.setMode('background'); break;
        case 'j': case 'J': e.setMode('adjust'); break;
        case 's': case 'S': if (e.mode !== 'draw') e.setSelectTool('select'); break;
        case 'a': case 'A': if ((e.mode === 'remove' || e.mode === 'text_edit') && e.subjectsAvailable) e.setSelectTool('pick'); break;
        case 'x': case 'X':
          if (e.mode === 'draw') e.setPaintTool(e.paintTool === 'brush' ? 'eraser' : 'brush');
          else e.setSelectTool(e.selectTool === 'select' ? 'erase' : 'select');
          break;
        case '[': e.setBrushSize(e.brushSize / 1.2); break;
        case ']': e.setBrushSize(e.brushSize * 1.2 + 1); break;
        case '?': e.setShowShortcuts(true); break;
        default: return;
      }
      event.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
}

function Workspace({editor}: {editor: Editor}) {
  const viewport = useRef<ViewportHandle>(null);
  const camera = useRef(new CameraStore()).current;
  useShortcuts(editor, viewport);
  useEffect(() => {
    const zoom = (event: Event) => {
      const kind = (event as CustomEvent<string>).detail;
      if (kind === 'in') viewport.current?.zoomBy(1.25);
      if (kind === 'out') viewport.current?.zoomBy(1 / 1.25);
      if (kind === 'fit') viewport.current?.fit();
      if (kind === 'actual') viewport.current?.actualPixels();
    };
    window.addEventListener('pixelmend-zoom', zoom);
    return () => window.removeEventListener('pixelmend-zoom', zoom);
  }, []);
  const present = editor.present!;
  // Split 1 means "show the original" (the text-edit checkbox); 0..1 is the draggable compare.
  const showOriginal = editor.compareSplit === 1;
  const displayUri = showOriginal ? undefined : editor.preview?.asset.preview ?? (editor.hasCandidate ? editor.gen.candidate?.asset.preview : undefined) ?? editor.developUri;
  const adjusting = editor.mode === 'adjust';
  return (
    <div className="app"
      onDragOver={event => event.preventDefault()}
      onDrop={event => { event.preventDefault(); const file = event.dataTransfer.files[0]; if (file) void editor.importDropped(file); }}>
      <Toolbar editor={editor} />
      <div className="workspace">
        <ToolRail editor={editor} />
        <main className="stage-area">
          <Viewport ref={viewport} camera={camera} photo={present.photo} displayUri={displayUri} displaySize={adjusting ? editor.developSize : undefined}
            overlay={adjusting && !editor.preview ? <CropOverlay crop={editor.develop.crop ?? null} onChange={crop => editor.setDevelop({crop})} /> : null}
            compareSplit={displayUri && !showOriginal ? editor.compareSplit : null} onCompareSplit={editor.setCompareSplit}
            paint={present.paint} selection={present.selection} tool={editor.viewportTool}
            enabled={!editor.blocked} sensitivity={editor.settings.zoomSensitivity}
            onStroke={(layer, stroke) => { if (!editor.commitStroke(layer, stroke)) viewport.current?.resync(); }}
            onPick={point => void editor.pickSubject(point)}
            detail={(rect, width) => window.pixelmend.region(present.photo.id, rect, width)}
            label={t('viewport.label')} />
          <ActionBar editor={editor} />
          <ProcessingToast editor={editor} />
          <ZoomHUD camera={camera} viewport={viewport} />
        </main>
        <Inspector editor={editor} />
      </div>
    </div>
  );
}

function GenerateDialog({editor}: {editor: Editor}) {
  if (!editor.generateOpen) return null;
  const close = () => { if (editor.gen.busy) return; void editor.gen.session.discard(); editor.setGenerateOpen(false); };
  return (
    <Dialog label={t('toolbar.generate')} onCancel={close} className="generate">
      <div className="generate-layout">
        <div className="generate-form">
          <GenerativePanel kind="text_to_image" state={editor.gen} capabilities={editor.capabilities} models={editor.models}
            start={editor.startGenerative} cancel={() => void editor.gen.session.cancel()} discard={() => void editor.gen.session.discard()}
            accept={editor.requestGenerated} settings={() => editor.openSettings('models')} />
        </div>
        <div className="generate-preview">{editor.gen.candidate ? <img src={editor.gen.candidate.asset.preview} alt={t('generate.preview')} /> : <p>{t('generate.placeholder')}</p>}</div>
      </div>
      <div className="sheet-actions"><button className="secondary-button" disabled={editor.gen.busy} aria-label={t('generate.close')} onClick={close}>{t('common.close')}</button></div>
    </Dialog>
  );
}

function Opening({name}: {name: string}) {
  return (
    <main className="opening" role="status" aria-live="polite">
      <span className="opening-spinner" aria-hidden />
      <h1>{t('opening.title')}</h1>
      <p>{name}</p>
    </main>
  );
}

function Root() {
  // Perf probes (e2e/perf.cjs) count renders only when they opt in; zero cost otherwise.
  const probe = (window as {__PIXELMEND_PERF__?: {renders: number}}).__PIXELMEND_PERF__;
  if (probe) probe.renders++;
  useLanguage();
  const editor = useEditor();
  return (
    <>
      {editor.doc ? <Workspace editor={editor} /> : editor.opening ? <Opening name={editor.opening} /> : <Home editor={editor} />}
      <GenerateDialog editor={editor} />
      {editor.showSettings && <Settings initialSection={editor.settingsSection} value={editor.settings} close={() => editor.setShowSettings(false)} set={value => editor.setSettingsLocal(value as never)}
        models={editor.models} capabilities={editor.capabilities} refresh={editor.refreshModels} error={editor.modelError} />}
      <ExitDialogs editor={editor} />
      <ShortcutsDialog editor={editor} />
      <ExportDialog editor={editor} />
      <BatchDialog editor={editor} />
      <ErrorDialog editor={editor} />
      <NoticeToast editor={editor} />
    </>
  );
}

class ErrorBoundary extends Component<{children: ReactNode}, {failed: boolean}> {
  state = {failed: false};
  static getDerivedStateFromError() { return {failed: true}; }
  componentDidCatch(error: unknown) { console.error(error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="home"><div className="home-card">
        <h1>{t('crash.title')}</h1><p>{t('crash.body')}</p>
        <button className="primary-button" onClick={() => location.reload()}>{t('crash.reload')}</button>
      </div></main>
    );
  }
}

export function App() {
  return <ErrorBoundary><Root /></ErrorBoundary>;
}
