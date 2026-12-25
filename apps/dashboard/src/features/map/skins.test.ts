import { describe, expect, it } from 'vitest';
import { skinName } from './skins';

const names = new Map([
  [10016, { name: 'Hankster', nameKo: '햄스터 탱크' }],
  [10052, { name: 'Unnamed in Korean', nameKo: null }],
]);

describe('skinName', () => {
  it('follows the reader, and falls back to the language there is', () => {
    expect(skinName(names, 10016, 'ko')).toBe('햄스터 탱크');
    expect(skinName(names, 10016, 'de')).toBe('Hankster');
    expect(skinName(names, 10052, 'ko')).toBe('Unnamed in Korean');
  });

  it('is null for no skin, one not on file, and names that are not in yet', () => {
    expect(skinName(names, null, 'en')).toBeNull();
    expect(skinName(names, 99999, 'en')).toBeNull();
    expect(skinName(undefined, 10016, 'en')).toBeNull();
  });
});
