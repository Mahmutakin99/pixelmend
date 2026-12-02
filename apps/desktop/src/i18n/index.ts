import {useSyncExternalStore} from 'react';
import {tr, type MessageKey} from './tr';
import {en} from './en';

export type Language = 'tr' | 'en';
const dictionaries: Record<Language, Record<MessageKey, string>> = {tr, en};
let current: Language = 'tr';
const listeners = new Set<() => void>();

export function resolveLanguage(preference: string | undefined, system = typeof navigator === 'undefined' ? 'tr' : navigator.language): Language {
  const value = preference && preference !== 'system' ? preference : system;
  return value?.toLowerCase().startsWith('tr') ? 'tr' : 'en';
}

export function setLanguage(language: Language) {
  if (language === current) return;
  current = language;
  if (typeof document !== 'undefined') document.documentElement.lang = language;
  for (const listener of listeners) listener();
}

export function language() { return current; }

/** Translate a key; {name} placeholders are replaced from params. */
export function t(key: MessageKey, params?: Record<string, string | number>) {
  const text = dictionaries[current][key] ?? tr[key] ?? key;
  return params ? text.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? `{${name}}`)) : text;
}

/** Re-render a component when the language changes. */
export function useLanguage() {
  return useSyncExternalStore(callback => { listeners.add(callback); return () => { listeners.delete(callback); }; }, () => current);
}

export type {MessageKey};
