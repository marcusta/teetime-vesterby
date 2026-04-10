import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { rounds, type HoleResult } from '../calc.ts';

// Persistent state lives at data/state.json next to the project root.
const STATE_DIR = 'data';
const STATE_PATH = 'data/state.json';
const STATE_TMP = 'data/state.json.tmp';

export interface StoredState {
  matches: Record<string, { holes: HoleResult[] }>;
  version: number;
}

// Guarantees every match in data.json has an entry, with an array sized to
// its round's length. Missing fields are backfilled without clobbering
// existing data.
function hydrate(partial: Partial<StoredState> | null): StoredState {
  const matches: StoredState['matches'] = {};
  for (const round of rounds) {
    for (let i = 0; i < round.matches.length; i++) {
      const id = `${round.id}-${i}`;
      const existing = partial?.matches?.[id]?.holes;
      const holes: HoleResult[] = Array.from({ length: round.length }, (_, k) => {
        const v = existing?.[k];
        return v === 'a' || v === 'b' || v === 'h' ? v : null;
      });
      matches[id] = { holes };
    }
  }
  return { matches, version: partial?.version ?? 0 };
}

let state: StoredState = hydrate(null);

export function loadState(): void {
  mkdirSync(STATE_DIR, { recursive: true });
  if (!existsSync(STATE_PATH)) {
    state = hydrate(null);
    saveState();
    return;
  }
  try {
    const raw = readFileSync(STATE_PATH, 'utf8');
    state = hydrate(JSON.parse(raw));
  } catch {
    state = hydrate(null);
  }
}

// Serial write queue — a single Bun process, but chained writes avoid
// any race between overlapping POST handlers.
let writeChain: Promise<void> = Promise.resolve();

export function saveState(): Promise<void> {
  writeChain = writeChain.then(() => {
    const json = JSON.stringify(state, null, 2);
    writeFileSync(STATE_TMP, json);
    renameSync(STATE_TMP, STATE_PATH);
  });
  return writeChain;
}

export function getState(): StoredState {
  return state;
}

export function setHole(
  id: string,
  holeIdx: number,
  winner: HoleResult
): StoredState {
  const entry = state.matches[id];
  if (!entry) throw new Error(`Unknown match: ${id}`);
  if (holeIdx < 0 || holeIdx >= entry.holes.length) {
    throw new Error(`Hole index out of range: ${holeIdx}`);
  }
  entry.holes[holeIdx] = winner;
  state.version += 1;
  return state;
}
