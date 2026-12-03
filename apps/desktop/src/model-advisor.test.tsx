import {describe, expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ModelAdvisor} from './components/ModelAdvisor';
import {downloadBytes, fitsOnDisk, generativeBundle, recommendModels, type Capabilities, type ModelView} from './models';

const GIB = 1024 ** 3;
const base: ModelView = {id: '', name: '', state: 'absent', published: true, verified_manifest: true, size_bytes: 100 * 1024 ** 2, downloaded_bytes: 0, revision: null, sha256: null, license_id: null, license_url: null, error: null, probe: null, in_use: false, stored_bytes: 0, active_revision: null, last_used_at: null, stale_revisions: []};
const m = (id: string, operation: ModelView['operation'], tier: ModelView['tier'], extra: Partial<ModelView> = {}): ModelView => ({...base, id, name: id, operation, tier, ...extra});
const catalog = [
  m('migan', 'remove', 'fast'), m('lama', 'remove', 'balanced'), m('sdxl', 'remove', 'advanced'),
  m('x4v3', 'upscale', 'fast'), m('x4plus', 'upscale', 'balanced'), m('swin2sr', 'upscale', 'advanced'),
  m('flux', 'generative', 'balanced', {runtime: 'mlx', size_bytes: 4 * GIB}), m('opus', 'generative', 'balanced', {runtime: 'ctranslate2'}),
];
const caps = (ram: number, extra: Partial<Capabilities> = {}): Capabilities => ({host_ram_total_bytes: ram, host_ram_available_bytes: ram / 2, cpu_count: 10, execution_providers: ['CPUExecutionProvider'], accelerator: {identity: 'Apple M4 (Mac16,1)', memory_kind: 'unified', device_budget_bytes: null, device_headroom_bytes: null, gpu_core_count: 10}, policy: {max_output_pixels: 1}, models_disk_free_bytes: 100 * GIB, ...extra});
const ids = (list: ModelView[]) => list.map(model => model.id);
const html = (models: ModelView[], capabilities = caps(16 * GIB)) => renderToStaticMarkup(<ModelAdvisor models={models} capabilities={capabilities} mode="automatic" refresh={() => {}}/>);
const disabled = (markup: string, label: string) => new RegExp(`<button[^>]*disabled=""[^>]*>${label}<`).test(markup);

describe('model advisor', () => {
  it('recommends the balanced tier on everyday Macs and the fast tier on small or low-resource ones', () => {
    expect(ids(recommendModels(catalog, caps(16 * GIB), 'automatic'))).toEqual(['lama', 'x4plus']);
    expect(ids(recommendModels(catalog, caps(4 * GIB), 'automatic'))).toEqual(['migan', 'x4v3']);
    expect(ids(recommendModels(catalog, caps(32 * GIB), 'low-resource'))).toEqual(['migan', 'x4v3']);
  });
  it('never recommends unpublished models and offers generative only on supported hosts', () => {
    expect(ids(recommendModels(catalog.map(model => ({...model, verified_manifest: false, published: false})), caps(16 * GIB), 'automatic'))).toEqual([]);
    expect(generativeBundle(catalog, caps(16 * GIB))).toEqual([]);
    expect(ids(generativeBundle(catalog, caps(16 * GIB, {generative: {platform_supported: true} as Capabilities['generative']})))).toEqual(['flux', 'opus']);
  });
  it('counts only what is still missing and keeps a 1 GiB disk reserve', () => {
    expect(downloadBytes([m('a', 'remove', 'fast'), m('b', 'remove', 'fast', {state: 'ready'})])).toBe(100 * 1024 ** 2);
    expect(fitsOnDisk(2 * GIB, caps(16 * GIB, {models_disk_free_bytes: 2.5 * GIB}))).toBe(false);
    expect(fitsOnDisk(GIB, caps(16 * GIB, {models_disk_free_bytes: 2.5 * GIB}))).toBe(true);
  });
  it('enables install while a recommended model is missing and remove once any model is installed', () => {
    const partly = catalog.map(model => model.id === 'lama' ? {...model, state: 'ready'} : model);
    const markup = html(partly);
    expect(disabled(markup, 'Önerilenleri kur')).toBe(false);
    expect(disabled(markup, 'Tümünü kaldır')).toBe(false);
    expect(markup).toContain('10 çekirdek');
  });
  it('disables install when everything recommended is installed and remove when nothing is', () => {
    const none = html(catalog);
    expect(disabled(none, 'Tümünü kaldır')).toBe(true);
    const all = html(catalog.map(model => ['lama', 'x4plus'].includes(model.id) ? {...model, state: 'ready'} : model));
    expect(disabled(all, 'Önerilenleri kur')).toBe(true);
    expect(all).toContain('Önerilen modellerin hepsi kurulu.');
  });
  it('blocks bulk removal while a model is in use', () => {
    expect(disabled(html(catalog.map(model => model.id === 'lama' ? {...model, state: 'ready', in_use: 1} : model.id === 'x4plus' ? {...model, state: 'ready'} : model)), 'Tümünü kaldır')).toBe(true);
  });
});
