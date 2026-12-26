import { useRef, useState } from 'react';
import { useT } from '../../../lib/i18n';
import { ArtPreview } from './ArtPreview';
import type { Art } from './grid';

/** The preview, the code and the ways to take it away: the same for all tools. */
export function ArtOutput({
  art,
  limit,
  active,
  fileName,
}: { art: Art; limit: number; active: boolean; fileName: string }) {
  const t = useT();
  const box = useRef<HTMLTextAreaElement>(null);
  // The code that was copied, so a change since then un-says "Copied".
  const [copied, setCopied] = useState<string | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(art.code);
      setCopied(art.code);
    } catch {
      // No clipboard: select it so Ctrl+C does the job.
      box.current?.focus();
      box.current?.select();
    }
  }

  function save() {
    const url = URL.createObjectURL(new Blob([art.code], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="text-art__output">
      <ArtPreview active={active} drawn={art.drawn} />
      <div className="text-studio__under">
        <span className="subtle">
          {t('{count} of {max} characters', {
            count: art.code.length.toLocaleString('en-US'),
            max: limit.toLocaleString('en-US'),
          })}
        </span>
        <button onClick={() => void copy()} type="button">
          {copied === art.code ? t('Copied') : t('Copy the code')}
        </button>
        <button onClick={save} type="button">
          {t('Save as a file')}
        </button>
      </div>
      {!art.fits && (
        <p className="text-studio__problems">
          {t('Too long for this size: use fewer or smaller letters, or steady lights.')}
        </p>
      )}
      <textarea
        aria-label={t('Code')}
        className="text-studio__code text-art__code"
        readOnly
        ref={box}
        rows={3}
        spellCheck={false}
        value={art.code}
      />
      <p className="subtle">
        {t(
          'For a profile bio, and not yet tried in the game. Keep a copy of the bio you have now, paste all of this in, and look before you save. The colours of the lights are close, not exact.',
        )}
      </p>
    </div>
  );
}
