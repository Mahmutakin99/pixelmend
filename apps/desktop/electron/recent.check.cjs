'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createRecent} = require('./recent.cjs');

function setup(limit) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-recent-'));
  let clock = 1000;
  const recent = createRecent({dir: path.join(root, 'recent'), fs, limit, now: () => ++clock});
  const project = name => { const file = path.join(root, `${name}.pixelmend`); fs.writeFileSync(file, 'x'); return file; };
  return {root, recent, project};
}

test('newest project comes first and re-adding moves it up', () => {
  const {recent, project} = setup();
  const a = project('a'), b = project('b');
  recent.add(a, {width: 10, height: 20}); recent.add(b); recent.add(a);
  assert.deepEqual(recent.list().map(item => item.name), ['a', 'b']);
  assert.equal(recent.list()[0].width, 10);
});

test('the list keeps at most the limit and drops the oldest thumbnails', () => {
  const {root, recent, project} = setup(2);
  for (const name of ['a', 'b', 'c']) recent.add(project(name), {thumbnail: Buffer.from([0xff, 0xd8])});
  assert.deepEqual(recent.list().map(item => item.name), ['c', 'b']);
  assert.equal(fs.readdirSync(path.join(root, 'recent')).filter(name => name.endsWith('.jpg')).length, 2);
  assert.match(recent.list()[0].thumb, /^data:image\/jpeg;base64,/);
});

test('a moved or deleted file leaves the list', () => {
  const {recent, project} = setup();
  const a = project('a'), b = project('b');
  recent.add(a); recent.add(b); fs.unlinkSync(a);
  assert.deepEqual(recent.list().map(item => item.name), ['b']);
  fs.writeFileSync(a, 'x');
  assert.deepEqual(recent.list().map(item => item.name), ['b']);
});

test('ids resolve back to the path and remove forgets the project', () => {
  const {recent, project} = setup();
  const a = project('a');
  recent.add(a);
  const [{id}] = recent.list();
  assert.equal(recent.file(id), a);
  assert.equal(recent.file('nope'), null);
  recent.remove(id);
  assert.deepEqual(recent.list(), []);
});

test('a damaged index reads as empty', () => {
  const {root, recent} = setup();
  fs.mkdirSync(path.join(root, 'recent'), {recursive: true});
  fs.writeFileSync(path.join(root, 'recent', 'recent.json'), '{nope');
  assert.deepEqual(recent.list(), []);
});
