import { useRef, useState } from 'react';
import { useT } from '../../../lib/i18n';
import type { Picture } from './raster';

const MAX_BYTES = 25 * 1024 * 1024;

/** Choose a picture from the device. It is opened here and sent nowhere. */
export function PictureInput({ onPicture }: { onPicture: (picture: Picture) => void }) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  // Counts the choices: a big picture can open after a later, smaller one.
  const latest = useRef(0);

  async function open(file: File | undefined) {
    if (file === undefined) return;
    latest.current += 1;
    const mine = latest.current;
    if (file.size > MAX_BYTES) {
      setError(t('That picture is over 25 MB.'));
      return;
    }
    try {
      const image = await createImageBitmap(file);
      if (mine !== latest.current) {
        image.close();
        return;
      }
      setError(null);
      onPicture({ image, width: image.width, height: image.height });
    } catch {
      if (mine === latest.current) setError(t('That file could not be opened as a picture.'));
    }
  }

  return (
    <div className="text-art__file">
      <label>
        <span>{t('Choose a picture')}</span>
        <input
          accept="image/*"
          onChange={(event) => void open(event.target.files?.[0])}
          type="file"
        />
      </label>
      <p className="subtle">{t('It stays on this device: nothing is uploaded.')}</p>
      {error !== null && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
