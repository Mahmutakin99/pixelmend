import {useEffect, useState} from 'react';
import {t} from './i18n';
import {allowedActions, formatBytes, type Capabilities, type ModelAction, type ModelView} from './models';
import {normalizePreferences, type PixelMendPreferences} from './preferences';
import type {Preferences} from './bridge';

const stateLabels = (): Record<string, string> => ({waiting:t('models.state.waiting'), cancelling:t('models.state.cancelling'), cancelled:t('models.state.cancelled'), absent: t('models.state.absent'), unavailable: t('models.state.pending'), missing: t('models.state.absent'), downloading: t('models.state.downloading'), verifying: t('models.state.verifying'), installed: t('models.state.installed'), ready: t('models.state.ready'), failed: t('models.state.failed'), error: t('models.state.failed'), probing: t('models.state.probing'), deleting: t('models.state.deleting')});
const tierCopy = () => ({
  fast: {title: t('models.fast'), copy: t('models.tier.fastCopy')},
  balanced: {title: t('models.balanced'), copy: t('models.tier.balancedCopy')},
}) as const;
type Section = 'general' | 'canvas' | 'models' | 'performance' | 'about';

export function ModelCard({model, refresh}: {model: ModelView; refresh: () => void}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const allowed = allowedActions(model);
  const isPackage = !!model.runtime;
  const checkingInstalled = isPackage && model.checking && !!model.active_revision;
  const act = async (action: ModelAction) => {
    setPending(true); setError('');
    try { await window.pixelmend.modelAction(model.id, action); refresh(); }
    catch (cause) { setError(String(cause)); }
    finally { setPending(false); }
  };
  const primary = allowed.includes('install') ? ['install', t('models.action.install')] as const
    : allowed.includes('retry') ? ['retry', t('models.action.retry')] as const
    : allowed.includes('install-local') ? ['install-local', isPackage ? t('models.action.localPackage') : t('models.action.localOnnx')] as const
    : allowed.includes('probe') ? ['probe', t('models.action.probe')] as const : null;
  return <article className="model-card" aria-label={`${model.name} modeli`}>
    <div><h3>{model.name}</h3><p>{checkingInstalled ? t('models.state.installed') : stateLabels()[model.state] || model.state}{model.in_use ? t('models.inUse') : ''}</p></div>
    {checkingInstalled && <p role="status">{t('models.state.probing')}</p>}
    <p className="model-summary">{model.description || (model.state === 'ready' ? t('models.summary.ready') : isPackage ? t('models.summary.package') : t('models.summary.pending'))}</p>
    <div className="model-meta"><span>{model.size_bytes ? formatBytes(model.size_bytes) : t('models.meta.sizeUnknown')}</span><span>{model.source === 'local' ? isPackage ? t('models.meta.localPackage') : t('models.meta.localFile') : model.verified_manifest ? t('models.meta.published') : t('models.meta.unavailable')}</span></div>
    {['downloading', 'verifying'].includes(model.state) && <progress aria-label={`${model.name} ${checkingInstalled ? 'Model kontrolü' : 'kurulumu'}`} value={model.downloaded_bytes} max={model.size_bytes || 1}/>}
    <div className="model-actions">
      {primary && <button className="primary" disabled={pending} onClick={() => act(primary[0])}>{primary[1]}</button>}
      {allowed.includes('install-local') && primary?.[0] !== 'install-local' && <button disabled={pending} onClick={() => act('install-local')}>{isPackage ? t('models.action.localPackage') : t('models.action.localOnnx')}</button>}
      {allowed.includes('delete') && <button disabled={pending} onClick={() => act('delete')}>{t('models.action.delete')}</button>}
      {allowed.includes('cancel') && <button disabled={pending} onClick={() => act('cancel')}>{t('common.cancelShort')}</button>}
    </div>
    {allowed.includes('probe') && <p className="hint">{isPackage ? t('models.probeHint.package') : t('models.probeHint.onnx')}</p>}
    {isPackage && model.last_check && <p role="status">{model.last_check.status === 'passed' ? t('models.check.passed') : model.last_check.status === 'deferred' ? t('models.check.deferred') : model.last_check.status === 'cancelled' ? 'Kontrol iptal edildi' : `Kontrol tamamlanamadı: ${model.last_check.message || 'Yeniden deneyin.'}`}</p>}
    {(error || model.error) && <p className="inline-error" role="alert">{error || model.error?.message}</p>}
    <details><summary>{t('models.details')}</summary><dl className="technical-facts"><dt>{isPackage ? t('models.runtime') : t('models.provider')}</dt><dd>{isPackage ? model.runtime === 'mlx' ? 'MLX' : t('models.cpuTranslation') : model.probe?.selected_provider || t('models.notMeasured')}</dd><dt>{t('models.minMemory')}</dt><dd>{model.minimum_memory_bytes ? formatBytes(model.minimum_memory_bytes) : t('models.measurePending')}</dd><dt>{t('models.recommendedMemory')}</dt><dd>{model.recommended_memory_bytes ? formatBytes(model.recommended_memory_bytes) : t('models.measurePending')}</dd><dt>{t('models.license')}</dt><dd>{model.license_id || t('models.state.pending')}</dd><dt>Revision</dt><dd>{model.revision || t('models.state.pending')}</dd><dt>SHA-256</dt><dd>{model.sha256 || t('models.state.pending')}</dd></dl></details>
  </article>;
}

export function Settings({value, close, set, models, capabilities, refresh, error, onZoomSensitivity = () => {}}: {value: Preferences | undefined; close: () => void; set: (v: Preferences) => void; models: ModelView[]; capabilities: Capabilities | undefined; refresh: () => void; error: string; onZoomSensitivity?: (value: number) => void}) {
  const [section, setSection] = useState<Section>('general');
  const [settingsError, setSettingsError] = useState('');
  const v = normalizePreferences(value || {});
  const update = async (next: PixelMendPreferences) => {
    try { await window.pixelmend.setSettings(next); set(next); }
    catch (cause) { setSettingsError(String(cause)); }
  };
  useEffect(() => { const key = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [close]);
  const nav: Array<[Section, string]> = [['general', t('settings.general')], ['canvas', t('settings.canvas')], ['models', t('settings.models')], ['performance', t('settings.performance')], ['about', t('settings.about')]];
  return <section className="settings-page" aria-label={t('toolbar.settings')}>
    <header className="settings-header"><div><p className="eyebrow">PixelMend</p><h1>{t('toolbar.settings')}</h1></div><button onClick={close}>{t('common.done')}</button></header>
    <div className="settings-layout"><nav className="settings-nav" aria-label={t('settings.sections')}>{nav.map(([id, label]) => <button key={id} className={section === id ? 'selected' : ''} aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)}>{label}</button>)}</nav>
      <main className="settings-content">
        {section === 'general' && <section className="settings-section"><h2>{t('settings.general')}</h2><p>{t('settings.generalHint')}</p><label className="setting-row"><span><strong>{t('settings.theme')}</strong><small>{t('settings.themeHint')}</small></span><select value={v.theme} onChange={event => update({...v, theme: event.target.value})}><option value="system">{t('settings.system')}</option><option value="dark">{t('settings.dark')}</option><option value="light">{t('settings.light')}</option></select></label><label className="setting-row"><span><strong>{t('settings.language')}</strong><small>{t('settings.languageHint')}</small></span><select aria-label={t('settings.language')} value={v.language} onChange={event => update({...v, language: event.target.value})}><option value="system">{t('settings.system')}</option><option value="tr">Türkçe</option><option value="en">English</option></select></label></section>}
        {section === 'canvas' && <section className="settings-section"><h2>{t('settings.canvas')}</h2><p>{t('settings.canvasHint')}</p><label className="range-setting"><span><strong>{t('settings.zoomSensitivity')}</strong><small>{t('settings.zoomHint')}</small></span><input aria-label={t('settings.zoomSensitivity')} type="range" min="0.5" max="4" step="0.5" value={v.zoomSensitivity} onChange={event => { const zoomSensitivity = Number(event.target.value); onZoomSensitivity(zoomSensitivity); void update({...v, zoomSensitivity}); }}/><output>{v.zoomSensitivity.toFixed(1)}×</output></label><p className="tip">{t('settings.panTip')}</p></section>}
        {section === 'models' && <section className="settings-section"><h2>{t('settings.models')}</h2><p>{t('settings.modelsHint')}</p><div className="tier-grid">{(Object.keys(tierCopy()) as Array<keyof ReturnType<typeof tierCopy>>).map(tier => <article className={`tier-card ${tier === 'balanced' ? 'recommended' : ''}`} key={tier}><h3>{tierCopy()[tier].title}{tier === 'balanced' && <span>{t('settings.recommended')}</span>}</h3><p>{tierCopy()[tier].copy}</p></article>)}</div><p className="hint">{t('settings.strongerSoon')}</p><h3 className="section-label">{t('settings.installedModels')}</h3>{models.filter(model => model.tier !== 'advanced').map(model => <ModelCard key={model.id} model={model} refresh={refresh}/>)}{!models.length && <p>{t('settings.loadingModels')}</p>}</section>}
        {section === 'performance' && <section className="settings-section"><h2>{t('settings.performance')}</h2><p>{t('settings.performanceHint')}</p><label className="setting-row"><span><strong>{t('settings.mode')}</strong><small>{t('settings.modeHint')}</small></span><select value={v.performanceMode} onChange={event => update({...v, performanceMode: event.target.value as PixelMendPreferences['performanceMode']})}><option value="automatic">{t('settings.modeAuto')}</option><option value="low-resource">{t('settings.modeLow')}</option></select></label><dl className="hardware-facts"><dt>{t('settings.device')}</dt><dd>{capabilities?.accelerator.identity || t('settings.deviceUnknown')}</dd><dt>{t('settings.totalMemory')}</dt><dd>{formatBytes(capabilities?.host_ram_total_bytes)}</dd><dt>{t('settings.availableMemory')}</dt><dd>{formatBytes(capabilities?.host_ram_available_bytes)}</dd><dt>{t('settings.aiPath')}</dt><dd>{capabilities?.execution_providers.includes('CoreMLExecutionProvider') ? 'Apple Core ML + CPU' : t('settings.cpuPath')}</dd><dt>{t('settings.memoryKind')}</dt><dd>{capabilities?.accelerator.memory_kind === 'unified' ? t('settings.unified') : t('settings.notReported')}</dd><dt>{t('settings.outputLimit')}</dt><dd>{capabilities?.policy?.max_output_pixels ? `${capabilities.policy.max_output_pixels / 1e6} MP` : t('settings.waiting')}</dd></dl><button onClick={refresh}>{t('settings.refresh')}</button></section>}
        {section === 'about' && <section className="settings-section"><h2>{t('settings.about')}</h2><p>{t('settings.aboutHint')}</p><dl className="hardware-facts"><dt>{t('settings.version')}</dt><dd>{__APP_VERSION__}</dd><dt>{t('settings.providers')}</dt><dd>{capabilities?.execution_providers.join(', ') || t('settings.waiting')}</dd></dl></section>}
        {(error || settingsError) && <p className="inline-error" role="alert">{error || settingsError}</p>}
      </main>
    </div>
  </section>;
}
