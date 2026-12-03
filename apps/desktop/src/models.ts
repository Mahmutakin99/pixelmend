import {t} from './i18n';
export type ModelAction = 'install-local'|'install'|'cancel'|'retry'|'probe'|'delete';
export type ModelView = {
  source?:'local'|'published';verified_manifest?:boolean;id:string;name:string;state:string;published:boolean;size_bytes:number|null;
  downloaded_bytes:number;revision:string|null;sha256:string|null;license_id:string|null;license_url:string|null;
  error:{code:string;message:string}|null;
  probe:{status:'unmeasured'|'running'|'passed'|'failed';selected_provider:string|null;providers:string[];measured_at:string|null}|null;
  last_check?:{status:'passed'|'deferred'|'cancelled'|'failed';code?:string;message?:string}|null;
  in_use:boolean|number;
  checking?:boolean;
  stored_bytes:number;active_revision:string|null;last_used_at:string|null;stale_revisions:string[];
  operation?:'remove'|'upscale'|'generative';tier?:'fast'|'balanced'|'advanced';description?:string;
  runtime?:'mlx'|'ctranslate2';operations?:string[];loaded?:boolean;package_revision?:string;source_revision?:string;
  accepted_profiles?:Array<{profile:'low-resource'|'balanced'}>;
  minimum_memory_bytes?:number|null;recommended_memory_bytes?:number|null;
};
export type Capabilities = {
  generative?:{platform_supported:boolean;runtime_installed:boolean;minimum_ram_bytes:number;
    minimum_macos_major:number;runtime:'mlx';translation_runtime:'ctranslate2';accepted_profiles:string[]};
  host_ram_total_bytes:number|null;host_ram_available_bytes:number|null;cpu_count:number|null;
  execution_providers:string[];
  accelerator:{identity:string|null;memory_kind:string;device_budget_bytes:number|null;device_headroom_bytes:number|null;gpu_core_count?:number|null};
  models_disk_free_bytes?:number|null;
  native?:{subjects:boolean;heic:boolean};
  policy:{max_output_pixels:number;max_result_bytes?:number;max_ai_intermediate_pixels?:number};
};
export type ModelSnapshot = {models:ModelView[]};
export type UpscaleMethod = 'ai'|'lanczos';
export const selectableModels = (models: ModelView[]) => models.filter(model => model.tier !== 'advanced');
// Availability is determined by an actual model probe, never by host RAM or provider presence.
export const aiReady = (model:ModelView|undefined) => model?.state === 'ready' && model.probe?.status === 'passed';
export const isModelPreparing = (model:ModelView|undefined) => !!model && ['waiting','verifying','probing'].includes(model.state);
export const modelAvailability = (model:ModelView|undefined) => isModelPreparing(model) ? t('models.availability.preparing') : aiReady(model) ? t('models.availability.ready') : t('models.availability.setup');
export function allowedActions(model:ModelView):ModelAction[] {
  if (!(model.verified_manifest ?? model.published) || model.in_use) return [];
  if (['waiting','cancelling','deleting'].includes(model.state)) return [];
  if (['downloading','verifying','installing'].includes(model.state)) return ['cancel'];
  if (model.state === 'probing') return model.runtime ? ['cancel'] : [];
  if (model.probe?.status === 'running') return [];
  if (model.state === 'ready') return ['probe','delete'];
  if (['failed','error','cancelled','corrupt'].includes(model.state)) return model.runtime && model.published ? ['retry','install-local','delete'] : [model.source === 'local' ? 'install-local' : 'retry','delete'];
  if (model.state === 'installed') return ['probe','delete'];
  return model.runtime && model.published ? ['install','install-local'] : [model.source === 'local' ? 'install-local' : 'install'];
}
export function formatBytes(value:number|null|undefined) {
  return value == null ? 'Ölçülmedi' : `${(value/1024/1024).toFixed(1)} MiB`;
}

const GIB = 1024 ** 3;
const verified = (model:ModelView) => !!(model.verified_manifest ?? model.published);
/** Installed on disk (usable now, or waiting for its first check). */
export const isInstalled = (model:ModelView) => model.state === 'ready' || model.state === 'installed';
/** A download, check or removal is under way. */
export const isBusy = (model:ModelView) => ['waiting','downloading','verifying','installing','probing','cancelling','deleting'].includes(model.state);
export const isRemovable = (model:ModelView) => allowedActions(model).includes('delete');
/** Lower memory or the low-resource mode gets the light tier; everything else gets the everyday tier. */
export function recommendedTier(capabilities:Capabilities|undefined, mode:'automatic'|'low-resource'):'fast'|'balanced' {
  const ram = capabilities?.host_ram_total_bytes;
  return mode === 'low-resource' || (ram != null && ram < 8 * GIB) ? 'fast' : 'balanced';
}
/** One published model per everyday operation; unmeasured "advanced" models are never offered. */
export function recommendModels(models:ModelView[], capabilities:Capabilities|undefined, mode:'automatic'|'low-resource') {
  const tier = recommendedTier(capabilities, mode);
  return (['remove','upscale'] as const).flatMap(operation => models.filter(model => model.operation === operation && model.tier === tier && !model.runtime && verified(model)).slice(0, 1));
}
/** FLUX and the Turkish prompt translator, only where the host meets the generative gate. */
export const generativeBundle = (models:ModelView[], capabilities:Capabilities|undefined) =>
  capabilities?.generative?.platform_supported ? models.filter(model => model.operation === 'generative' && verified(model)) : [];
/** Bytes still to download; free space keeps a 1 GiB reserve, as the engine does. */
export const downloadBytes = (models:ModelView[]) => models.filter(model => !isInstalled(model)).reduce((sum, model) => sum + (model.size_bytes ?? 0), 0);
export const fitsOnDisk = (bytes:number, capabilities:Capabilities|undefined) => capabilities?.models_disk_free_bytes == null || capabilities.models_disk_free_bytes >= bytes + GIB;
export function formatSize(value:number|null|undefined) {
  if (value == null) return '—';
  return value >= GIB ? `${(value / GIB).toFixed(1)} GB` : `${Math.max(1, Math.round(value / 1024 ** 2))} MB`;
}
