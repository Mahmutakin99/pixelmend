const test = require('node:test');
const assert = require('node:assert/strict');
const {buildMenu, menuLanguage, LABELS} = require('./menu.cjs');

test('menus exist in every language with the same entries', () => {
  assert.deepEqual(Object.keys(LABELS.en).sort(), Object.keys(LABELS.tr).sort());
  assert.equal(menuLanguage('system', 'tr-TR'), 'tr');
  assert.equal(menuLanguage('en', 'tr-TR'), 'en');
});

test('menu commands forward document actions and keep edit roles', () => {
  const sent = [];
  const template = buildMenu({Menu: {buildFromTemplate: value => value}, language: 'en', send: name => sent.push(name), mac: true});
  const file = template.find(item => item.label === 'File');
  file.submenu.find(item => item.label === 'Export…').click();
  const edit = template.find(item => item.label === 'Edit');
  assert.ok(edit.submenu.some(item => item.role === 'paste'));
  edit.submenu.find(item => item.label === 'Undo').click();
  assert.deepEqual(sent, ['export', 'undo']);
});
