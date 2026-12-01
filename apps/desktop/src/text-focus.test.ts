import {describe, expect, it} from 'vitest';
import {editsText} from './text-focus';

const element = (tagName: string, extra: Record<string, unknown> = {}) => ({tagName, readOnly: false, type: '', isContentEditable: false, ...extra}) as unknown as Element;

describe('editsText', () => {
  it('routes shortcuts to editable text fields', () => {
    expect(editsText(element('TEXTAREA'))).toBe(true);
    expect(editsText(element('INPUT', {type: 'text'}))).toBe(true);
    expect(editsText(element('DIV', {isContentEditable: true}))).toBe(true);
  });
  it('keeps document shortcuts for controls that do not edit text', () => {
    expect(editsText(element('INPUT', {type: 'range'}))).toBe(false);
    expect(editsText(element('INPUT', {type: 'checkbox'}))).toBe(false);
    expect(editsText(element('TEXTAREA', {readOnly: true}))).toBe(false);
    expect(editsText(element('BUTTON'))).toBe(false);
    expect(editsText(null)).toBe(false);
  });
});
