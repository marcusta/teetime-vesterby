import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import {
  rounds,
  scrambleHoleResults,
  DEFAULT_CONFIG,
  type HoleResult,
  type RuntimeConfig,
  type ScrambleScores,
} from '../calc.ts';

// Persistent state lives at data/state.json next to the project root.
const STATE_DIR = 'data';
const STATE_PATH = 'data/state.json';
const STATE_TMP = 'data/state.json.tmp';

export interface MatchEntry {
  holes: HoleResult[];
  scramble?: ScrambleScores;
}

export interface StoredState {
  matches: Record<string, MatchEntry>;
  config: RuntimeConfig;
  version: number;
}

function sanitizeShots(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && Number.isInteger(v) && v >= 1 && v <= 30
    ? v
    : null;
}

// Guarantees every match in data.json has an entry, with an array sized to
// its round's length. Scramble matches additionally carry per-team gross
// score arrays; their derived holes are recomputed from those scores.
function hydrate(partial: Partial<StoredState> | null): StoredState {
  const matches: StoredState['matches'] = {};
  for (const round of rounds) {
    for (let i = 0; i < round.matches.length; i++) {
      const m = round.matches[i];
      const id = `${round.id}-${i}`;
      const existing = partial?.matches?.[id];
      const len = round.length;
      if (m.format === 'scramble') {
        const s = (existing as { scramble?: Partial<ScrambleScores> } | undefined)?.scramble;
        const blue = Array.from({ length: len }, (_, k) => sanitizeShots(s?.blue?.[k]));
        const red  = Array.from({ length: len }, (_, k) => sanitizeShots(s?.red?.[k]));
        const scramble: ScrambleScores = { blue, red };
        matches[id] = { holes: scrambleHoleResults(scramble, len), scramble };
      } else {
        const existingHoles = existing?.holes;
        const holes: HoleResult[] = Array.from({ length: len }, (_, k) => {
          const v = existingHoles?.[k];
          return v === 'a' || v === 'b' || v === 'h' ? v : null;
        });
        matches[id] = { holes };
      }
    }
  }
  const config: RuntimeConfig = {
    sundayHoles: partial?.config?.sundayHoles === 9 ? 9 : DEFAULT_CONFIG.sundayHoles,
  };
  return { matches, config, version: partial?.version ?? 0 };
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
  if (entry.scramble) throw new Error(`Cannot set hole result on scramble match: ${id}`);
  if (holeIdx < 0 || holeIdx >= entry.holes.length) {
    throw new Error(`Hole index out of range: ${holeIdx}`);
  }
  entry.holes[holeIdx] = winner;
  state.version += 1;
  return state;
}

export function setConfig(patch: Partial<RuntimeConfig>): StoredState {
  if (patch.sundayHoles === 9 || patch.sundayHoles === 18) {
    state.config.sundayHoles = patch.sundayHoles;
  }
  state.version += 1;
  return state;
}

export function setScrambleScores(
  id: string,
  holeIdx: number,
  blue: number | null,
  red: number | null
): StoredState {
  const entry = state.matches[id];
  if (!entry?.scramble) throw new Error(`Not a scramble match: ${id}`);
  const len = entry.holes.length;
  if (holeIdx < 0 || holeIdx >= len) {
    throw new Error(`Hole index out of range: ${holeIdx}`);
  }
  entry.scramble.blue[holeIdx] = blue;
  entry.scramble.red[holeIdx] = red;
  entry.holes = scrambleHoleResults(entry.scramble, len);
  state.version += 1;
  return state;
}
