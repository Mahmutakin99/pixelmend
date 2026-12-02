import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';

const read = (file: string) => readFileSync(new URL(`./styles/${file}`, import.meta.url), 'utf8');
const css = read('tokens.css') + read('app.css');

describe('design tokens', () => {
  it('defines every custom property the styles read', () => {
    const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map(match => match[1]));
    const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map(match => match[1]));
    expect([...used].filter(name => !defined.has(name) && name !== '--split')).toEqual([]);
  });
  it('defines the same colour tokens for the light and dark themes', () => {
    const tokens = (selector: string) => {
      const block = read('tokens.css').split(selector)[1].split('}')[0];
      return [...block.matchAll(/(--[\w-]+)\s*:/g)].map(match => match[1]).sort();
    };
    expect(tokens(':root[data-theme=light] {')).toEqual(tokens(':root, :root[data-theme=dark] {'));
  });
});
