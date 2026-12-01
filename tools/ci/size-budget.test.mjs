import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {measure, check} from './size-budget.mjs';

const script = fileURLToPath(new URL('./size-budget.mjs', import.meta.url));

function fakeApp(engineBytes) {
  const root = mkdtempSync(path.join(tmpdir(), 'pixelmend size '));
  const app = path.join(root, 'PixelMend.app');
  for (const dir of ['Contents/Frameworks', 'Contents/Resources/engine', 'Contents/Helpers']) mkdirSync(path.join(app, dir), {recursive: true});
  writeFileSync(path.join(app, 'Contents/Frameworks/electron'), Buffer.alloc(1024 * 1024));
  writeFileSync(path.join(app, 'Contents/Resources/app.asar'), Buffer.alloc(512 * 1024));
  writeFileSync(path.join(app, 'Contents/Resources/engine/engine'), Buffer.alloc(engineBytes));
  return {root, app};
}

test('measures each bundle component in MiB', () => {
  const {root, app} = fakeApp(3 * 1024 * 1024);
  try {
    const sizes = measure(app);
    assert.equal(sizes.electron, 1);
    assert.equal(sizes.asar, 0.5);
    assert.equal(sizes.engine, 3);
    assert.equal(sizes.generative_runtime, 0);
    assert.ok(sizes.total >= 4.5);
  } finally { rmSync(root, {recursive: true, force: true}); }
});

test('reports every component over its ceiling', () => {
  assert.deepEqual(check({total: 10, engine: 5}, {total: 20, engine: 4}), ['engine: 5 MiB > 4 MiB']);
  assert.deepEqual(check({total: 10}, {total: 10}), []);
});

test('the command fails when a budget is exceeded', () => {
  const {root, app} = fakeApp(300 * 1024 * 1024);
  try {
    const result = spawnSync(process.execPath, [script, app, '--platform', 'macos-arm64'], {encoding: 'utf8'});
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /engine: 300 MiB > 255 MiB/);
  } finally { rmSync(root, {recursive: true, force: true}); }
});
