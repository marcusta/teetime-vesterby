import {
  course,
  holes,
  rounds,
  startingScore,
  lookup,
  allocate,
  allocateStrokes,
  computeMatchState,
  matchTeamPoints,
  sideTeam,
  matchId,
  findMatchById,
  type Match,
  type Round,
  type HoleResult,
  type MatchState,
  type Team,
} from '../calc.ts';
import type { StoredState } from './state.ts';

// ── Base path (reverse-proxy prefix) ─────────────────────────────────────

// When Caddy serves us at e.g. /teetime-vesterby/* and strips the prefix
// before forwarding, the server sees clean paths but the browser expects
// every href/action to include the prefix. Set via BASE_PATH env var.
let basePath = '';
export function setBasePath(p: string): void {
  basePath = p.replace(/\/+$/, '');
}
function href(path: string): string {
  // path starts with '/', result is `${basePath}${path}` (basePath has no trailing /)
  return `${basePath}${path}`;
}

// ── HTML escape ──────────────────────────────────────────────────────────

const escMap: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
function esc(s: string): string {
  return s.replace(/[&<>"']/g, c => escMap[c]!);
}

function teamLabel(ids: string[]): string {
  return ids.map(id => lookup(id).name).join(' & ');
}

function fmtNum(n: number): string {
  return n % 1 === 0 ? String(n) : n.toFixed(1);
}

function fmtHi(hi: number): string {
  return hi < 0 ? `+${(-hi).toFixed(1)}` : hi.toFixed(1);
}

function fmtCh(ch: number): string {
  return ch < 0 ? `+${-ch}` : String(ch);
}

// ── Totals ───────────────────────────────────────────────────────────────

interface Totals {
  blue: number;
  red: number;
}

interface ScoreboardTotals {
  actual: Totals;
  projected: Totals;
}

// Project an in-progress match as if it were closed right now: current
// leader takes the full points, an AS match is halved. Untouched matches
// contribute nothing.
function projectedMatchPoints(
  m: Match,
  ms: MatchState,
  pointsPerMatch: number
): { blue: number; red: number } {
  if (ms.finished) return matchTeamPoints(m, ms);
  if (ms.played === 0) return { blue: 0, red: 0 };
  const aTeam = sideTeam(m.a);
  const bTeam = sideTeam(m.b);
  const out = { blue: 0, red: 0 };
  if (ms.diff > 0) out[aTeam] += pointsPerMatch;
  else if (ms.diff < 0) out[bTeam] += pointsPerMatch;
  else {
    out[aTeam] += pointsPerMatch / 2;
    out[bTeam] += pointsPerMatch / 2;
  }
  return out;
}

function computeTotals(state: StoredState): ScoreboardTotals {
  const actual: Totals = { blue: startingScore.blue, red: startingScore.red };
  const projected: Totals = { blue: startingScore.blue, red: startingScore.red };
  for (const round of rounds) {
    for (let i = 0; i < round.matches.length; i++) {
      const id = matchId(round.id, i);
      const holesArr = state.matches[id]?.holes ?? [];
      const ms = computeMatchState(holesArr, round.length, round.pointsPerMatch);
      const m = round.matches[i];
      const pts = matchTeamPoints(m, ms);
      actual.blue += pts.blue;
      actual.red += pts.red;
      const proj = projectedMatchPoints(m, ms, round.pointsPerMatch);
      projected.blue += proj.blue;
      projected.red += proj.red;
    }
  }
  return { actual, projected };
}

// ── Shared pieces ────────────────────────────────────────────────────────

function renderScoreboard(state: StoredState): string {
  const { actual, projected } = computeTotals(state);
  const leading =
    actual.blue > actual.red ? 'blue' : actual.red > actual.blue ? 'red' : 'tie';
  const showProj = projected.blue !== actual.blue || projected.red !== actual.red;
  const blueProj = showProj
    ? `<span class="proj">(${fmtNum(projected.blue)})</span>`
    : '';
  const redProj = showProj
    ? `<span class="proj">(${fmtNum(projected.red)})</span>`
    : '';
  return `
    <a class="scoreboard ${leading}" href="${href('/')}">
      <div class="team blue">
        <span class="label">Blue</span>
        <span class="score">${fmtNum(actual.blue)}${blueProj}</span>
      </div>
      <div class="dash">—</div>
      <div class="team red">
        <span class="score">${redProj}${fmtNum(actual.red)}</span>
        <span class="label">Red</span>
      </div>
    </a>`;
}

function statusBadge(ms: MatchState, m: Match): string {
  if (ms.played === 0 && !ms.finished) {
    return `<span class="status pending">Not started</span>`;
  }
  let klass: string = 'neutral';
  if (ms.diff > 0) klass = sideTeam(m.a);
  else if (ms.diff < 0) klass = sideTeam(m.b);
  const tag = ms.finished ? 'final' : 'live';
  return `<span class="status ${klass} ${tag}">${esc(ms.status)}</span>`;
}

// ── Landing page: compact per-match scorecard ────────────────────────────

function renderCompactCard(round: Round, m: Match, idx: number, state: StoredState): string {
  const id = matchId(round.id, idx);
  const entry = state.matches[id];
  const ms = computeMatchState(entry?.holes ?? [], round.length, round.pointsPerMatch);
  const aTeam = sideTeam(m.a);
  const bTeam = sideTeam(m.b);
  const length = round.length;
  const [rangeFrom] = round.range;

  const cells = Array.from({ length }, (_, i) => {
    const r: HoleResult = entry?.holes[i] ?? null;
    let klass = 'empty';
    const content = rangeFrom + i + 1; // show course hole number (1–18)
    if (r === 'a') klass = aTeam;
    else if (r === 'b') klass = bTeam;
    else if (r === 'h') klass = 'half';
    return `<span class="sc-cell ${klass}">${content}</span>`;
  }).join('');

  return `
    <a class="match-card" href="${href(`/match/${encodeURIComponent(id)}`)}">
      <header class="match-head">
        <span class="match-num">M${idx + 1}</span>
        <div class="teams">
          <span class="side ${aTeam}">${esc(teamLabel(m.a))}</span>
          <span class="vs">vs</span>
          <span class="side ${bTeam}">${esc(teamLabel(m.b))}</span>
        </div>
        <span class="format">${m.format}</span>
        ${statusBadge(ms, m)}
      </header>
      <div class="scorecard">${cells}</div>
    </a>`;
}

function renderRoundSection(round: Round, state: StoredState): string {
  const header = `<h2>${esc(round.name)}${round.pointsPerMatch !== 1 ? ` <small>(${round.pointsPerMatch} pts/match)</small>` : ''}</h2>`;
  if (round.matches.length === 0) {
    return `<section class="round">${header}<p class="empty">Lineup TBD</p></section>`;
  }
  return `
    <section class="round">
      ${header}
      ${round.matches.map((m, i) => renderCompactCard(round, m, i, state)).join('')}
    </section>`;
}

// ── Match page: shot chips ───────────────────────────────────────────────

interface ChipRow {
  label: string;
  team: Team;
  shots: number;
}

function chipRows(round: Round, m: Match): ChipRow[] {
  const alloc = allocate(round, m);
  switch (alloc.format) {
    case 'bestball':
      return alloc.players.map(p => ({
        label: p.player.name,
        team: p.player.team,
        shots: p.shots,
      }));
    case 'foursome': {
      if (alloc.receiving === null) return [];
      const side = alloc.receiving === 'a' ? alloc.a : alloc.b;
      return [{ label: side.map(p => p.name).join(' & '), team: side[0].team, shots: alloc.diff }];
    }
    case 'singles': {
      if (alloc.receiving === null) return [];
      const winner = alloc.receiving === 'a' ? alloc.a : alloc.b;
      return [{ label: winner.name, team: winner.team, shots: alloc.diff }];
    }
  }
}

function renderShotChips(round: Round, m: Match): string {
  const rows = chipRows(round, m);
  if (rows.length === 0) {
    return '<p class="level">Level — no shots given</p>';
  }
  return `<div class="chips">${rows
    .map(r => `<span class="chip ${r.team}">${esc(r.label)} <b>${r.shots}</b></span>`)
    .join('')}</div>`;
}

// ── Match page: player info ──────────────────────────────────────────────

interface PlayerInfoRow {
  name: string;
  team: Team;
  hi: number;
  ch: number;
  ph: number | null;
}

function playerInfoRows(round: Round, m: Match): PlayerInfoRow[] {
  // CH should be the standard 18-hole course handicap (lookup() gives this).
  // PH is the actually-applied playing handicap for this match — only
  // bestball reduces (round-aware CH × 0.9), pulled from allocate().
  const alloc = allocate(round, m);
  const phById = new Map<string, number>();
  if (alloc.format === 'bestball') {
    for (const p of alloc.players) phById.set(p.player.id, p.ph);
  }
  return [...m.a, ...m.b].map(id => {
    const pl = lookup(id);
    return {
      name: pl.name,
      team: pl.team,
      hi: pl.hcpIndex,
      ch: pl.ch,
      ph: phById.get(id) ?? null,
    };
  });
}

function renderPlayerInfo(round: Round, m: Match): string {
  const rows = playerInfoRows(round, m);
  const showPh = rows.some(r => r.ph !== null);
  const head = `
    <tr>
      <th class="pi-name">Player</th>
      <th>HI</th>
      <th>CH</th>
      ${showPh ? '<th>PH</th>' : ''}
    </tr>`;
  const body = rows
    .map(r => `
      <tr class="${r.team}">
        <th class="pi-name">${esc(r.name)}</th>
        <td>${fmtHi(r.hi)}</td>
        <td>${fmtCh(r.ch)}</td>
        ${showPh ? `<td>${r.ph === null ? '—' : fmtCh(r.ph)}</td>` : ''}
      </tr>`)
    .join('');
  return `
    <section class="block">
      <h3>Player info</h3>
      <table class="players">
        <thead>${head}</thead>
        <tbody>${body}</tbody>
      </table>
    </section>`;
}

// ── Match page: hole-by-hole stroke scorecard ────────────────────────────

interface StrokeRow {
  label: string;
  shots: number;
  team: Team;
  perHole: number[];
}

function strokeRowsForMatch(round: Round, m: Match): StrokeRow[] {
  const alloc = allocate(round, m);
  switch (alloc.format) {
    case 'bestball':
      return alloc.players
        .filter(p => p.shots > 0)
        .map(p => ({
          label: p.player.name,
          shots: p.shots,
          team: p.player.team,
          perHole: allocateStrokes(round, p.shots),
        }));
    case 'foursome': {
      if (alloc.receiving === null) return [];
      const side = alloc.receiving === 'a' ? alloc.a : alloc.b;
      return [{
        label: side.map(p => p.name).join(' & '),
        shots: alloc.diff,
        team: side[0].team,
        perHole: allocateStrokes(round, alloc.diff),
      }];
    }
    case 'singles': {
      if (alloc.receiving === null) return [];
      const winner = alloc.receiving === 'a' ? alloc.a : alloc.b;
      return [{
        label: winner.name,
        shots: alloc.diff,
        team: winner.team,
        perHole: allocateStrokes(round, alloc.diff),
      }];
    }
  }
}

// Render the stroke table for a round (only the holes actually played).
function renderStrokeTable(round: Round, rows: StrokeRow[]): string {
  const [from, to] = round.range;
  const played = holes.slice(from, to + 1);
  const holeNums = played.map((_, i) => `<th>${from + i + 1}</th>`).join('');
  const parCells = played.map(h => `<td>${h.par}</td>`).join('');
  const siCells  = played.map(h => `<td>${h.si}</td>`).join('');
  const body = rows
    .map(r => {
      const cells = r.perHole
        .map(n => `<td class="s${n}">${n === 0 ? '' : n}</td>`)
        .join('');
      return `<tr class="${r.team}"><th>${esc(r.label)} <small>(${r.shots})</small></th>${cells}</tr>`;
    })
    .join('');
  return `
    <table class="strokes">
      <thead>
        <tr><th>Hole</th>${holeNums}</tr>
        <tr><th>Par</th>${parCells}</tr>
        <tr><th>SI</th>${siCells}</tr>
      </thead>
      <tbody>${body}</tbody>
    </table>`;
}

function renderStrokeScorecard(round: Round, m: Match): string {
  const rows = strokeRowsForMatch(round, m);
  if (rows.length === 0) return '';
  return `
    <details open class="stroke-card">
      <summary>Hole-by-hole strokes</summary>
      <div class="stroke-tables">
        ${renderStrokeTable(round, rows)}
      </div>
    </details>`;
}

// ── Match page: hole entry ───────────────────────────────────────────────

function renderHoleEntry(
  id: string,
  round: Round,
  holeIdx: number,
  result: HoleResult,
  aTeam: Team,
  bTeam: Team
): string {
  const courseHoleIdx = round.range[0] + holeIdx;
  const hole = holes[courseHoleIdx];
  const holeNum = courseHoleIdx + 1;
  const aActive = result === 'a' ? 'active' : '';
  const bActive = result === 'b' ? 'active' : '';
  const hActive = result === 'h' ? 'active' : '';
  const nActive = result === null ? 'active' : '';
  const aLabel = aTeam[0].toUpperCase() + aTeam.slice(1);
  const bLabel = bTeam[0].toUpperCase() + bTeam.slice(1);

  return `
    <form class="hole-row" method="post" action="${href(`/match/${encodeURIComponent(id)}/hole/${holeIdx}`)}">
      <div class="hole-meta">
        <span class="hnum">H${holeNum}</span>
        <span class="hinfo">Par ${hole?.par ?? ''} · SI ${hole?.si ?? ''}</span>
      </div>
      <div class="hole-btns">
        <button type="submit" name="winner" value="a" class="btn ${aTeam} ${aActive}">${aLabel}</button>
        <button type="submit" name="winner" value="b" class="btn ${bTeam} ${bActive}">${bLabel}</button>
        <button type="submit" name="winner" value="h" class="btn half ${hActive}">½</button>
        <button type="submit" name="winner" value="null" class="btn clear ${nActive}">−</button>
      </div>
    </form>`;
}

// ── Pages ────────────────────────────────────────────────────────────────

export function renderLandingPage(state: StoredState): string {
  const body = `
    <div class="page-head">${esc(course.name)} — CR ${course.cr}, Slope ${course.slope}, Par ${course.par}</div>
    ${renderScoreboard(state)}
    <main>${rounds.map(r => renderRoundSection(r, state)).join('')}</main>`;
  return shell('Scoreboard', body);
}

export function renderMatchPage(state: StoredState, id: string): string | null {
  const found = findMatchById(id);
  if (!found) return null;
  const { round, match: m, idx } = found;
  const entry = state.matches[id];
  const ms = computeMatchState(entry?.holes ?? [], round.length, round.pointsPerMatch);
  const aTeam = sideTeam(m.a);
  const bTeam = sideTeam(m.b);

  const holeRows = Array.from({ length: round.length }, (_, i) =>
    renderHoleEntry(id, round, i, entry?.holes[i] ?? null, aTeam, bTeam)
  ).join('');

  const body = `
    ${renderScoreboard(state)}
    <nav class="crumbs"><a href="${href('/')}">← All matches</a></nav>
    <section class="match-header">
      <div class="match-num-big">M${idx + 1}</div>
      <div class="teams-big">
        <div class="side ${aTeam}">${esc(teamLabel(m.a))}</div>
        <div class="vs">vs</div>
        <div class="side ${bTeam}">${esc(teamLabel(m.b))}</div>
      </div>
      <div class="meta-row">
        <span class="format">${m.format}</span>
        ${statusBadge(ms, m)}
        <span class="round-name">${esc(round.name)}</span>
      </div>
    </section>
    ${renderPlayerInfo(round, m)}
    <section class="block">
      ${renderShotChips(round, m)}
      ${renderStrokeScorecard(round, m)}
    </section>
    <section class="block">
      <h3>Score by hole</h3>
      <div class="holes">${holeRows}</div>
    </section>`;
  return shell(`Match M${idx + 1}`, body);
}

// ── Shell ────────────────────────────────────────────────────────────────

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Golf Trip</title>
<style>${CSS}</style>
</head>
<body>
${body}
</body>
</html>`;
}

// ── CSS ──────────────────────────────────────────────────────────────────

const CSS = `
:root {
  color-scheme: light dark;
  --bg: #f6f6f8;
  --fg: #14161c;
  --muted: #6b6f78;
  --card: #ffffff;
  --border: #e4e5ea;
  --blue: #1f5fd6;
  --blue-soft: rgba(31, 95, 214, 0.14);
  --red: #d62c2c;
  --red-soft: rgba(214, 44, 44, 0.14);
  --half: #8b6d2c;
  --half-soft: rgba(139, 109, 44, 0.18);
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0f1115;
    --fg: #e9e9ec;
    --muted: #9a9aa3;
    --card: #181a20;
    --border: #2a2d36;
    --blue: #6ea8ff;
    --blue-soft: rgba(110, 168, 255, 0.18);
    --red: #ff6b6b;
    --red-soft: rgba(255, 107, 107, 0.18);
    --half: #d9b968;
    --half-soft: rgba(217, 185, 104, 0.18);
  }
}
* { box-sizing: border-box; }
html, body { margin: 0; }
body {
  background: var(--bg);
  color: var(--fg);
  font: 15px/1.4 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  padding: 0 14px 40px;
  max-width: 760px;
  margin-inline: auto;
}
a { color: inherit; text-decoration: none; }
.page-head {
  padding: 14px 0 8px;
  font-size: 13px;
  color: var(--muted);
}
.scoreboard {
  position: sticky;
  top: 0;
  z-index: 10;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 12px 16px;
  margin: 8px 0 14px;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 8px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
  cursor: pointer;
}
.scoreboard .team { display: flex; align-items: center; gap: 8px; }
.scoreboard .team.blue { justify-content: flex-start; color: var(--blue); }
.scoreboard .team.red  { justify-content: flex-end;   color: var(--red); }
.scoreboard .label { font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; font-weight: 700; }
.scoreboard .score { font-size: 30px; font-weight: 800; font-variant-numeric: tabular-nums; display: inline-flex; align-items: baseline; gap: 5px; }
.scoreboard .score .proj { font-size: 19px; font-weight: 700; color: var(--muted); }
.scoreboard .dash { color: var(--muted); font-weight: 600; }
h2 {
  font-size: 13px;
  margin: 20px 0 8px;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--border);
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  font-weight: 700;
}
h2 small { font-weight: 500; text-transform: none; letter-spacing: 0; }
h3 {
  font-size: 12px;
  margin: 0 0 8px;
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  font-weight: 700;
}
.empty { color: var(--muted); font-style: italic; padding: 8px 0; }

/* ── Landing: match cards ── */
a.match-card {
  display: block;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 11px 13px;
  margin-bottom: 10px;
  transition: border-color 0.12s ease;
}
a.match-card:hover, a.match-card:focus { border-color: var(--muted); }
.match-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.match-num { font-weight: 800; color: var(--muted); min-width: 26px; font-size: 13px; }
.teams { display: flex; gap: 8px; align-items: center; flex: 1 1 auto; flex-wrap: wrap; }
.side { font-weight: 600; }
.side.blue { color: var(--blue); }
.side.red  { color: var(--red); }
.vs { color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; }
.format {
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--muted);
  padding: 2px 6px;
  border: 1px solid var(--border);
  border-radius: 4px;
}
.status {
  font-size: 11px;
  font-weight: 800;
  padding: 3px 9px;
  border-radius: 999px;
  white-space: nowrap;
  letter-spacing: 0.02em;
}
.status.pending { background: var(--border); color: var(--muted); }
.status.neutral { background: var(--border); color: var(--fg); }
.status.blue    { background: var(--blue-soft); color: var(--blue); }
.status.red     { background: var(--red-soft);  color: var(--red); }
.status.final   { text-transform: uppercase; letter-spacing: 0.05em; }

/* ── Landing: compact scorecard ── */
.scorecard {
  display: flex;
  gap: 2px;
  flex-wrap: wrap;
}
.sc-cell {
  flex: 1 0 auto;
  min-width: 20px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 600;
  color: var(--muted);
  background: var(--border);
  border-radius: 4px;
}
.sc-cell.divider { margin-left: 6px; }
.sc-cell.empty  { background: var(--border); color: var(--muted); }
.sc-cell.blue   { background: var(--blue);  color: #fff; }
.sc-cell.red    { background: var(--red);   color: #fff; }
.sc-cell.half   { background: var(--half-soft); color: var(--half); }

/* ── Match page ── */
.crumbs { font-size: 13px; margin: 6px 0 10px; }
.crumbs a { color: var(--muted); }
.crumbs a:hover { color: var(--fg); }
.match-header {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 14px 16px;
  margin-bottom: 14px;
}
.match-num-big {
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.08em;
  color: var(--muted);
  text-transform: uppercase;
  margin-bottom: 2px;
}
.teams-big {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 18px;
  font-weight: 700;
  margin-bottom: 8px;
}
.teams-big .vs {
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
}
.meta-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12px;
}
.meta-row .round-name { color: var(--muted); }
.block {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 14px 16px;
  margin-bottom: 14px;
}
.level { margin: 0 0 6px; color: var(--muted); font-style: italic; font-size: 13px; }

/* ── Shot chips (match page) ── */
.chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  font-size: 13px;
  border-radius: 999px;
  background: rgba(120, 120, 130, 0.14);
  color: var(--fg);
}
.chip.blue { background: var(--blue-soft); color: var(--blue); }
.chip.red  { background: var(--red-soft);  color: var(--red); }
.chip b { font-weight: 800; }

/* ── Player info table (match page) ── */
table.players {
  border-collapse: collapse;
  width: 100%;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
table.players th, table.players td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--border);
  text-align: right;
  font-weight: 600;
}
table.players thead th {
  color: var(--muted);
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}
table.players th.pi-name {
  text-align: left;
  width: 100%;
}
table.players tbody tr.blue th.pi-name { color: var(--blue); }
table.players tbody tr.red  th.pi-name { color: var(--red); }
table.players tbody tr:last-child th,
table.players tbody tr:last-child td { border-bottom: none; }

/* ── Stroke scorecard (match page) ── */
.stroke-card { margin-top: 4px; }
.stroke-card summary {
  cursor: pointer;
  color: var(--muted);
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  font-weight: 700;
  padding: 4px 0;
  list-style: none;
}
.stroke-card summary::-webkit-details-marker { display: none; }
.stroke-card summary::before {
  content: "▸";
  display: inline-block;
  margin-right: 6px;
  transition: transform 0.12s ease;
}
.stroke-card[open] summary::before { transform: rotate(90deg); }
.stroke-tables {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 8px;
}
table.strokes {
  border-collapse: collapse;
  font-size: 12px;
  width: 100%;
  table-layout: fixed;
}
table.strokes th, table.strokes td {
  padding: 5px 2px;
  border-bottom: 1px solid var(--border);
  text-align: center;
  font-weight: 500;
}
table.strokes thead th {
  color: var(--muted);
  font-size: 11px;
  font-weight: 700;
}
table.strokes thead tr:first-child th { color: var(--fg); }
table.strokes tbody th {
  text-align: left;
  font-weight: 700;
  padding-right: 8px;
  padding-left: 2px;
  width: 88px;
  font-size: 12px;
}
table.strokes tbody th small { color: var(--muted); font-weight: 500; }
table.strokes tbody tr.blue th { color: var(--blue); }
table.strokes tbody tr.red th { color: var(--red); }
table.strokes td.s0 { color: transparent; }
table.strokes td.s1 {
  background: rgba(120, 120, 130, 0.18);
  font-weight: 800;
  color: var(--fg);
}
table.strokes td.s2 {
  background: rgba(120, 120, 130, 0.36);
  font-weight: 800;
  color: var(--fg);
}
@media (max-width: 380px) {
  table.strokes tbody th { width: 72px; font-size: 11px; }
  table.strokes th, table.strokes td { padding: 4px 1px; font-size: 11px; }
}

/* ── Hole entry forms ── */
.holes { display: flex; flex-direction: column; gap: 2px; }
form.hole-row {
  display: grid;
  grid-template-columns: minmax(110px, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: 7px 0;
  border-top: 1px dashed var(--border);
  margin: 0;
}
form.hole-row:first-child { border-top: none; }
.hole-meta { display: flex; flex-direction: column; gap: 1px; }
.hnum { font-weight: 700; font-size: 13px; }
.hinfo { font-size: 11px; color: var(--muted); }
.hole-btns { display: flex; gap: 4px; }
button.btn {
  all: unset;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 50px;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  font-size: 12px;
  font-weight: 700;
  color: var(--muted);
  background: var(--card);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
button.btn:hover { border-color: var(--muted); }
button.btn.blue { color: var(--blue); }
button.btn.red  { color: var(--red); }
button.btn.half { color: var(--half); font-size: 14px; }
button.btn.clear { font-size: 16px; }
button.btn.blue.active {
  background: var(--blue); color: #fff; border-color: var(--blue);
}
button.btn.red.active {
  background: var(--red); color: #fff; border-color: var(--red);
}
button.btn.half.active {
  background: var(--half-soft); color: var(--half); border-color: var(--half);
}
button.btn.clear.active {
  background: var(--muted); color: var(--bg); border-color: var(--muted);
}
@media (max-width: 440px) {
  button.btn { min-width: 44px; padding: 0 8px; }
}
`;
