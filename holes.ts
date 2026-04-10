import {
  course,
  holes,
  rounds,
  lookup,
  allocate,
  allocateStrokes,
  type Match,
  type Round,
  type PlayerWithCh,
} from './calc.ts';

// ── Formatting helpers ───────────────────────────────────────────────────

function pad(n: number | string): string {
  return String(n).padStart(2, ' ');
}

function teamLabel(ids: string[]): string {
  return ids.map(id => lookup(id).name).join(' & ');
}

function strokeCell(n: number): string {
  if (n <= 0) return ' .';
  return pad(n);
}

// ── Reusable table for one match ─────────────────────────────────────────

// Each row is a labelled receiver with their hole-by-hole stroke counts.
interface Row {
  label: string;
  shots: number;
  perHole: number[];
}

function renderTable(round: Round, rows: Row[]): string[] {
  const labelWidth = Math.max(12, ...rows.map(r => r.label.length + 6));
  const [from, to] = round.range;
  const played = holes.slice(from, to + 1);
  const padCells = (cells: string[]) => cells.map(pad).join(' ');

  const headerHole = 'Hole'.padEnd(labelWidth) + padCells(played.map((_, i) => String(from + i + 1)));
  const headerPar  = 'Par'.padEnd(labelWidth)  + padCells(played.map(h => String(h.par)));
  const headerSi   = 'SI'.padEnd(labelWidth)   + padCells(played.map(h => String(h.si)));

  const lines = [
    headerHole,
    headerPar,
    headerSi,
    '─'.repeat(headerHole.length),
  ];

  for (const row of rows) {
    const label = `${row.label} (${row.shots})`.padEnd(labelWidth);
    lines.push(label + padCells(row.perHole.map(strokeCell)));
  }

  return lines;
}

// ── Per-match row builders ───────────────────────────────────────────────

function rowsForMatch(round: Round, m: Match): Row[] {
  const alloc = allocate(round, m);

  switch (alloc.format) {
    case 'bestball':
      return alloc.players.map(p => ({
        label: p.player.name,
        shots: p.shots,
        perHole: allocateStrokes(round, p.shots),
      }));

    case 'foursome': {
      if (alloc.receiving === null) return [];
      const side: PlayerWithCh[] = alloc.receiving === 'a' ? alloc.a : alloc.b;
      return [{
        label: side.map(p => p.name).join(' & '),
        shots: alloc.diff,
        perHole: allocateStrokes(round, alloc.diff),
      }];
    }

    case 'singles': {
      if (alloc.receiving === null) return [];
      const winner = alloc.receiving === 'a' ? alloc.a : alloc.b;
      return [{
        label: winner.name,
        shots: alloc.diff,
        perHole: allocateStrokes(round, alloc.diff),
      }];
    }
  }
}

// ── Entry ────────────────────────────────────────────────────────────────

const bar = '='.repeat(80);
const rule = '─'.repeat(80);

console.log(bar);
console.log(`Course: ${course.name}   CR ${course.cr}   Slope ${course.slope}   Par ${course.par}`);
console.log(bar);
console.log();
console.log('Hole-by-hole stroke allocation per match.');
console.log('Cell shows strokes received on that hole (. = none, 1 or 2 = strokes).');
console.log('Number in parentheses after the name = total shots in the match.');
console.log();

for (const round of rounds) {
  console.log(rule);
  console.log(round.name);
  console.log(rule);

  round.matches.forEach((m, i) => {
    const suffix = m.format === 'singles' ? '  (singles)' : '';
    console.log(`M${i + 1}  ${teamLabel(m.a)}  vs  ${teamLabel(m.b)}${suffix}`);
    const rows = rowsForMatch(round, m);
    if (rows.length === 0) {
      console.log('  (level — no shots given)');
    } else {
      for (const line of renderTable(round, rows)) console.log('  ' + line);
    }
    console.log();
  });
}
