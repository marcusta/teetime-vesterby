import { writeFileSync, mkdirSync } from 'node:fs';
import {
  course,
  holes,
  rounds,
  lookup,
  allocate,
  allocateStrokes,
  type Match,
  type Round,
  type Team,
} from './calc.ts';

// ── Helpers ──────────────────────────────────────────────────────────────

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

function sideTeam(ids: string[]): Team {
  return lookup(ids[0]).team;
}

// Rows for the "who gets shots" chip row of a match.
interface ShotsRow {
  label: string;
  shots: number;
  team: Team;
}

function shotsRows(round: Round, m: Match): ShotsRow[] {
  const alloc = allocate(round, m);
  switch (alloc.format) {
    case 'bestball':
      return alloc.players.map(p => ({
        label: p.player.name,
        shots: p.shots,
        team: p.player.team,
      }));
    case 'foursome': {
      if (alloc.receiving === null) return [];
      const side = alloc.receiving === 'a' ? alloc.a : alloc.b;
      return [{
        label: side.map(p => p.name).join(' & '),
        shots: alloc.diff,
        team: side[0].team,
      }];
    }
    case 'singles': {
      if (alloc.receiving === null) return [];
      const winner = alloc.receiving === 'a' ? alloc.a : alloc.b;
      return [{
        label: winner.name,
        shots: alloc.diff,
        team: winner.team,
      }];
    }
  }
}

// Rows for the hole-by-hole stroke table of a match.
interface HoleRow {
  label: string;
  shots: number;
  team: Team;
  perHole: number[];
}

function holeRows(round: Round, m: Match): HoleRow[] {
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

// ── Renderers ────────────────────────────────────────────────────────────

function renderMatch(round: Round, m: Match, idx: number): string {
  const aTeam = sideTeam(m.a);
  const bTeam = sideTeam(m.b);
  const shots = shotsRows(round, m);
  const holesData = holeRows(round, m);
  const [from, to] = round.range;
  const played = holes.slice(from, to + 1);

  const shotsHtml =
    shots.length === 0
      ? `<p class="level">Level — no shots given</p>`
      : `<div class="chips">${shots
          .map(
            r =>
              `<span class="chip ${r.team}">${esc(r.label)} <b>${r.shots}</b></span>`
          )
          .join('')}</div>`;

  const holesHtml =
    holesData.length === 0
      ? ''
      : `
      <details>
        <summary>Hole-by-hole strokes</summary>
        <div class="table-wrap">
          <table class="holes">
            <thead>
              <tr><th>Hole</th>${played.map((_, i) => `<th>${from + i + 1}</th>`).join('')}</tr>
              <tr><th>Par</th>${played.map(h => `<th>${h.par}</th>`).join('')}</tr>
              <tr><th>SI</th>${played.map(h => `<th>${h.si}</th>`).join('')}</tr>
            </thead>
            <tbody>
              ${holesData
                .map(
                  r => `
                <tr class="${r.team}">
                  <th>${esc(r.label)} <small>(${r.shots})</small></th>
                  ${r.perHole.map(n => `<td class="s${n}">${n || ''}</td>`).join('')}
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </details>`;

  return `
    <article class="match">
      <header class="match-head">
        <span class="match-num">M${idx + 1}</span>
        <div class="teams">
          <span class="side ${aTeam}">${esc(teamLabel(m.a))}</span>
          <span class="vs">vs</span>
          <span class="side ${bTeam}">${esc(teamLabel(m.b))}</span>
        </div>
        <span class="format">${m.format}</span>
      </header>
      ${shotsHtml}
      ${holesHtml}
    </article>`;
}

function renderRound(r: Round): string {
  return `
    <section class="round">
      <h2>${esc(r.name)}</h2>
      ${r.matches.map((m, i) => renderMatch(r, m, i)).join('')}
    </section>`;
}

// ── CSS ──────────────────────────────────────────────────────────────────

const css = `
:root {
  color-scheme: light dark;
  --bg: #f6f6f8;
  --fg: #14161c;
  --muted: #6b6f78;
  --card: #ffffff;
  --border: #e4e5ea;
  --blue: #1f5fd6;
  --blue-bg: rgba(31, 95, 214, 0.12);
  --red: #d62c2c;
  --red-bg: rgba(214, 44, 44, 0.12);
  --s1-bg: rgba(50, 50, 60, 0.12);
  --s2-bg: rgba(50, 50, 60, 0.26);
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0f1115;
    --fg: #e9e9ec;
    --muted: #9a9aa3;
    --card: #181a20;
    --border: #2a2d36;
    --blue: #6ea8ff;
    --blue-bg: rgba(110, 168, 255, 0.16);
    --red: #ff6b6b;
    --red-bg: rgba(255, 107, 107, 0.16);
    --s1-bg: rgba(230, 230, 240, 0.12);
    --s2-bg: rgba(230, 230, 240, 0.26);
  }
}
* { box-sizing: border-box; }
html, body { margin: 0; }
body {
  background: var(--bg);
  color: var(--fg);
  font: 15px/1.4 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  padding: 16px;
  max-width: 920px;
  margin-inline: auto;
}
header.page {
  padding: 4px 0 16px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 8px;
}
header.page h1 { margin: 0 0 4px; font-size: 22px; }
header.page p { margin: 0; color: var(--muted); font-size: 13px; }
h2 {
  font-size: 16px;
  margin: 22px 0 10px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border);
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  font-weight: 600;
}
.match {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px 14px;
  margin-bottom: 10px;
}
.match-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.match-num {
  font-weight: 700;
  color: var(--muted);
  font-size: 13px;
  min-width: 24px;
}
.teams {
  display: flex;
  gap: 8px;
  align-items: center;
  flex: 1 1 auto;
  flex-wrap: wrap;
}
.side { font-weight: 600; }
.side.blue { color: var(--blue); }
.side.red  { color: var(--red); }
.vs {
  color: var(--muted);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.format {
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--muted);
  padding: 2px 6px;
  border: 1px solid var(--border);
  border-radius: 4px;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  font-size: 13px;
  border-radius: 999px;
  background: rgba(120, 120, 130, 0.14);
  color: var(--fg);
}
.chip.blue { background: var(--blue-bg); color: var(--blue); }
.chip.red  { background: var(--red-bg); color: var(--red); }
.chip b { font-weight: 700; }
.level { margin: 0; color: var(--muted); font-style: italic; font-size: 13px; }
details { margin-top: 10px; }
summary {
  cursor: pointer;
  color: var(--muted);
  font-size: 13px;
  user-select: none;
  padding: 2px 0;
}
.table-wrap {
  margin-top: 8px;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}
table.holes {
  border-collapse: collapse;
  font-size: 12px;
  white-space: nowrap;
}
table.holes th, table.holes td {
  padding: 5px 7px;
  border-bottom: 1px solid var(--border);
  text-align: center;
  min-width: 22px;
}
table.holes thead th {
  font-weight: 600;
  color: var(--muted);
}
table.holes thead tr:first-child th { color: var(--fg); }
table.holes tbody th {
  text-align: left;
  font-weight: 600;
  padding-right: 12px;
}
table.holes tbody th small { color: var(--muted); font-weight: 500; }
table.holes tbody tr.blue th { color: var(--blue); }
table.holes tbody tr.red th { color: var(--red); }
table.holes td.s0 { color: var(--border); }
table.holes td.s1 {
  background: var(--s1-bg);
  font-weight: 600;
}
table.holes td.s2 {
  background: var(--s2-bg);
  font-weight: 700;
}
`;

// ── Page assembly ────────────────────────────────────────────────────────

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Golf Trip — Handicap</title>
<style>${css}</style>
</head>
<body>
<header class="page">
  <h1>Golf Trip — Handicap</h1>
  <p>${esc(course.name)} — CR ${course.cr}, Slope ${course.slope}, Par ${course.par}</p>
</header>
<main>
${rounds.map(renderRound).join('')}
</main>
</body>
</html>`;

mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.html', html);
console.log('Wrote dist/index.html');
