/**
 * What a new member is shown once: the welcome screens, and a few one-line
 * hints at the place each feature first appears. The welcome is remembered on
 * the account; the hints are remembered in this browser.
 */

export const HINT_READER = 'ourss-hint-passages';
export const HINT_FRIENDS = 'ourss-hint-friends';

// Older one-time explanations that live elsewhere and are re-armed with the hints.
const PAGE_READ_EXPLAINED_KEY = 'ourss-page-read-explained';
const KEYBOARD_HINTS_DISMISSED_KEY = 'ourss-keyboard-hints-dismissed';

/** True the first time it is asked about a hint in this browser, false after that. */
export function claimHint(key: string): boolean {
  try {
    if (localStorage.getItem(key) === 'true') return false;
    localStorage.setItem(key, 'true');
    return true;
  } catch {
    // No storage (private mode): skip the hint rather than repeat it forever.
    return false;
  }
}

/** Re-arm every one-time hint in this browser, as if this were a first visit. */
export function rearmHints(): void {
  try {
    [HINT_READER, HINT_FRIENDS, PAGE_READ_EXPLAINED_KEY, KEYBOARD_HINTS_DISMISSED_KEY]
      .forEach((key) => localStorage.removeItem(key));
  } catch {
    // Storage unavailable: nothing to re-arm.
  }
}
