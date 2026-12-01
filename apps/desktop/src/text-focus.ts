const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'number', 'email', 'url', 'tel', 'password']);

/** True when undo/redo and clipboard shortcuts belong to a focused text field, not the document. */
export function editsText(element: Element | null | undefined): boolean {
  if (!element) return false;
  const tag = element.tagName;
  if (tag === 'TEXTAREA') return !(element as HTMLTextAreaElement).readOnly;
  if (tag === 'INPUT') {
    const input = element as HTMLInputElement;
    return !input.readOnly && TEXT_INPUT_TYPES.has(input.type);
  }
  return (element as HTMLElement).isContentEditable === true;
}
