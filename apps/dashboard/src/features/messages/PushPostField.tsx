import { useQuery } from '@tanstack/react-query';
import { useT } from '../../lib/i18n';
import { EditorSide } from '../board/PostEditorFrame';
import { REACH_QUERY, fetchReach } from './data';

/** "Also push it to phones", in the notice and guide editors (0419). Off until
 * ticked: a push interrupts people, so each one is a decision. Draws nothing
 * while the number is unknown or before 0419 is applied. */
export function PushPostField({
  value,
  onChange,
}: {
  value: boolean;
  onChange: (next: boolean) => void;
}) {
  const t = useT();
  const { data: reach } = useQuery({ queryKey: REACH_QUERY, queryFn: fetchReach });
  if (reach == null) return null;
  return (
    <EditorSide title={t('Push alert')}>
      <div className="field-checks">
        <label>
          <input
            checked={value}
            onChange={(event) => onChange(event.target.checked)}
            type="checkbox"
          />
          {t('Also push it to members’ phones')}
        </label>
      </div>
      <p className="subtle">
        {t('{count} people have this on. Nobody gets the same post twice.', { count: reach.posts })}
      </p>
    </EditorSide>
  );
}
