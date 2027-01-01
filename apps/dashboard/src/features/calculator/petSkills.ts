import { breakthroughsCrossed } from '../planner/targets';
import type { CalculatorState } from './url';

// Levels 10, 20, … are two states: reached, then broken through.
// The skill view prices through the final breakthrough, including at cap.
export const PET_INTERVAL = 10;

export function atMilestone(level: number) {
  return level > 0 && level % PET_INTERVAL === 0;
}

export function petSkillAt(level: number, completed = false) {
  return Math.max(0, Math.floor((level - (completed ? 0 : 1)) / PET_INTERVAL));
}

export function petBreaks(state: CalculatorState) {
  return breakthroughsCrossed(
    state.from,
    state.to + (state.skill ? 1 : 0),
    state.completed && atMilestone(state.from) ? state.from : 0,
  );
}

export function petSkillRange(state: CalculatorState, cap: number): CalculatorState {
  const last = Math.floor(cap / PET_INTERVAL) * PET_INTERVAL;
  const from = Math.min(last, Math.max(1, state.from));
  const completed = atMilestone(from) && !!state.completed;
  const first = (petSkillAt(from, completed) + 1) * PET_INTERVAL;
  const to = Math.min(last, Math.max(first, Math.ceil(state.to / PET_INTERVAL) * PET_INTERVAL));
  return { ...state, from, to, completed };
}
