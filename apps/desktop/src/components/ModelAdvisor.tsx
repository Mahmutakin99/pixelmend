import {useRef, useState} from 'react';
import {t} from '../i18n';
import {Dialog} from './Dialog';
import {allowedActions, downloadBytes, fitsOnDisk, formatSize, generativeBundle, isBusy, isInstalled, isRemovable, recommendedTier, recommendModels, type Capabilities, type ModelView} from '../models';

type Run = {kind: 'install' | 'remove'; index: number; total: number; name: string; progress?: number};
const POLL_MS = 800;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Polls the engine until the model leaves its transitional states; the engine drives the work. */
async function settle(id: string, stopped: () => boolean, onProgress: (model: ModelView) => void) {
  for (;;) {
    await pause(POLL_MS);
    const model = (await window.pixelmend.models()).models.find(item => item.id === id);
    if (!model) return undefined;
    onProgress(model);
    if (!isBusy(model) || stopped() && model.state !== 'cancelling') return model;
  }
}

function SystemFacts({capabilities}: {capabilities: Capabilities | undefined}) {
  const accelerator = capabilities?.accelerator;
  const chip = accelerator?.identity?.replace(/\s*\(.*\)$/, '');
  const coreML = capabilities?.execution_providers.includes('CoreMLExecutionProvider');
  const facts: Array<[string, string]> = [
    [t('advisor.chip'), chip || t('settings.deviceUnknown')],
    [t('advisor.cpu'), capabilities?.cpu_count ? t('advisor.cores', {count: capabilities.cpu_count}) : '—'],
    ...(accelerator?.gpu_core_count ? [[t('advisor.gpu'), t('advisor.cores', {count: accelerator.gpu_core_count})] as [string, string]] : []),
    [t('advisor.memory'), capabilities ? t('advisor.memoryValue', {total: formatSize(capabilities.host_ram_total_bytes), free: formatSize(capabilities.host_ram_available_bytes)}) : '—'],
    [t('advisor.disk'), formatSize(capabilities?.models_disk_free_bytes)],
    [t('advisor.engine'), coreML ? 'Core ML + CPU' : t('settings.cpuPath')],
  ];
  return <dl className="advisor-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export function ModelAdvisor({models, capabilities, mode, refresh}: {models: ModelView[]; capabilities: Capabilities | undefined; mode: 'automatic' | 'low-resource'; refresh: () => void}) {
  const [withGenerative, setWithGenerative] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [failure, setFailure] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const stopped = useRef(false);
  const current = useRef<string | null>(null);

  const tier = recommendedTier(capabilities, mode);
  const recommended = recommendModels(models, capabilities, mode);
  const generative = generativeBundle(models, capabilities);
  const targets = [...recommended, ...(withGenerative ? generative : [])];
  const missing = targets.filter(model => !isInstalled(model));
  const bytes = downloadBytes(targets);
  const fits = fitsOnDisk(bytes, capabilities);
  const removable = models.filter(isRemovable);
  const anyBusy = models.some(isBusy);
  const inUse = models.some(model => model.in_use && isInstalled(model));
  const freed = removable.reduce((sum, model) => sum + (model.stored_bytes || model.size_bytes || 0), 0);

  const sequence = async (kind: Run['kind'], list: ModelView[]) => {
    stopped.current = false; setFailure('');
    try {
      for (const [index, model] of list.entries()) {
        if (stopped.current) break;
        const actions = allowedActions(model);
        const action = kind === 'remove' ? (actions.includes('delete') ? 'delete' : null)
          : actions.includes('install') ? 'install' : actions.includes('retry') ? 'retry' : null;
        if (!action) continue;
        current.current = model.id;
        setRun({kind, index: index + 1, total: list.length, name: model.name});
        await window.pixelmend.modelAction(model.id, action);
        refresh();
        const result = await settle(model.id, () => stopped.current, item => setRun(run => run && {...run, progress: item.state === 'downloading' && item.size_bytes ? item.downloaded_bytes / item.size_bytes : undefined}));
        refresh();
        if (stopped.current) break;
        const ok = kind === 'remove' ? !result || !isInstalled(result) : !!result && isInstalled(result);
        if (!ok) { setFailure(t(kind === 'remove' ? 'advisor.removeFailed' : 'advisor.installFailed', {name: model.name})); break; }
      }
    } catch (cause) { setFailure(String(cause instanceof Error ? cause.message : cause)); }
    finally { current.current = null; setRun(null); refresh(); }
  };
  const stop = () => {
    stopped.current = true;
    if (current.current) void window.pixelmend.modelAction(current.current, 'cancel').catch(() => {});
  };

  const status = run
    ? t(run.kind === 'install' ? 'advisor.installing' : 'advisor.removing', {index: run.index, total: run.total, name: run.name}) + (run.progress != null ? ` · %${Math.round(run.progress * 100)}` : '')
    : failure || (!missing.length ? t('advisor.allInstalled') : !fits ? t('advisor.noSpace', {size: formatSize(bytes)}) : t('advisor.toDownload', {size: formatSize(bytes)}));
  const installDisabled = !!run || anyBusy || !missing.length || !fits;
  const removeDisabled = !!run || anyBusy || !removable.length || inUse;

  return <section className="advisor" aria-label={t('advisor.title')}>
    <header><h3>{t('advisor.title')}</h3><p>{t(tier === 'fast' ? 'advisor.reasonFast' : 'advisor.reasonBalanced', {memory: formatSize(capabilities?.host_ram_total_bytes)})}</p></header>
    <SystemFacts capabilities={capabilities}/>
    <ul className="advisor-list">
      {recommended.map(model => <li key={model.id}>
        <span><strong>{t(model.operation === 'remove' ? 'advisor.op.remove' : 'advisor.op.upscale')}</strong><small>{model.name} · {formatSize(model.size_bytes)}</small></span>
        <em className={isInstalled(model) ? 'done' : ''}>{isInstalled(model) ? t('advisor.installed') : isBusy(model) ? t('advisor.working') : t('advisor.willDownload')}</em>
      </li>)}
      {!recommended.length && <li><span><small>{t('settings.loadingModels')}</small></span></li>}
    </ul>
    {generative.length > 0 && <label className="advisor-optional">
      <input type="checkbox" checked={withGenerative || generative.every(isInstalled)} disabled={!!run || generative.every(isInstalled)} onChange={event => setWithGenerative(event.target.checked)}/>
      <span><strong>{t('advisor.generative')}</strong><small>{t('advisor.generativeHint', {size: formatSize(generative.reduce((sum, model) => sum + (model.size_bytes ?? 0), 0))})}</small></span>
      {generative.every(isInstalled) && <em className="done">{t('advisor.installed')}</em>}
    </label>}
    <footer>
      <p role="status" className={failure || (!fits && missing.length) ? 'warning' : ''}>{status}</p>
      <div className="advisor-actions">
        {run ? <button className="secondary-button" onClick={stop}>{t('advisor.stop')}</button> : <>
          <button className="secondary-button" disabled={removeDisabled} title={inUse ? t('advisor.inUse') : undefined} onClick={() => setConfirmRemove(true)}>{t('advisor.removeAll')}</button>
          <button className="primary-button" disabled={installDisabled} onClick={() => void sequence('install', missing)}>{t('advisor.install')}</button>
        </>}
      </div>
    </footer>
    {confirmRemove && <Dialog label={t('advisor.confirmTitle')} role="alertdialog" onCancel={() => setConfirmRemove(false)}>
      <h2>{t('advisor.confirmTitle')}</h2>
      <p>{t('advisor.confirmBody', {count: removable.length, size: formatSize(freed)})}</p>
      <ul className="advisor-confirm-list">{removable.map(model => <li key={model.id}>{model.name}</li>)}</ul>
      <div className="sheet-actions">
        <button className="secondary-button" autoFocus onClick={() => setConfirmRemove(false)}>{t('common.cancel')}</button>
        <button className="danger-button" onClick={() => { setConfirmRemove(false); void sequence('remove', removable); }}>{t('advisor.removeConfirm')}</button>
      </div>
    </Dialog>}
  </section>;
}
