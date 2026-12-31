import { useLanguageChannels } from '../../lib/channels';
import { LANGUAGES } from '../../lib/i18n';
import { MESSAGE_MAX } from './alarmLogic';

/** A board's message once per language (0467): a box for each language that has
 *  a Discord channel, and for any already written. Empty posts the board's
 *  message as it is. With no language channel there is nothing to show. */
export function BoardTranslations({
  id,
  original,
  value,
  onChange,
}: {
  id: string;
  /** The board's own message, shown where a box is empty. */
  original: string;
  value: Readonly<Record<string, string>>;
  onChange: (next: Record<string, string>) => void;
}) {
  const { data } = useLanguageChannels();
  const shown = LANGUAGES.filter(
    (language) =>
      language.code !== 'en' && ((data ?? []).includes(language.code) || language.code in value),
  );
  if (shown.length === 0) {
    return null;
  }
  return (
    <fieldset className="field">
      <legend>The message in other languages</legend>
      <p className="subtle">
        For each language's Discord channel. An empty box posts the message above as it is.
      </p>
      {shown.map((language) => (
        <div className="field" key={language.code}>
          <label htmlFor={`${id}-${language.code}`}>{language.name}</label>
          <textarea
            id={`${id}-${language.code}`}
            lang={language.code}
            maxLength={MESSAGE_MAX}
            onChange={(event) => onChange({ ...value, [language.code]: event.target.value })}
            placeholder={original}
            rows={2}
            value={value[language.code] ?? ''}
          />
        </div>
      ))}
    </fieldset>
  );
}
