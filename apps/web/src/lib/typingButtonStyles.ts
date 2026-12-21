const TYPING_TEXT_LINK_BASE = 'underline underline-offset-2';

/** Enabled text-link look shared by "Export .txt" and "Edit this course". */
export const TYPING_TEXT_LINK_CLASS = `${TYPING_TEXT_LINK_BASE} text-sm text-slate-500 hover:text-slate-800 dark:text-serika-sub dark:hover:text-serika-text`;

/** Disabled text-link look shared by "Export .txt" and "Edit this course". */
export const TYPING_TEXT_LINK_DISABLED_CLASS = `${TYPING_TEXT_LINK_BASE} text-sm cursor-not-allowed text-slate-300 dark:text-slate-600`;

export function typingTextLinkClass(disabled: boolean): string {
  return disabled ? TYPING_TEXT_LINK_DISABLED_CLASS : TYPING_TEXT_LINK_CLASS;
}
