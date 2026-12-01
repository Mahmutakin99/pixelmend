const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createLog} = require('./log.cjs');

test('engine log redacts secrets and rotates at its size limit', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixelmend-log-'));
  try {
    const log = createLog(dir, {limit: 64, secrets: () => ['s3cret']});
    log.write('token=s3cret ok\n');
    assert.equal(fs.readFileSync(log.file, 'utf8'), 'token=[REDACTED] ok\n');
    log.write('x'.repeat(60));
    assert.ok(fs.existsSync(`${log.file}.1`));
    assert.equal(fs.readFileSync(log.file, 'utf8'), 'x'.repeat(60));
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});
