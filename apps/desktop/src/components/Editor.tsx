import {useEffect, useState, useSyncExternalStore} from 'react';
import type {Editor, Mode} from '../app/useEditor';
import type {CameraStore, ViewportHandle} from '../viewport/Viewport';
import {selectableModels, modelAvailability} from '../models';
import {GenerativePanel} from '../GenerativePanel';
import {generationPhase} from '../generative-session';
import {t} from '../i18n';
import {Icon} from './Icons';
import {AdjustPanel} from './Adjust';
import {Card, Section} from './Panel';

const shortcut = (key: string) => (navigator.platform.toLowerCase().includes('mac') ? key.replace('Mod', '⌘') : key.replace('Mod', 'Ctrl+'));

export function Toolbar({editor}: {editor: Editor}) {
  const photo = editor.present?.photo;
  return (
    <header className="toolbar" data-drag-region>
      <div className="toolbar-group">
        <button className="icon-button" aria-label={t('toolbar.home')} title={t('toolbar.home')} disabled={editor.blocked} onClick={editor.requestHome}><Icon name="home" /></button>
      </div>
      <div className="document-title">
        <h1>PixelMend</h1>
        {photo && <span className="document-meta">{photo.width} × {photo.height}{editor.dirty ? ` · ${t('toolbar.edited')}` : ''}</span>}
      </div>
      <div className="toolbar-group">
        <button className="icon-button" aria-label={t('toolbar.undo')} title={`${t('toolbar.undo')} (${shortcut('ModZ')})`} disabled={!editor.canUndo} onClick={editor.doUndo}><Icon name="undo" /></button>
        <button className="icon-button" aria-label={t('toolbar.redo')} title={`${t('toolbar.redo')} (${shortcut('Mod⇧Z')})`} disabled={!editor.canRedo} onClick={editor.doRedo}><Icon name="redo" /></button>
      </div>
      <span className="toolbar-divider" aria-hidden="true" />
      <div className="toolbar-group">
        <button className="text-button" disabled={editor.blocked} onClick={() => editor.setGenerateOpen(true)}><Icon name="sparkles" size={16} /><span>{t('toolbar.generate')}</span></button>
        <button className="icon-button" aria-label={t('toolbar.settings')} title={`${t('toolbar.settings')} (${shortcut('Mod,')})`} onClick={() => editor.openSettings()}><Icon name="gear" /></button>
      </div>
      <div className="toolbar-group toolbar-save">
        <button className="secondary-button" title={`${t('toolbar.export')} (${shortcut('Mod⇧E')})`} disabled={editor.blocked} onClick={() => editor.setShowExport(true)}><Icon name="share" size={16} /><span>{t('toolbar.export')}</span></button>
        <button className="primary-button" title={`${t('toolbar.saveProject')} (${shortcut('ModS')})`} disabled={editor.blocked} onClick={() => void editor.saveProject()}><span>{t('toolbar.save')}</span></button>
      </div>
    </header>
  );
}

const TOOLS: Array<{mode: Mode; icon: string; label: () => string; short: () => string; key: string}> = [
  {mode: 'draw', icon: 'brush', label: () => t('rail.draw'), short: () => t('rail.short.draw'), key: 'B'},
  {mode: 'remove', icon: 'remove', label: () => t('rail.remove'), short: () => t('rail.short.remove'), key: 'R'},
  {mode: 'upscale', icon: 'upscale', label: () => t('rail.upscale'), short: () => t('rail.short.upscale'), key: 'U'},
  {mode: 'text_edit', icon: 'sparkles', label: () => t('rail.textEdit'), short: () => t('rail.short.textEdit'), key: 'T'},
  {mode: 'background', icon: 'cutout', label: () => t('rail.background'), short: () => t('rail.short.background'), key: 'K'},
  {mode: 'adjust', icon: 'sliders', label: () => t('rail.adjust'), short: () => t('rail.short.adjust'), key: 'J'},
];

export function ToolRail({editor}: {editor: Editor}) {
  return (
    <nav className="tool-rail" aria-label={t('rail.label')}>
      {TOOLS.map(tool => (
        <button key={tool.mode} className="rail-button" aria-label={tool.label()} title={`${tool.label()} (${tool.key})`}
          aria-pressed={editor.mode === tool.mode} onClick={() => editor.setMode(tool.mode)}>
          <Icon name={tool.icon} size={20} /><span aria-hidden="true">{tool.short()}</span>
        </button>
      ))}
      <span className="rail-spacer" />
      <button className="rail-button" aria-label={t('rail.shortcuts')} title={`${t('rail.shortcuts')} (?)`} onClick={() => editor.setShowShortcuts(true)}><Icon name="keyboard" size={20} /><span aria-hidden="true">{t('rail.short.shortcuts')}</span></button>
    </nav>
  );
}

function Slider({label, value, min, max, unit, onChange, numberLabel}: {label: string; value: number; min: number; max: number; unit: string; onChange(value: number): void; numberLabel: string}) {
  return (
    <label className="slider">
      <span className="slider-label">{label}</span>
      <span className="slider-row">
        <input type="range" min={min} max={max} value={value} onChange={event => onChange(+event.target.value)} />
        <input aria-label={numberLabel} type="number" min={min} max={max} value={value}
          onChange={event => onChange(Math.max(min, Math.min(max, +event.target.value || min)))} />
        <span className="unit">{unit}</span>
      </span>
    </label>
  );
}

function Segmented({label, options, value, onChange, disabled}: {label: string; options: Array<{value: string; label: string; title?: string}>; value: string; onChange(value: string): void; disabled?: boolean}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(option => <button key={option.value} aria-pressed={value === option.value} title={option.title} disabled={disabled} onClick={() => onChange(option.value)}>{option.label}</button>)}
    </div>
  );
}

function SelectionTools({editor}: {editor: Editor}) {
  return (
    <>
      <Segmented label={t('selection.tools')} value={editor.selectTool} disabled={editor.blocked}
        onChange={value => editor.setSelectTool(value as 'select' | 'erase' | 'pick')}
        options={[...(editor.subjectsAvailable ? [{value: 'pick', label: t('selection.pick'), title: 'A'}] : []), {value: 'select', label: t('selection.select'), title: 'S'}, {value: 'erase', label: t('selection.erase'), title: 'X'}]} />
      {editor.selectTool === 'pick' && <p className="hint">{editor.subjectBusy ? t('selection.picking') : t('selection.pickHint')}</p>}
      <Slider label={t('selection.size')} numberLabel={t('selection.sizeNumber')} value={editor.brushSize} min={2} max={800} unit="px" onChange={editor.setBrushSize} />
    </>
  );
}

function ClearSelection({editor}: {editor: Editor}) {
  return <button className="link-button" disabled={editor.blocked || !editor.present?.selection.length} onClick={editor.clearSelection}>{t('selection.clear')}</button>;
}

/** A missing model says so inside its choice, with a shortcut to Settings › AI models. */
function MissingModel({editor, text}: {editor: Editor; text: string}) {
  return (
    <span className="model-missing">
      <span>{text}</span>
      <button className="link-button" onClick={event => { event.preventDefault(); editor.openSettings('models'); }}>{t('models.installShort')}</button>
    </span>
  );
}

function ModelPicker({editor, operation}: {editor: Editor; operation: 'remove' | 'upscale'}) {
  const id = operation === 'remove' ? editor.selectedRemoveId : editor.selectedUpscaleId;
  const list = selectableModels(editor.models.filter(model => model.operation === operation));
  return (
    <label className="field">
      <span>{t('models.quality')}</span>
      <select aria-label={operation === 'remove' ? t('models.removeLabel') : t('models.upscaleLabel')} value={id} disabled={editor.blocked}
        onChange={event => void (operation === 'remove' ? editor.setRemoveTier(event.target.value) : editor.setUpscaleTier(event.target.value)).catch(cause => editor.setError({title: t('error.save.title'), message: String(cause)}))}>
        {list.map(model => <option key={model.id} value={model.id} disabled={!model.verified_manifest}>
          {model.tier === 'fast' ? t('models.fast') : t('models.balanced')} · {model.name}{model.state === 'ready' ? '' : ` · ${modelAvailability(model)}`}
        </option>)}
      </select>
    </label>
  );
}

export function Inspector({editor}: {editor: Editor}) {
  const {present} = editor;
  if (!present) return null;
  return (
    <aside className="inspector" aria-label={t('inspector.label')}>
      {editor.mode === 'draw' && (
        <Section title={t('draw.title')} hint={t('draw.hint')}>
          <Card title={t('panel.tool')}>
            <Segmented label={t('draw.tool')} value={editor.paintTool} disabled={editor.blocked} onChange={value => editor.setPaintTool(value as 'brush' | 'eraser')}
              options={[{value: 'brush', label: t('draw.brush'), title: 'B'}, {value: 'eraser', label: t('draw.eraser'), title: 'X'}]} />
          </Card>
          <Card title={t('panel.brush')}>
            <label className="field color-field"><span>{t('draw.color')}</span><input type="color" value={editor.color} onChange={event => editor.setColor(event.target.value)} /></label>
            <Slider label={t('draw.opacity')} numberLabel={t('draw.opacityPercent')} value={editor.opacity} min={1} max={100} unit="%" onChange={editor.setOpacity} />
            <Slider label={t('draw.size')} numberLabel={t('draw.sizePixels')} value={editor.brushSize} min={2} max={500} unit="px" onChange={editor.setBrushSize} />
          </Card>
        </Section>
      )}
      {editor.mode === 'remove' && (
        <Section title={t('remove.title')} hint={t('remove.hint')}
          action={<>
            <button className="primary-button wide" disabled={editor.blocked || (editor.removeMethod === 'lama' && !editor.removeReady)} onClick={() => void editor.run('remove')}>{t('remove.run')}</button>
            {editor.removeMethod === 'flux' && <p className="hint">{t('remove.bestTime')}</p>}
          </>}>
          <Card title={t('panel.method')}>
            <div className="choice-list" role="radiogroup" aria-label={t('remove.method')}>
              <label className="choice"><input type="radio" name="remove-method" checked={editor.removeMethod === 'lama'} onChange={() => editor.setRemoveMethod('lama')} />
                <span><strong>{t('remove.ai')}</strong>{editor.removeReady ? <small>{t('remove.aiHint')}</small> : <MissingModel editor={editor} text={t('models.missing')} />}</span></label>
              <label className="choice"><input type="radio" name="remove-method" aria-label={t('remove.fast')} checked={editor.removeMethod === 'opencv'} onChange={() => editor.setRemoveMethod('opencv')} />
                <span><strong>{t('remove.fast')}</strong><small>{t('remove.fastHint')}</small></span></label>
              {editor.fluxReady && <label className="choice"><input type="radio" name="remove-method" checked={editor.removeMethod === 'flux'} onChange={() => editor.setRemoveMethod('flux')} />
                <span><strong>{t('remove.best')}</strong><small>{t('remove.bestHint')}</small></span></label>}
            </div>
            {editor.removeMethod === 'lama' && editor.removeReady && <ModelPicker editor={editor} operation="remove" />}
          </Card>
          <Card title={t('panel.selection')} extra={<ClearSelection editor={editor} />}>
            <SelectionTools editor={editor} />
          </Card>
        </Section>
      )}
      {editor.mode === 'upscale' && <UpscalePanel editor={editor} />}
      {editor.mode === 'adjust' && <AdjustPanel editor={editor} />}
      {editor.mode === 'background' && (
        <Section title={t('background.title')} hint={t('background.hint')}
          action={editor.subjectsAvailable ? <button className="primary-button wide" disabled={editor.blocked || editor.subjectBusy} onClick={() => void editor.removeBackground()}>
            {editor.subjectBusy ? t('background.working') : t('background.run')}
          </button> : undefined}>
          <p className="hint">{editor.subjectsAvailable ? t('background.exportHint') : t('background.unavailable')}</p>
        </Section>
      )}
      {editor.mode === 'text_edit' && (
        <section className="panel">
          <div className="panel-body">
            <Card title={t('panel.selection')} extra={<ClearSelection editor={editor} />}>
              <SelectionTools editor={editor} />
            </Card>
            <GenerativePanel kind="text_edit" state={editor.gen} capabilities={editor.capabilities} models={editor.models}
              source={{assetId: present.photo.id, selectionStrokes: present.selection, paintStrokes: present.paint}}
              locked={!!editor.job || editor.starting || !!editor.preview} start={editor.startGenerative}
              cancel={() => void editor.gen.session.cancel()} discard={editor.discardPreview} accept={editor.applyPreview}
              settings={() => editor.openSettings('models')} compare={editor.compareSplit === 1}
              setCompare={value => editor.setCompareSplit(value ? 1 : null)} />
          </div>
        </section>
      )}
    </aside>
  );
}

function UpscalePanel({editor}: {editor: Editor}) {
  const photo = editor.present!.photo, target = editor.target;
  const valid = !!target && target.width * target.height <= editor.outputLimit && target.width > 0 && target.height > 0;
  const disabled = editor.blocked || (editor.upscaleMethod === 'ai' && !editor.upscaleReady);
  const quick = (factor: number) => {
    const size = {width: photo.width * factor, height: photo.height * factor};
    editor.setTarget(size);
    void editor.run('upscale', size);
  };
  return (
    <Section title={t('upscale.title')} hint={editor.upscaleMethod === 'ai' ? t('upscale.aiHint') : t('upscale.lanczosHint')}
      action={<button className="primary-button wide" disabled={disabled || !valid} onClick={() => void editor.run('upscale', editor.enhancement === 'preserve' ? editor.preserveTarget() : target)}>{t('upscale.run')}</button>}>
      <Card title={t('panel.method')}>
        <div className="choice-list" role="radiogroup" aria-label={t('upscale.method')}>
          <label className="choice"><input type="radio" name="upscale-method" checked={editor.upscaleMethod === 'lanczos'} onChange={() => { editor.setUpscaleMethod('lanczos'); editor.setEnhancement('resize'); }} />
            <span><strong>{t('upscale.standard')}</strong><small>{t('upscale.standardHint')}</small></span></label>
          <label className="choice"><input type="radio" name="upscale-method" checked={editor.upscaleMethod === 'ai'} disabled={!editor.upscaleReady} onChange={() => editor.setUpscaleMethod('ai')} />
            <span><strong>{t('upscale.ai')}</strong>{editor.upscaleReady ? <small>{t('upscale.aiChoiceHint')}</small> : <MissingModel editor={editor} text={t('models.missing')} />}</span></label>
        </div>
        {editor.upscaleMethod === 'ai' && <>
          <ModelPicker editor={editor} operation="upscale" />
          <Segmented label={t('upscale.goal')} value={editor.enhancement}
            onChange={value => { editor.setEnhancement(value as 'resize' | 'preserve'); if (value === 'preserve') editor.setTarget(editor.preserveTarget()); }}
            options={[{value: 'resize', label: t('upscale.enlarge')}, {value: 'preserve', label: t('upscale.keepSize')}]} />
        </>}
      </Card>
      <Card title={t('panel.size')}>
        {editor.enhancement === 'preserve' ? <p className="hint">{t('upscale.preserveHint')}</p> : <>
          <div className="button-row">
            <button className="secondary-button" disabled={disabled} onClick={() => quick(2)}>2×</button>
            <button className="secondary-button" disabled={disabled} onClick={() => quick(4)}>4×</button>
          </div>
          <div className="dimension-row">
            <label className="field"><span>{t('upscale.width')}</span><input aria-label={t('upscale.widthLabel')} type="number" min="1" value={target?.width ?? ''} onChange={event => editor.updateTarget('width', event.target.value)} /></label>
            <label className="field"><span>{t('upscale.height')}</span><input aria-label={t('upscale.heightLabel')} type="number" min="1" value={target?.height ?? ''} onChange={event => editor.updateTarget('height', event.target.value)} /></label>
          </div>
          <label className="check"><input type="checkbox" checked={editor.ratioLocked} onChange={event => editor.setRatioLocked(event.target.checked)} />{t('upscale.lockRatio')}</label>
        </>}
        <p className={valid ? 'hint' : 'hint error'}>{valid ? t('upscale.target', {mp: ((target!.width * target!.height) / 1e6).toFixed(1)}) : t('upscale.invalid', {limit: editor.outputLimit / 1e6})}</p>
      </Card>
    </Section>
  );
}

export function ActionBar({editor}: {editor: Editor}) {
  // Text edits keep their own apply/regenerate controls in the inspector panel.
  if (!editor.preview && !(editor.hasCandidate && editor.mode === 'remove')) return null;
  const comparing = editor.compareSplit !== null;
  return (
    <div className="action-bar" role="group" aria-label={t('preview.label')}>
      <span className="action-title">{t('preview.ready')}</span>
      <button className="icon-text-button" aria-pressed={comparing} title={`${t('preview.compare')} (C)`} onClick={() => editor.setCompareSplit(comparing ? null : .5)}><Icon name="compare" size={16} /><span>{t('preview.compare')}</span></button>
      <button className="secondary-button" onClick={editor.discardPreview}>{t('preview.discard')}</button>
      <button className="primary-button" autoFocus onClick={editor.applyPreview}>{t('preview.apply')}</button>
    </div>
  );
}

export function ZoomHUD({camera, viewport}: {camera: CameraStore; viewport: React.RefObject<ViewportHandle | null>}) {
  const value = useSyncExternalStore(camera.subscribe, camera.get);
  return (
    <div className="zoom-hud" role="group" aria-label={t('zoom.label')}>
      <button className="icon-button small" aria-label={t('zoom.out')} title={`${t('zoom.out')} (${shortcut('Mod-')})`} onClick={() => viewport.current?.zoomBy(1 / 1.25)}><Icon name="minus" size={14} /></button>
      <button className="zoom-value" title={`${t('zoom.actual')} (${shortcut('Mod1')})`} onClick={() => viewport.current?.actualPixels()}>{Math.round(value.actual * 100)}%</button>
      <button className="icon-button small" aria-label={t('zoom.in')} title={`${t('zoom.in')} (${shortcut('Mod=')})`} onClick={() => viewport.current?.zoomBy(1.25)}><Icon name="plus" size={14} /></button>
      <button className="icon-button small" aria-label={t('zoom.fit')} title={`${t('zoom.fit')} (${shortcut('Mod0')})`} onClick={() => viewport.current?.fit()}><Icon name="fit" size={14} /></button>
    </div>
  );
}

export function ProcessingToast({editor}: {editor: Editor}) {
  const job = editor.job;
  if (!editor.starting && !job && !(editor.gen.busy && !editor.generateOpen)) return null;
  const progress = job?.progress;
  const fraction = progress?.total ? progress.completed / progress.total : undefined;
  const label = editor.gen.busy && !job ? editor.gen.phase
    : !job ? t('processing.starting')
    : job.status === 'cancelling' ? t('processing.cancelling')
    : job.status === 'queued' ? t('processing.queued')
    : job.op === 'remove' ? t('processing.removing') : t('processing.upscaling');
  return (
    <div className="processing" role="region" aria-label={t('processing.label')}>
      <div className="processing-text"><strong>{label}</strong>{fraction !== undefined && <span>{Math.round(fraction * 100)}%</span>}</div>
      <progress aria-label={t('processing.progress')} value={fraction} max={fraction === undefined ? undefined : 1} />
      {(job || editor.gen.busy) && <button className="secondary-button small" onClick={() => void editor.cancelJob()}>{t('processing.cancel')}</button>}
    </div>
  );
}

export function NoticeToast({editor}: {editor: Editor}) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!editor.notice) return;
    setVisible(true);
    const timer = setTimeout(() => setVisible(false), 3500);
    return () => clearTimeout(timer);
  }, [editor.notice?.id]);
  return <p className="notice" role="status" aria-live="polite" data-tone={editor.notice?.tone} data-visible={visible}>{editor.notice?.text}</p>;
}

export {generationPhase};
