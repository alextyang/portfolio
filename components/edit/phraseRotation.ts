// Pure policy and tokenization, shared by the editor controller and its tests.
export const STAGGER_MS = 250;
export const WORD_MS = 2000;
export const HOLD_MS = 3000;
export const FADE_OUT_MS = 450;
export const PICK_HOLD_MS = 15000;

export function mayTurn(state: {
  hidden: boolean; panel: boolean; hovered: boolean; focused: boolean;
  selected: boolean; busy: boolean; dragging: boolean; now: number; pickedUntil: number;
}) {
  return !state.hidden && !state.panel && !state.hovered && !state.focused &&
    !state.selected && !state.busy && !state.dragging && state.now >= state.pickedUntil;
}

// Keep whitespace and explicit soft breaks intact, including blank lines.
export function splitPhrase(text: string) {
  let word = 0;
  return text.split(/(\n|[^\S\n]+)/).filter(Boolean).map(value => ({
    value, word: /\S/.test(value) ? word++ : null,
  }));
}

export function revealDuration(text: string) {
  const words = splitPhrase(text).filter(token => token.word !== null).length;
  return Math.max(0, words - 1) * STAGGER_MS + WORD_MS;
}
