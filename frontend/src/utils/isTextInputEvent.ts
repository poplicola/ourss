/**
 * Returns true when a keyboard event originates from (or focus currently lives inside)
 * an editable control — including <rich-input>'s shadow DOM input / contenteditable fallback.
 */
export function isTextInputEvent(e?: KeyboardEvent): boolean {
  const isEditableEl = (node: unknown): boolean => {
    if (!(node instanceof Element)) return false;
    const tag = node.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'RICH-INPUT') {
      return true;
    }
    if ((node as HTMLElement).isContentEditable) {
      return true;
    }
    const ce = node.getAttribute('contenteditable');
    if (ce !== null && ce !== 'false') {
      return true;
    }
    return false;
  };

  if (isEditableEl(document.activeElement)) return true;
  if (document.activeElement?.closest?.('rich-input')) return true;

  if (e) {
    if (isEditableEl(e.target)) return true;
    if (e.target instanceof Element && e.target.closest('input, textarea, select, rich-input, [contenteditable]')) {
      return true;
    }
    if (typeof e.composedPath === 'function') {
      for (const node of e.composedPath()) {
        if (isEditableEl(node)) return true;
      }
    }
  }

  return false;
}
