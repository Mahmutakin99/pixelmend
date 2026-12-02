import {expect, it} from 'vitest';
import {tr} from './tr';
import {en} from './en';
import {resolveLanguage, setLanguage, t} from './index';

it('ships the same keys and placeholders in every language', () => {
  expect(Object.keys(en).sort()).toEqual(Object.keys(tr).sort());
  for (const key of Object.keys(tr) as Array<keyof typeof tr>) {
    expect((en[key].match(/\{\w+\}/g) ?? []).sort()).toEqual((tr[key].match(/\{\w+\}/g) ?? []).sort());
  }
});

it('resolves preferences and interpolates', () => {
  expect(resolveLanguage('system', 'en-GB')).toBe('en');
  expect(resolveLanguage('system', 'tr-TR')).toBe('tr');
  setLanguage('en');
  expect(t('notice.opened', {width: 4, height: 3})).toBe('Opened 4 × 3 image');
  setLanguage('tr');
  expect(t('notice.opened', {width: 4, height: 3})).toBe('4 × 3 görsel açıldı');
});
