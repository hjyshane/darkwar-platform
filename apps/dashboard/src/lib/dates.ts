import { dateFormat } from './dateFormat';
import { useLanguage } from './i18n';

/** `dateFormat` for a component: the reader's own language. */
export function useDateFormat(
  options: Intl.DateTimeFormatOptions,
  englishLocale: 'en-GB' | 'en-US' = 'en-GB',
): Intl.DateTimeFormat {
  return dateFormat(useLanguage().language, options, englishLocale);
}
