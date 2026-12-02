// Batch processing that never overloads the Mac: one file at a time, a pause when free
// memory runs low, cooperative pause/resume/cancel, and progress after every step.
const path = require('node:path');

const OPERATIONS = new Set(['upscale2', 'upscale4', 'background', 'auto', 'convert']);
const EXTENSIONS = {PNG: 'png', JPEG: 'jpg', WEBP: 'webp', AVIF: 'avif', HEIC: 'heic', TIFF: 'tiff'};

function outputName(file, format, taken) {
  const base = path.basename(file, path.extname(file));
  let name = `${base}.${EXTENSIONS[format]}`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}.${EXTENSIONS[format]}`;
  taken.add(name.toLowerCase());
  return name;
}

/**
 * deps: {importFile(file)->asset, process(asset, operation)->asset|null, exportAsset(asset, target, format, quality),
 *        dispose(assetId), freeMemory()->Promise<bytes> (available, not merely free, memory), wait(ms), exists(file)->bool, emit(state)}
 */
function createBatch(deps, {minimumFreeBytes = 1.5 * 1024 ** 3} = {}) {
  let state = null, paused = false, cancelled = false, running = false;
  const emit = () => deps.emit(structuredClone(state));
  const gate = async () => {
    for (;;) {
      if (cancelled) return false;
      if (paused) { state.status = 'paused'; emit(); await deps.wait(250); continue; }
      if (await deps.freeMemory() < minimumFreeBytes) { state.status = 'waiting_memory'; emit(); await deps.wait(2000); continue; }
      state.status = 'running';
      return true;
    }
  };
  return {
    get running() { return running; },
    async start({files, operation, format, quality, outputDir}) {
      if (running) throw new Error('batch_running');
      if (!Array.isArray(files) || !files.length || files.length > 500 || !OPERATIONS.has(operation) || !EXTENSIONS[format]) throw new Error('batch_invalid');
      if (quality !== undefined && (!Number.isInteger(quality) || quality < 1 || quality > 100)) throw new Error('batch_invalid');
      running = true; paused = false; cancelled = false;
      const taken = new Set();
      state = {status: 'running', total: files.length, done: 0, items: files.map(file => ({file: path.basename(file), status: 'queued'}))};
      emit();
      try {
        for (let i = 0; i < files.length; i++) {
          if (!(await gate())) break;
          const item = state.items[i];
          item.status = 'working'; emit();
          const owned = [];
          try {
            const source = await deps.importFile(files[i]);
            owned.push(source.asset_id);
            const result = operation === 'convert' ? source : await deps.process(source, operation);
            if (result && result.asset_id !== source.asset_id) owned.push(result.asset_id);
            if (!result) { item.status = 'skipped'; item.reason = 'no_subject'; }
            else {
              let name = outputName(files[i], format, taken);
              while (deps.exists(path.join(outputDir, name))) name = outputName(files[i], format, taken);
              await deps.exportAsset(result, path.join(outputDir, name), format, quality);
              item.status = 'done'; item.output = name;
            }
          } catch (error) {
            item.status = 'failed'; item.reason = String(error?.code || error?.message || error).slice(0, 120);
          } finally {
            for (const id of owned) await deps.dispose(id).catch(() => {});
          }
          state.done = i + 1;
          emit();
        }
        state.status = cancelled ? 'cancelled' : 'finished';
        emit();
        return structuredClone(state);
      } finally { running = false; }
    },
    pause() { if (running) paused = true; },
    resume() { paused = false; },
    cancel() { cancelled = true; paused = false; },
  };
}
module.exports = {createBatch, outputName, OPERATIONS};
