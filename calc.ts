import data from './data.json' with { type: 'json' };

// ── Types ────────────────────────────────────────────────────────────────

export type Format = 'bestball' | 'foursome' | 'singles' | 'scramble';
export type Team = 'red' | 'blue';

export interface Player {
  name: string;
  team: Team;
  hcpIndex: number;
}

export interface PlayerWithCh extends Player {
  id: string;
  ch: number;
}

export interface Course {
  name: string;
  cr: number;
  slope: number;
  par: number;
}

export interface Hole {
  par: number;
  si: number;
}

export interface Match {
  format: Format;
  a: string[];
  b: string[];
  // Optional per-match hole range override. Used by scramble rounds where
  // each match plays a distinct 3-hole segment within a single round.
  range?: [number, number];
}

export interface ScrambleScores {
  blue: (number | null)[];
  red: (number | null)[];
}

export interface Round {
  id: string;
  name: string;
  length: number;              // holes played in each match in this round
  range: [number, number];     // 0-indexed inclusive hole range, e.g. [0, 8]
  pointsPerMatch: number;
  matches: Match[];
}

export interface StartingScore {
  blue: number;
  red: number;
}

interface Data {
  course: Course;
  holes: Hole[];
  players: Record<string, Player>;
  startingScore: StartingScore;
  rounds: Round[];
}

// ── Data ─────────────────────────────────────────────────────────────────

export const { course, holes, players, rounds, startingScore } = data as unknown as Data;

export function matchId(roundId: string, idx: number): string {
  return `${roundId}-${idx}`;
}

export function findMatchById(
  id: string
): { round: Round; match: Match; idx: number } | null {
  for (const round of rounds) {
    for (let i = 0; i < round.matches.length; i++) {
      if (matchId(round.id, i) === id) {
        return { round, match: round.matches[i], idx: i };
      }
    }
  }
  return null;
}

// ── Core calculations ────────────────────────────────────────────────────

// WHS course handicap: HI × (Slope / 113) + (CR − Par), rounded to nearest int.
export function courseHandicap(hcpIndex: number): number {
  return Math.round(hcpIndex * (course.slope / 113) + (course.cr - course.par));
}

// 9-hole CH is half of the 18-hole CH (rounded). Used when a round is played
// over 9 holes only.
export function courseHandicapForRound(hcpIndex: number, round: Round): number {
  const full = courseHandicap(hcpIndex);
  if (round.length >= 18) return full;
  return Math.round(full / 2);
}

export function lookup(id: string): PlayerWithCh {
  const pl = players[id];
  if (!pl) throw new Error(`Unknown player: ${id}`);
  return { ...pl, id, ch: courseHandicap(pl.hcpIndex) };
}

function lookupForRound(id: string, round: Round): PlayerWithCh {
  const pl = players[id];
  if (!pl) throw new Error(`Unknown player: ${id}`);
  return { ...pl, id, ch: courseHandicapForRound(pl.hcpIndex, round) };
}

// Distribute `shots` across the holes actually played in a round.
// Returns an array of length round.length (index 0 = first played hole).
// Strokes go to the lowest-SI holes first (within the played range). When
// shots exceed the number of holes, additional strokes pile on the lowest
// SIs (standard WHS approach).
export function allocateStrokes(round: Round, shots: number): number[] {
  const len = round.length;
  if (shots <= 0) return Array(len).fill(0);
  const [from, to] = round.range;
  const played = holes.slice(from, to + 1);
  // Rank each played hole by its SI (rank 1 = lowest SI = hardest).
  const indices = played.map((_, i) => i);
  indices.sort((a, b) => played[a].si - played[b].si);
  const rankByIdx = new Map<number, number>();
  indices.forEach((i, rankIdx) => rankByIdx.set(i, rankIdx + 1));
  const base = Math.floor(shots / len);
  const mod = shots % len;
  return played.map((_, i) => {
    const rank = rankByIdx.get(i)!;
    return base + (rank <= mod ? 1 : 0);
  });
}

// ── Per-format allocation ────────────────────────────────────────────────

export interface BestballAlloc {
  format: 'bestball';
  players: Array<{ player: PlayerWithCh; ph: number; shots: number }>;
}

export interface FoursomeAlloc {
  format: 'foursome';
  a: PlayerWithCh[];
  b: PlayerWithCh[];
  aSum: number;
  bSum: number;
  diff: number;
  receiving: 'a' | 'b' | null;
}

export interface SinglesAlloc {
  format: 'singles';
  a: PlayerWithCh;
  b: PlayerWithCh;
  diff: number;
  receiving: 'a' | 'b' | null;
}

export type MatchAlloc = BestballAlloc | FoursomeAlloc | SinglesAlloc;

export function bestballAllocation(round: Round, m: Match): BestballAlloc {
  // 4-ball matchplay: PH = round(CH × 0.90), lowest PH plays scratch.
  // CH is round-aware (halved for 9-hole rounds).
  const all = [...m.a, ...m.b].map(id => lookupForRound(id, round));
  const ph = all.map(pl => ({ player: pl, ph: Math.round(pl.ch * 0.9) }));
  const lowest = Math.min(...ph.map(p => p.ph));
  return {
    format: 'bestball',
    players: ph.map(p => ({ player: p.player, ph: p.ph, shots: p.ph - lowest })),
  };
}

export function foursomeAllocation(round: Round, m: Match): FoursomeAlloc {
  // User's rule: team PH = sum of partners' CH. Higher total receives the diff.
  const a = m.a.map(id => lookupForRound(id, round));
  const b = m.b.map(id => lookupForRound(id, round));
  const aSum = a.reduce((s, p) => s + p.ch, 0);
  const bSum = b.reduce((s, p) => s + p.ch, 0);
  const diff = Math.abs(aSum - bSum);
  const receiving = aSum === bSum ? null : aSum > bSum ? 'a' : 'b';
  return { format: 'foursome', a, b, aSum, bSum, diff, receiving };
}

export function singlesAllocation(round: Round, m: Match): SinglesAlloc {
  const a = lookupForRound(m.a[0], round);
  const b = lookupForRound(m.b[0], round);
  const diff = Math.abs(a.ch - b.ch);
  const receiving = a.ch === b.ch ? null : a.ch > b.ch ? 'a' : 'b';
  return { format: 'singles', a, b, diff, receiving };
}

export function allocate(round: Round, m: Match): MatchAlloc {
  switch (m.format) {
    case 'bestball': return bestballAllocation(round, m);
    case 'foursome': return foursomeAllocation(round, m);
    case 'singles':  return singlesAllocation(round, m);
  }
}

// ── Match state (result tracking) ────────────────────────────────────────

export type HoleResult = 'a' | 'b' | 'h' | null;

export interface MatchState {
  holes: HoleResult[];
  aWins: number;
  bWins: number;
  halved: number;
  played: number;
  remaining: number;
  diff: number;            // aWins − bWins (can be negative)
  lead: number;            // |diff|
  closed: boolean;         // mathematically decided early
  allDone: boolean;        // every hole played
  finished: boolean;       // closed || allDone
  status: string;          // "3 up thru 7", "AS thru 5", "3&2", "1 up", "Halved", "Not started"
  winner: 'a' | 'b' | null;
  points: { a: number; b: number };
}

export function computeMatchState(
  holes: HoleResult[],
  totalHoles: number,
  pointsPerMatch: number
): MatchState {
  const aWins = holes.filter(h => h === 'a').length;
  const bWins = holes.filter(h => h === 'b').length;
  const halved = holes.filter(h => h === 'h').length;
  const played = aWins + bWins + halved;
  const remaining = Math.max(0, totalHoles - played);
  const diff = aWins - bWins;
  const lead = Math.abs(diff);
  const closed = played > 0 && lead > remaining;
  const allDone = played >= totalHoles;
  const finished = closed || allDone;

  let status: string;
  let winner: 'a' | 'b' | null = null;

  if (played === 0) {
    status = 'Not started';
  } else if (closed) {
    winner = diff > 0 ? 'a' : 'b';
    status = `${lead}&${remaining}`;
  } else if (allDone) {
    if (diff === 0) {
      status = 'Halved';
    } else {
      winner = diff > 0 ? 'a' : 'b';
      status = `${lead} up`;
    }
  } else if (diff === 0) {
    status = `AS thru ${played}`;
  } else {
    status = `${lead} up thru ${played}`;
  }

  const points = { a: 0, b: 0 };
  if (finished) {
    if (winner === 'a') points.a = pointsPerMatch;
    else if (winner === 'b') points.b = pointsPerMatch;
    else {
      points.a = pointsPerMatch / 2;
      points.b = pointsPerMatch / 2;
    }
  }

  return {
    holes,
    aWins,
    bWins,
    halved,
    played,
    remaining,
    diff,
    lead,
    closed,
    allDone,
    finished,
    status,
    winner,
    points,
  };
}

export function sideTeam(ids: string[]): Team {
  return lookup(ids[0]).team;
}

// Resolve which team plays the 'a' or 'b' side of a match. Player matches
// derive from the first listed player; scramble matches have no players,
// so the convention is a = blue, b = red.
export function matchSideTeam(m: Match, side: 'a' | 'b'): Team {
  const ids = side === 'a' ? m.a : m.b;
  if (ids.length > 0) return lookup(ids[0]).team;
  return side === 'a' ? 'blue' : 'red';
}

// Effective hole range for a single match (per-match override or round default).
export function matchRange(round: Round, m: Match): [number, number] {
  return m.range ?? round.range;
}

// Derive per-hole match-play results from scramble gross scores. Holes
// where one team's score is missing are unresolved (null) and don't
// contribute to the match state.
export function scrambleHoleResults(s: ScrambleScores, length: number): HoleResult[] {
  const out: HoleResult[] = [];
  for (let i = 0; i < length; i++) {
    const b = s.blue[i] ?? null;
    const r = s.red[i] ?? null;
    if (b === null || r === null) { out.push(null); continue; }
    if (b < r) out.push('a');
    else if (r < b) out.push('b');
    else out.push('h');
  }
  return out;
}

// Map an in-progress or finished match state onto team points for this match.
export function matchTeamPoints(m: Match, ms: MatchState): { blue: number; red: number } {
  const aTeam = matchSideTeam(m, 'a');
  const bTeam = matchSideTeam(m, 'b');
  const out = { blue: 0, red: 0 };
  out[aTeam] += ms.points.a;
  out[bTeam] += ms.points.b;
  return out;
}
