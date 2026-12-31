import type { Translate } from '../../lib/i18n';

export function t11Labels(t: Translate) {
  return {
    buildings: {
      watchtower: t('Watchtower'),
      guild: t('Alliance center'),
      fighter: t('Fighter camp'),
      shooter: t('Shooter camp'),
      rider: t('Rider camp'),
      military_center: t('Military center'),
    },
    pieces: {
      helmet: t('Helmet'),
      chest: t('Chestplate'),
      gloves: t('Gloves'),
      legs: t('Leg armor'),
      boots: t('Boots'),
      core: t('Armor core'),
    },
    strategies: {
      reserve: t('Save all parts'),
      green: t('Stop after green'),
      yellow: t('Stop after yellow'),
      orange: t('Stop after orange'),
      red: t('Include red'),
    },
    heats: [t('Green'), t('Yellow'), t('Orange'), t('Red')],
    scope: {
      minimalWT: t('Watchtower and prerequisites'),
      core: t('Watchtower and main camp'),
      withMC: t('Watchtower, main camp and military center'),
      all3withMC: t('Watchtower, all camps and military center'),
    },
  };
}
