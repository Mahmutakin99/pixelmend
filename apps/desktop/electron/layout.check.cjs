const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('workspace columns can shrink and the inspector scrolls within the window with its action pinned', () => {
  const css = fs.readFileSync(path.join(__dirname, '../src/styles/app.css'), 'utf8');
  assert.match(css, /\.workspace \{[^}]*grid-template-columns: var\(--rail-w\) minmax\(0, 1fr\) var\(--inspector-w\)/);
  assert.match(css, /\.inspector \{[^}]*min-height: 0;[^}]*overflow: hidden/);
  assert.match(css, /\.panel-body \{[^}]*min-height: 0;[^}]*overflow-y: auto/);
  assert.doesNotMatch(css, /--inspector-w: 2\d\dpx/, 'the inspector keeps its 300 px width in narrow windows');
  assert.match(css, /\.stage-area \{[^}]*min-width: 0;/);
});
