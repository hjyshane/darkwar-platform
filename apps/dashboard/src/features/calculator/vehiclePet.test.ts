import { describe, expect, it } from 'vitest';
import { chipLabel, chipLevel, chipStarChoice } from './chips';
import { KIND_OPTIONS, VEHICLE_TRACKS, goalsFor } from './model';
import { petBreaks, petSkillAt, petSkillRange } from './petSkills';
import { DEFAULT_STATE, calculatorHash, parseCalculatorHash } from './url';

describe('vehicle tracks', () => {
  it('offers one vehicle menu, with its three legacy URL kinds', () => {
    expect(VEHICLE_TRACKS.map((x) => x.id)).toEqual(['vehicle', 'vehicle_part', 'chip']);
    expect(
      KIND_OPTIONS.filter((x) => VEHICLE_TRACKS.some((track) => track.id === x.id)),
    ).toHaveLength(1);
    for (const { id } of VEHICLE_TRACKS) {
      const url = `#/calculator?kind=${id}&subject=4&from=38&to=41`;
      expect(calculatorHash(parseCalculatorHash(url))).toBe(url);
    }
  });
  it('keeps a partial same-star target valid and carries steps across a whole star', () => {
    expect(chipStarChoice(3, 37, 100)).toBe(37);
    expect(chipStarChoice(4, 37, 100)).toBe(40);
    expect(chipLabel(chipLevel(9, 9) + 1)).toBe('10★ 0/10');
  });
});

const pet = { ...DEFAULT_STATE, kind: 'pet' as const, subject: '4', from: 50, to: 50, skill: true };
describe('pet skill and breakthrough', () => {
  it('prices the last breakthrough on its own, with no food', () => {
    expect(goalsFor(pet)).toEqual([{ kind: 'pet_break', subject: '4', from: 49, to: 50 }]);
    expect(goalsFor({ ...pet, skill: false })).toEqual([]);
    expect(goalsFor({ ...pet, from: 49, skill: false })).toEqual([
      { kind: 'pet', subject: '4', from: 49, to: 50 },
    ]);
  });
  it('does not charge a breakthrough already paid and preserves the status in the link', () => {
    const state = { ...pet, to: 60, completed: true };
    expect(petBreaks(state)).toEqual([60]);
    expect(petBreaks({ ...state, skill: false })).toEqual([]);
    expect(petBreaks({ ...state, completed: false })).toEqual([50, 60]);
    expect(parseCalculatorHash(calculatorHash(state))).toEqual(state);
    expect(parseCalculatorHash('#/calculator?kind=chip&from=50&skill=1&bt=1')).not.toHaveProperty(
      'skill',
    );
  });
  it('handles the final breakthrough for all four grades and an already maxed skill', () => {
    for (const cap of [60, 70, 80, 100]) {
      const last = petSkillRange({ ...pet, from: cap, to: 999 }, cap);
      expect(petBreaks(last)).toEqual([cap]);
      expect(goalsFor({ ...last, completed: true })).toEqual([]);
      expect(petSkillAt(cap, true)).toBe(cap / 10);
    }
  });
  it('includes exactly the levels still needed and the remaining skill upgrades', () => {
    for (const cap of [60, 70, 80, 100])
      for (let from = 1; from <= cap; from++) {
        for (const completed of [false, true]) {
          const start = Math.floor(from / 10) - (from % 10 === 0 && !completed ? 1 : 0);
          for (let rank = start + 1; rank <= cap / 10; rank++) {
            const state = petSkillRange({ ...pet, from, to: rank * 10, completed }, cap);
            const goals = goalsFor(state);
            const count = goals.filter((x) => x.kind === 'pet_break').length;
            const food = goals
              .filter((x) => x.kind === 'pet')
              .reduce((total, g) => total + g.to - g.from, 0);
            if (count !== rank - start || food !== rank * 10 - from)
              throw Error(JSON.stringify(state));
          }
        }
      }
  });
});
