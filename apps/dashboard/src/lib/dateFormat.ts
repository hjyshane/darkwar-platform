// Without React, so that data modules may use it (dates.ts has the hook).
//
// Dates in the reader's language. English keeps the locale each screen was
// written in (`en-GB` unless it says otherwise), so an English reader sees
// exactly what was there before.

import type { Language } from './i18n/core';

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The formatter for `language`, kept: building one is slow and tables ask for
 * the same one on every row. */
export function dateFormat(
  language: Language,
  options: Intl.DateTimeFormatOptions,
  englishLocale: 'en-GB' | 'en-US' = 'en-GB',
): Intl.DateTimeFormat {
  const locale = language === 'en' ? englishLocale : language;
  const key = `${locale} ${JSON.stringify(options)}`;
  const kept = formatters.get(key);
  if (kept !== undefined) return kept;
  const made = new Intl.DateTimeFormat(locale, options);
  formatters.set(key, made);
  return made;
}
