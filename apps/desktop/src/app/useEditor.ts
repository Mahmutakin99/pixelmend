import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  addStroke, addStrokes, applyDevelop as bakeDevelop, applyGenerativeResult, applyResult, createDocument, createGeneratedDocument, parseDocument, redo, undo,
  type BlobRef, type EditorDocument, type Stroke,
} from '../document';
import type {AssetView, ExportFormat, GenerativeRequest, JobSnapshot} from '../bridge';
import {documentFingerprint, isDocumentDirty} from '../document-state';
import {normalizePreferences, type PixelMendPreferences} from '../preferences';
import {useModels} from '../useModels';
import {useGenerative} from '../useGenerative';
import {isModelPreparing} from '../models';
import {fitDimension, preserveDimensions, targetIsValid, type Dimensions} from '../upscale';
import {resolveLanguage, setLanguage, t} from '../i18n';
import {editsText} from '../text-focus';
import {IDENTITY, isIdentity, uncroppedSize, type Develop} from '../develop';
import type {Tool as ViewportTool} from '../viewport/Viewport';

export type SettingsSection = 'general' | 'canvas' | 'models' | 'performance' | 'about';
export type Mode = 'draw' | 'remove' | 'upscale' | 'text_edit' | 'background' | 'adjust';
export type Notice = {id: number; text: string; tone: 'info' | 'success' | 'warning'};
export type ErrorState = {title: string; message: string};
type RunningJob = JobSnapshot & {op: 'remove' | 'upscale'};
type Preview = {asset: AssetView; op: 'remove' | 'upscale' | 'background'};

// Held back: on the coffee/spoon check (2026-12-02) Klein left smears and fragments of the
// object even with a Telea-filled reference. Re-enable only after the 36-case gate passes.
const FLUX_REMOVAL_ENABLED = false;
const REMOVAL_PROMPT = 'The same photo, unchanged: refine the marked area into natural, seamless background with matching texture, grain and lighting. Do not add any object. Photorealistic.';
const asBlob = (asset: AssetView): BlobRef => ({id: asset.asset_id, uri: asset.preview, width: asset.width, height: asset.height});

/** Map engine/IPC failures to stable, translated, path-free messages. */
export function describeError(context: 'save' | 'open' | 'remove' | 'upscale' | 'cancel' | 'render', cause: unknown): ErrorState {
  const detail = cause instanceof Error ? cause.message : String(cause ?? '');
  if (['not_ready', 'changed_model', 'missing_model', 'in_use'].some(code => detail.includes(code))) return {title: t('error.modelNotReady.title'), message: t('error.modelNotReady.body')};
  if (detail.includes('selection_required')) return {title: t('error.selection.title'), message: t('error.selection.body')};
  if (detail.includes('target_invalid')) return {title: t('error.target.title'), message: t('error.target.body')};
  if (detail.includes('unsupported_format') || detail.includes('outside the allowlist')) return {title: t('error.format.title'), message: t('error.format.body')};
  if (detail.includes('memory') || detail.includes('bellek')) return {title: t('error.memory.title'), message: t('error.memory.body')};
  if (context === 'open') return {title: t('error.open.title'), message: t('error.open.body')};
  if (context === 'save' || context === 'render') return {title: t('error.save.title'), message: t('error.save.body')};
  if (context === 'cancel') return {title: t('error.cancel.title'), message: t('error.cancel.body')};
  return {title: context === 'remove' ? t('error.remove.title') : t('error.upscale.title'), message: t('error.generic.body')};
}

export function useEditor() {
  const gen = useGenerative();
  const {models, capabilities, error: modelError, refresh} = useModels();
  const [doc, setDocState] = useState<EditorDocument>();
  const docRef = useRef<EditorDocument | undefined>(undefined);
  const savedFingerprint = useRef<string | null>(null);
  const setDoc = useCallback((value: EditorDocument | undefined | ((current: EditorDocument | undefined) => EditorDocument | undefined)) => {
    setDocState(current => {
      const next = typeof value === 'function' ? value(current) : value;
      docRef.current = next;
      return next;
    });
  }, []);
  const [settings, setSettingsState] = useState<PixelMendPreferences>(normalizePreferences({}));
  const [mode, setModeState] = useState<Mode>('draw');
  const [paintTool, setPaintTool] = useState<'brush' | 'eraser'>('brush');
  const [selectTool, setSelectTool] = useState<'select' | 'erase' | 'pick'>('select');
  const [paintSize, setPaintSize] = useState(28);
  const [selectSize, setSelectSize] = useState(48);
  const [color, setColor] = useState('#ff3b6b');
  const [opacity, setOpacity] = useState(80);
  const [job, setJob] = useState<RunningJob | null>(null);
  const [starting, setStarting] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [compareSplit, setCompareSplit] = useState<number | null>(null);
  const [notice, setNoticeState] = useState<Notice | null>(null);
  const [error, setError] = useState<ErrorState | null>(null);
  const [removeMethod, setRemoveMethod] = useState<'lama' | 'opencv' | 'flux'>('lama');
  const [upscaleMethod, setUpscaleMethod] = useState<'ai' | 'lanczos'>('lanczos');
  const [enhancement, setEnhancement] = useState<'resize' | 'preserve'>('resize');
  const [target, setTarget] = useState<Dimensions>();
  const [ratioLocked, setRatioLocked] = useState(true);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('general');
  const openSettings = (section: SettingsSection = 'general') => { setSettingsSection(section); setShowSettings(true); };
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [showBatch, setShowBatch] = useState(false);
  const [exitPrompt, setExitPrompt] = useState<'ask' | 'save' | null>(null);
  const closeIntent = useRef(false), pendingGenerated = useRef(false), locked = useRef(false);
  const noticeId = useRef(0);

  const notify = useCallback((text: string, tone: Notice['tone'] = 'info') => setNoticeState({id: ++noticeId.current, text, tone}), []);
  const report = useCallback((context: Parameters<typeof describeError>[0], cause: unknown) => { console.error(cause); setError(describeError(context, cause)); }, []);

  const present = doc?.history.present;
  const hasCandidate = !!gen.candidate && !generateOpen;
  const busy = starting || !!job || gen.busy;
  const blocked = busy || !!preview || hasCandidate;

  // Preferences and language.
  useEffect(() => {
    void window.pixelmend.settings().then(value => {
      const next = normalizePreferences(value);
      setSettingsState(next);
      setLanguage(resolveLanguage(next.language));
    });
  }, []);
  const saveSettings = useCallback(async (next: PixelMendPreferences) => {
    setSettingsState(next);
    setLanguage(resolveLanguage(next.language));
    await window.pixelmend.setSettings(next);
  }, []);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => { document.documentElement.dataset.theme = settings.theme === 'system' || !settings.theme ? (media.matches ? 'dark' : 'light') : settings.theme; };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [settings.theme]);

  // Tell main which engine assets the document still references (only when the set changes).
  const assetKey = useRef('');
  useEffect(() => {
    const ids = doc ? [...new Set([doc.original.id, ...[...doc.history.past, doc.history.present, ...doc.history.future].map(s => s.photo.id)])] : [];
    const key = ids.join(',');
    if (key === assetKey.current) return;
    assetKey.current = key;
    void window.pixelmend.setDocumentAssets({revision: Date.now(), assetIds: ids}).catch(cause => console.error(cause));
  }, [doc]);

  // New photo: reset the target size.
  useEffect(() => { if (present) setTarget({width: present.photo.width * 2, height: present.photo.height * 2}); }, [doc?.original.id]);

  const selectedUpscaleId = settings.upscaleModelTier === 'fast' ? 'realesrgan-general-x4v3' : 'realesrgan-x4plus';
  const selectedRemoveId = settings.removeModelTier === 'fast' ? 'migan-512-places2' : 'lama';
  const ready = (id: string) => models.some(m => m.id === id && m.state === 'ready' && m.probe?.status === 'passed');
  const upscaleReady = ready(selectedUpscaleId), removeReady = ready(selectedRemoveId);
  const modelsPreparing = models.some(isModelPreparing);
  const outputLimit = capabilities?.policy?.max_output_pixels ?? 200_000_000;

  const openDocument = (opened: EditorDocument, saved: boolean) => {
    savedFingerprint.current = saved ? documentFingerprint(opened) : null;
    setDoc(opened);
    setPreview(null);
    setCompareSplit(null);
  };
  const openImage = async () => {
    try {
      const asset = await window.pixelmend.openImage();
      if (!asset) return;
      openDocument(createDocument(asBlob(asset)), true);
      notify(t('notice.opened', {width: asset.width, height: asset.height}));
    } catch (cause) { report('open', cause); }
  };
  const openProject = async () => {
    try {
      const value = await window.pixelmend.openProject();
      if (value) openDocument(parseDocument(value), true);
    } catch (cause) { report('open', cause); }
  };
  const importDropped = async (file: File) => {
    if (blocked) return;
    if (doc && isDocumentDirty(doc, savedFingerprint.current)) { notify(t('notice.saveBeforeDrop'), 'warning'); return; }
    try {
      const result = await window.pixelmend.importDropped(file);
      if (result.kind === 'project') openDocument(parseDocument(result.document), true);
      else {
        openDocument(createDocument(asBlob(result.asset)), true);
        notify(t('notice.opened', {width: result.asset.width, height: result.asset.height}));
      }
    } catch (cause) { report('open', cause); }
  };

  /** Opens a Home screen recent project; false when it could not be opened (moved, damaged). */
  const openRecent = async (id: string) => {
    if (blocked) return false;
    try {
      const result = await window.pixelmend.recentOpen(id);
      if (result.kind === 'project') openDocument(parseDocument(result.document), true);
      else openDocument(createDocument(asBlob(result.asset)), true);
      return true;
    } catch (cause) { report('open', cause); return false; }
  };

  // Files opened from Finder or the Dock; only replace a document that has no unsaved work.
  // Name of the file being opened from Finder, shown instead of Home while the engine starts.
  const [opening, setOpening] = useState<string | null>(null);
  const openPending = async () => {
    if (blocked) return;
    if (docRef.current && isDocumentDirty(docRef.current, savedFingerprint.current)) { notify(t('notice.saveBeforeDrop'), 'warning'); return; }
    if (!docRef.current) setOpening(await window.pixelmend.pendingName().catch(() => null));
    try {
      const result = await window.pixelmend.openPending();
      if (!result) return;
      if (result.kind === 'project') openDocument(parseDocument(result.document), true);
      else { openDocument(createDocument(asBlob(result.asset)), true); notify(t('notice.opened', {width: result.asset.width, height: result.asset.height})); }
    } catch (cause) { if (!closeIntent.current) report('open', cause); }
    finally { setOpening(null); }
  };
  useEffect(() => { void openPending(); }, []);

  const setMode = (next: Mode) => {
    setModeState(next);
    if (next === 'remove' || next === 'text_edit') setSelectTool('select');
  };

  const viewportTool: ViewportTool | null = useMemo(() => {
    if (mode === 'draw') return {target: 'paint', mode: paintTool === 'eraser' ? 'erase' : 'draw', size: paintSize, color, opacity: opacity / 100};
    if (mode === 'remove' || mode === 'text_edit') return {target: 'selection', mode: selectTool === 'erase' ? 'erase' : selectTool === 'pick' ? 'pick' : 'draw', size: selectSize, color: '#ff3b6b', opacity: 1};
    return null;
  }, [mode, paintTool, selectTool, paintSize, selectSize, color, opacity]);
  const brushSize = mode === 'draw' ? paintSize : selectSize;
  const setBrushSize = (value: number) => {
    const bounded = Math.max(2, Math.min(mode === 'draw' ? 500 : 800, Math.round(value)));
    if (mode === 'draw') setPaintSize(bounded); else setSelectSize(bounded);
  };

  const commitStroke = (layer: 'paint' | 'selection', stroke: Stroke) => {
    try {
      const current = docRef.current;
      if (current) setDoc(addStroke(current, layer, stroke));
      return true;
    } catch (cause) {
      report('render', cause);
      return false;
    }
  };
  const pickSubject = async (point: {x: number; y: number}) => {
    const current = docRef.current;
    if (!current || blocked || subjectBusy) return;
    setSubjectBusy(true);
    try {
      const {strokes} = await window.pixelmend.subjectAt({assetId: current.history.present.photo.id, ...point});
      const latest = docRef.current;
      if (latest && latest.history.present.photo.id === current.history.present.photo.id) setDoc(addStrokes(latest, 'selection', strokes));
    } catch (cause) {
      if (String((cause as Error)?.message ?? cause).includes('no_subject')) notify(t('selection.noSubject'), 'warning');
      else report('render', cause);
    } finally { setSubjectBusy(false); }
  };
  const clearSelection = () => {
    const current = docRef.current;
    if (!current || !current.history.present.selection.length) return;
    setDoc({...current, history: {past: [...current.history.past, current.history.present].slice(-200), present: {...current.history.present, selection: [], label: 'selection'}, future: []}});
  };

  const doUndo = () => { if (!blocked) setDoc(d => d && undo(d)); };
  const doRedo = () => { if (!blocked) setDoc(d => d && redo(d)); };

  // Job lifecycle: main pushes snapshots; one read covers events before subscription.
  useEffect(() => {
    if (!job) return;
    let live = true, settled = false;
    const handle = async (s: JobSnapshot) => {
      if (!live || settled || s.job_id !== job.job_id) return;
      if (['completed', 'failed', 'cancelled'].includes(s.status)) settled = true;
      try {
        if (s.status === 'completed') {
          const next = await window.pixelmend.continueResult(job.job_id, s.result_ids[0]);
          if (!live) { await window.pixelmend.disposeAsset(next.asset_id); return; }
          setPreview({asset: next, op: job.op});
          setCompareSplit(null);
          setJob(null);
          locked.current = false;
          notify(t('notice.previewReady'), 'success');
        } else if (s.status === 'failed' || s.status === 'cancelled') {
          await window.pixelmend.disposeJob(job.job_id);
          setJob(null);
          locked.current = false;
          if (s.status === 'cancelled') notify(t('notice.cancelled'));
          else report(job.op, new Error(s.error?.message || s.error?.code || 'inference_failed'));
        } else {
          setJob(current => current && current.job_id === s.job_id ? {...current, ...s} : current);
        }
      } catch (cause) {
        if (!live) return;
        report(job.op, cause);
        void window.pixelmend.disposeJob(job.job_id).catch(() => {});
        setJob(null);
        locked.current = false;
      }
    };
    const stop = window.pixelmend.onJob(snapshot => void handle(snapshot));
    window.pixelmend.job(job.job_id).then(handle, cause => { if (live) void handle({job_id: job.job_id, status: 'failed', result_ids: [], error: {code: 'job', message: String(cause?.message || cause)}}); });
    return () => { live = false; stop(); };
  }, [job?.job_id]);

  // Best-quality removal reuses the verified text-edit pipeline with a fixed English instruction.
  const accepted = capabilities?.generative?.accepted_profiles ?? [];
  const fluxReady = FLUX_REMOVAL_ENABLED && accepted.length > 0 && models.some(m => m.id === 'flux2-klein-4b-mlx-q4' && ['installed', 'ready'].includes(m.state));
  const run = async (op: 'remove' | 'upscale', size?: Dimensions) => {
    if (!present || blocked || locked.current) return;
    if (op === 'remove' && !present.selection.some(s => s.mode === 'draw')) { report('remove', new Error('selection_required')); return; }
    if (op === 'remove' && removeMethod === 'flux') {
      if (!fluxReady) { notify(t('notice.modelNotReady'), 'warning'); openSettings('models'); return; }
      void gen.session.start({operation: 'text_edit', prompt: REMOVAL_PROMPT, promptLanguage: 'en',
        profile: accepted.includes('balanced') ? 'balanced' : 'low-resource',
        assetId: present.photo.id, selectionStrokes: present.selection, paintStrokes: present.paint, fillFirst: true});
      return;
    }
    if (op === 'upscale' && (!size || !targetIsValid(size.width, size.height, outputLimit))) { report('upscale', new Error('target_invalid')); return; }
    if (op === 'upscale' && upscaleMethod === 'ai' && !upscaleReady) { notify(t('notice.modelNotReady'), 'warning'); openSettings('models'); return; }
    if (op === 'remove' && removeMethod === 'lama' && !removeReady) { notify(t('notice.modelNotReady'), 'warning'); openSettings('models'); return; }
    locked.current = true;
    setStarting(true);
    try {
      const created = await window.pixelmend.startJob({
        assetId: present.photo.id, operation: op,
        selectionStrokes: op === 'remove' ? present.selection : undefined,
        targetWidth: size?.width, targetHeight: size?.height,
        upscaleMethod, removeMethod: removeMethod === 'flux' ? 'lama' : removeMethod,
        modelId: op === 'upscale' && upscaleMethod === 'ai' ? selectedUpscaleId : op === 'remove' && removeMethod === 'lama' ? selectedRemoveId : undefined,
        intent: op === 'upscale' && enhancement === 'preserve' ? 'preserve_size' : 'resize',
      });
      setJob({...created, op});
    } catch (cause) {
      locked.current = false;
      report(op, cause);
    } finally {
      setStarting(false);
    }
  };
  const [subjectBusy, setSubjectBusy] = useState(false);
  // Adjust mode: settings edit live; the engine renders a ≤1600 px preview with the same maths as Apply.
  const [develop, setDevelopState] = useState<Develop>(IDENTITY);
  const [developUri, setDevelopUri] = useState<string>();
  const developIdentity = isIdentity(develop);
  const setDevelop = (change: Partial<Develop>) => setDevelopState(current => ({...current, ...change}));
  const resetDevelop = () => setDevelopState(IDENTITY);
  useEffect(() => { setDevelopState(IDENTITY); setDevelopUri(undefined); }, [present?.photo.id]);
  useEffect(() => {
    if (mode !== 'adjust' || !present) { setDevelopUri(undefined); return; }
    const geometryOnly = {...develop, crop: null};
    if (isIdentity(geometryOnly)) { setDevelopUri(undefined); return; }
    let live = true;
    const timer = setTimeout(() => {
      window.pixelmend.developPreview(present.photo.id, geometryOnly).then(uri => { if (live) setDevelopUri(uri); }, cause => console.error(cause));
    }, 60);
    return () => { live = false; clearTimeout(timer); };
  }, [mode, present?.photo.id, develop.rotate, develop.flip, develop.straighten, develop.exposure, develop.contrast, develop.highlights, develop.shadows, develop.saturation, develop.temperature, develop.tint]);
  const developSize = present && mode === 'adjust' ? uncroppedSize(present.photo, develop) : undefined;
  const autoDevelop = async () => {
    if (!present) return;
    try { setDevelop(await window.pixelmend.autoDevelop(present.photo.id) as Partial<Develop>); } catch (cause) { report('render', cause); }
  };
  const applyDevelop = async () => {
    const current = docRef.current;
    if (!current || developIdentity || blocked) return;
    setSubjectBusy(true);
    let baked: string | undefined;
    try {
      let assetId = current.history.present.photo.id;
      if (current.history.present.paint.length) {
        baked = (await window.pixelmend.renderAsset({assetId, paintStrokes: current.history.present.paint})).asset_id;
        assetId = baked;
      }
      const asset = await window.pixelmend.develop(assetId, develop);
      setDoc(d => d && bakeDevelop(d, asBlob(asset)));
      setDevelopState(IDENTITY);
      notify(t('notice.developed', {width: asset.width, height: asset.height}), 'success');
    } catch (cause) { report('render', cause); }
    finally {
      if (baked) await window.pixelmend.disposeAsset(baked).catch(() => {});
      setSubjectBusy(false);
    }
  };
  const removeBackground = async () => {
    if (!present || blocked || subjectBusy) return;
    setSubjectBusy(true);
    try {
      const asset = await window.pixelmend.removeBackground(present.photo.id);
      setPreview({asset, op: 'background'});
      setCompareSplit(null);
      notify(t('notice.previewReady'), 'success');
    } catch (cause) {
      const detail = String((cause as Error)?.message ?? cause);
      if (detail.includes('no_subject')) setError({title: t('background.noSubject.title'), message: t('background.noSubject.body')});
      else report('render', cause);
    } finally { setSubjectBusy(false); }
  };
  const subjectsAvailable = !!capabilities?.native?.subjects;
  const cancelJob = async () => {
    try {
      if (job) await window.pixelmend.cancel(job.job_id);
      else if (gen.busy) await gen.session.cancel();
    } catch (cause) { report('cancel', cause); }
  };

  const applyPreview = () => {
    if (preview) {
      const asset = preview.asset;
      setDoc(d => d && applyResult(d, asBlob(asset), preview.op));
      setTarget({width: asset.width * 2, height: asset.height * 2});
      setPreview(null);
      setCompareSplit(null);
      notify(preview.op === 'remove' ? t('notice.removed') : preview.op === 'background' ? t('notice.backgroundRemoved') : t('notice.resized', {width: asset.width, height: asset.height}), 'success');
      return;
    }
    const candidate = gen.session.take();
    if (!candidate) return;
    setDoc(d => d && applyGenerativeResult(d, asBlob(candidate.asset), candidate.info));
    setCompareSplit(null);
    notify(t('notice.editApplied'), 'success');
  };
  const discardPreview = () => {
    if (preview) {
      void window.pixelmend.disposeAsset(preview.asset.asset_id).catch(() => {});
      setPreview(null);
      setCompareSplit(null);
      notify(t('notice.discarded'));
      return;
    }
    void gen.session.discard().catch(cause => report('render', cause));
    setCompareSplit(null);
  };

  const startGenerative = (request: GenerativeRequest) => { if (job || starting || preview) return; void gen.session.start(request); };
  const openGenerated = () => {
    const candidate = gen.session.take();
    if (!candidate) return;
    openDocument(createGeneratedDocument(asBlob(candidate.asset), candidate.info), false);
    setGenerateOpen(false);
    notify(t('notice.generatedOpened'), 'success');
  };
  const requestGenerated = () => {
    if (doc && isDocumentDirty(doc, savedFingerprint.current)) { pendingGenerated.current = true; setExitPrompt('ask'); }
    else openGenerated();
  };

  const saveImage = async (options: {format?: ExportFormat; quality?: number} = {}) => {
    let temporary: string | undefined;
    try {
      const snapshot = docRef.current;
      if (!snapshot) return false;
      const saved = documentFingerprint(snapshot);
      let assetId = snapshot.history.present.photo.id;
      if (snapshot.history.present.paint.length) {
        const rendered = await window.pixelmend.renderAsset({assetId, paintStrokes: snapshot.history.present.paint});
        assetId = temporary = rendered.asset_id;
      }
      const ok = await window.pixelmend.saveImage({assetId, ...options});
      if (ok && docRef.current?.original.id === snapshot.original.id) savedFingerprint.current = saved;
      notify(ok ? t('notice.imageSaved', {format: options.format ?? 'PNG'}) : t('notice.saveCancelled'), ok ? 'success' : 'info');
      return ok && documentFingerprint(docRef.current) === saved;
    } catch (cause) {
      report('save', cause);
      return false;
    } finally {
      if (temporary) await window.pixelmend.disposeAsset(temporary).catch(() => {});
    }
  };
  const saveProject = async () => {
    try {
      const snapshot = docRef.current;
      if (!snapshot) return false;
      const saved = documentFingerprint(snapshot);
      const ok = await window.pixelmend.saveProject(snapshot, false);
      if (ok && docRef.current?.original.id === snapshot.original.id) savedFingerprint.current = saved;
      notify(ok ? t('notice.projectSaved') : t('notice.saveCancelled'), ok ? 'success' : 'info');
      return ok && documentFingerprint(docRef.current) === saved;
    } catch (cause) {
      report('save', cause);
      return false;
    }
  };

  const leave = () => {
    if (pendingGenerated.current) { pendingGenerated.current = false; setExitPrompt(null); openGenerated(); return; }
    setPreview(null);
    setExitPrompt(null);
    setDoc(undefined);
    if (closeIntent.current) void window.pixelmend.confirmClose();
  };
  const requestHome = () => {
    if (doc && isDocumentDirty(doc, savedFingerprint.current)) setExitPrompt('ask');
    else leave();
  };
  const cancelExit = () => { pendingGenerated.current = false; closeIntent.current = false; setExitPrompt(null); };
  const requestClose = useRef<() => void>(() => {});
  requestClose.current = () => {
    if (busy) { notify(t('notice.finishBeforeClose'), 'warning'); return; }
    if (preview || hasCandidate) { notify(t('notice.resolvePreviewBeforeClose'), 'warning'); return; }
    closeIntent.current = true;
    if (doc && isDocumentDirty(doc, savedFingerprint.current)) setExitPrompt('ask');
    else void window.pixelmend.confirmClose();
  };

  // App menu actions from main.
  const exportImage = () => { if (docRef.current && !blocked) setShowExport(true); };
  const guarded = <T extends unknown[]>(fn: (...args: T) => unknown) => (...args: T) => { if (!blocked) void fn(...args); };
  const actions = useRef({doUndo, doRedo, openImage: guarded(openImage), openProject: guarded(openProject), saveProject: guarded(() => docRef.current && saveProject()), exportImage, openPending});
  actions.current = {doUndo, doRedo, openImage: guarded(openImage), openProject: guarded(openProject), saveProject: guarded(() => docRef.current && saveProject()), exportImage, openPending};
  useEffect(() => window.pixelmend.onAction(action => {
    if ((action === 'undo' || action === 'redo') && editsText(document.activeElement)) { document.execCommand(action); return; }
    if (action === 'undo') actions.current.doUndo();
    if (action === 'redo') actions.current.doRedo();
    if (action === 'request-close') requestClose.current();
    if (action === 'settings') openSettings();
    const current = actions.current;
    if (action === 'open-image') void current.openImage();
    if (action === 'open-project') void current.openProject();
    if (action === 'save-project') void current.saveProject();
    if (action === 'export') current.exportImage();
    if (action === 'shortcuts') setShowShortcuts(true);
    if (action === 'batch') setShowBatch(true);
    if (action === 'open-requested') void current.openPending();
    if (action.startsWith('zoom-')) window.dispatchEvent(new CustomEvent('pixelmend-zoom', {detail: action.slice(5)}));
    if (action === 'engine-restarted' || action === 'engine-failed') {
      setJob(null); setPreview(null); locked.current = false;
      setDoc(undefined); savedFingerprint.current = null;
      setError(action === 'engine-restarted'
        ? {title: t('error.engineRestarted.title'), message: t('error.engineRestarted.body')}
        : {title: t('error.engineFailed.title'), message: t('error.engineFailed.body')});
    }
  }), []);

  // Title bar edited dot / represented file and Dock progress.
  const dirty = !!doc && isDocumentDirty(doc, savedFingerprint.current);
  useEffect(() => { window.pixelmend.documentState({open: !!doc, dirty}); }, [!!doc, dirty]);
  const progress = job?.progress?.total ? job.progress.completed / job.progress.total : job || gen.busy ? 2 : -1;
  useEffect(() => { window.pixelmend.progress(progress > 1 ? 2 : progress); }, [progress]);

  const updateTarget = (field: 'width' | 'height', raw: string) => {
    if (!present) return;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1) return;
    setTarget(ratioLocked ? fitDimension(present.photo, field, value) : {...(target ?? present.photo), [field]: value});
  };
  const setRemoveTier = async (id: string) => {
    await saveSettings({...settings, removeModelTier: id === 'migan-512-places2' ? 'fast' : 'balanced'});
    setRemoveMethod('lama');
  };
  const setUpscaleTier = async (id: string) => {
    await saveSettings({...settings, upscaleModelTier: id === 'realesrgan-general-x4v3' ? 'fast' : 'balanced'});
    setUpscaleMethod('ai');
  };
  const preserveTarget = () => present ? preserveDimensions(present.photo) : undefined;

  return {
    gen, models, capabilities, modelError, refreshModels: refresh,
    doc, present, settings, saveSettings, setSettingsLocal: setSettingsState,
    mode, setMode, paintTool, setPaintTool, selectTool, setSelectTool,
    brushSize, setBrushSize, color, setColor, opacity, setOpacity, viewportTool,
    job, starting, busy, blocked, preview, hasCandidate, compareSplit, setCompareSplit,
    notice, notify, error, setError,
    removeMethod, setRemoveMethod, upscaleMethod, setUpscaleMethod, enhancement, setEnhancement,
    target, setTarget, ratioLocked, setRatioLocked, updateTarget, outputLimit, preserveTarget,
    selectedUpscaleId, selectedRemoveId, upscaleReady, removeReady, modelsPreparing, setRemoveTier, setUpscaleTier,
    generateOpen, setGenerateOpen, showSettings, setShowSettings, settingsSection, openSettings, openRecent, showShortcuts, setShowShortcuts, showExport, setShowExport, showBatch, setShowBatch,
    exitPrompt, setExitPrompt, cancelExit, leave, requestHome, opening,
    openImage, openProject, importDropped, commitStroke, clearSelection, doUndo, doRedo,
    develop, setDevelop, resetDevelop, developIdentity, developUri, developSize, autoDevelop, applyDevelop,
    fluxReady, run, cancelJob, pickSubject, removeBackground, subjectBusy, subjectsAvailable, applyPreview, discardPreview, startGenerative, requestGenerated,
    saveImage, saveProject,
    canUndo: !!doc?.history.past.length && !blocked, canRedo: !!doc?.history.future.length && !blocked,
    dirty: !!doc && isDocumentDirty(doc, savedFingerprint.current),
  };
}

export type Editor = ReturnType<typeof useEditor>;
