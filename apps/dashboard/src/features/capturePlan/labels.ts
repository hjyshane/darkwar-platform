// The words for what the capture plan stores as numbers.

import type { Translate } from '../../lib/i18n';
import type { Camp } from './sites';

/** A camp by number and where its base is on the season map. */
export function campLabel(camp: Camp, t: Translate): string {
  const labels: Record<Camp, string> = {
    1: t('Camp 1 (top left)'),
    2: t('Camp 2 (top middle)'),
    3: t('Camp 3 (right upper)'),
    4: t('Camp 4 (right lower)'),
    5: t('Camp 5 (bottom right)'),
    6: t('Camp 6 (bottom middle)'),
    7: t('Camp 7 (left lower)'),
    8: t('Camp 8 (left upper)'),
  };
  return labels[camp];
}
