import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';

const css = ['style.css', 'tokens.css'].map(file => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')).join('\n');

describe('theme styles', () => {
  it('defines every custom property the styles read', () => {
    const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map(match => match[1]));
    const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map(match => match[1]));
    expect([...used].filter(name => !defined.has(name))).toEqual([]);
  });
  it('keeps pressed, hover and checked states visible in the light theme', () => {
    for (const selector of [':root[data-theme=light] button[aria-pressed=true]{', ':root[data-theme=light] button:hover:not(:disabled){', ':root[data-theme=light] .method-option:has(input:checked){']) {
      expect(css).toContain(selector);
    }
  });
});
