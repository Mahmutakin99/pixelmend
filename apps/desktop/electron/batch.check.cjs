const test = require('node:test');
const assert = require('node:assert/strict');
const {createBatch, outputName} = require('./batch.cjs');

function fixture(overrides = {}) {
  const log = [], states = [];
  let active = 0, maxActive = 0, id = 0;
  const deps = {
    importFile: async file => { active++; maxActive = Math.max(maxActive, active); log.push(`import ${file}`); return {asset_id: `a${++id}`}; },
    process: async (asset, op) => { log.push(`${op} ${asset.asset_id}`); return {asset_id: `r${++id}`}; },
    exportAsset: async (asset, target) => { log.push(`export ${target}`); active--; },
    dispose: async assetId => log.push(`dispose ${assetId}`),
    freeMemory: () => 8 * 1024 ** 3, wait: async () => {}, exists: () => false,
    emit: state => states.push(state), ...overrides,
  };
  return {deps, log, states, max: () => maxActive};
}

test('processes one file at a time and releases every asset', async () => {
  const f = fixture();
  const result = await createBatch(f.deps).start({files: ['/in/a.jpg', '/in/b.heic'], operation: 'upscale2', format: 'PNG', outputDir: '/out'});
  assert.equal(result.status, 'finished');
  assert.equal(f.max(), 1);
  assert.deepEqual(result.items.map(i => i.output), ['a.png', 'b.png']);
  assert.equal(f.log.filter(line => line.startsWith('dispose')).length, 4);
});

test('waits while free memory is low and resumes when it recovers', async () => {
  let free = 0, waits = 0;
  const f = fixture({freeMemory: () => free, wait: async () => { if (++waits === 3) free = 8 * 1024 ** 3; }});
  const result = await createBatch(f.deps).start({files: ['/in/a.jpg'], operation: 'convert', format: 'JPEG', quality: 80, outputDir: '/out'});
  assert.equal(result.status, 'finished');
  assert.ok(f.states.some(s => s.status === 'waiting_memory'));
});

test('a failed file is reported and the batch continues; cancel stops between files', async () => {
  const f = fixture({process: async () => { throw Object.assign(new Error('x'), {code: 'no_subject'}); }});
  const batch = createBatch(f.deps);
  const result = await batch.start({files: ['/in/a.jpg', '/in/b.jpg'], operation: 'background', format: 'PNG', outputDir: '/out'});
  assert.deepEqual(result.items.map(i => i.status), ['failed', 'failed']);
  const g = fixture();
  const second = createBatch({...g.deps, exportAsset: async () => second.cancel()});
  const stopped = await second.start({files: ['/a.jpg', '/b.jpg', '/c.jpg'], operation: 'convert', format: 'PNG', outputDir: '/out'});
  assert.equal(stopped.status, 'cancelled');
  assert.equal(stopped.done, 1);
});

test('output names never collide', () => {
  const taken = new Set();
  assert.equal(outputName('/x/photo.jpg', 'PNG', taken), 'photo.png');
  assert.equal(outputName('/y/photo.jpeg', 'PNG', taken), 'photo 2.png');
});
