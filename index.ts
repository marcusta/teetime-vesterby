import {
  course,
  players,
  rounds,
  courseHandicap,
  lookup,
  allocate,
  type Player,
  type Match,
  type Round,
  type BestballAlloc,
  type FoursomeAlloc,
  type SinglesAlloc,
} from './calc.ts';

// ── Formatting helpers ───────────────────────────────────────────────────

function fmtHi(hi: number): string {
  return hi < 0 ? `+${(-hi).toFixed(1)}` : hi.toFixed(1);
}

function fmtCh(ch: number): string {
  return ch < 0 ? `+${-ch}` : String(ch);
}

function teamLabel(ids: string[]): string {
  return ids.map(id => lookup(id).name).join(' & ');
}

// ── Short summary (default) ──────────────────────────────────────────────

function summarize(round: Round, m: Match): string {
  const alloc = allocate(round, m);
  switch (alloc.format) {
    case 'bestball':
      return alloc.players.map(p => `${p.player.name} ${p.shots}`).join(', ');
    case 'foursome': {
      if (alloc.receiving === null) return 'Level — no shots given';
      const side = alloc.receiving === 'a' ? m.a : m.b;
      return `${teamLabel(side)} get ${alloc.diff}`;
    }
    case 'singles': {
      if (alloc.receiving === null) return 'Level — no shots given';
      const winner = alloc.receiving === 'a' ? alloc.a : alloc.b;
      return `${winner.name} gets ${alloc.diff}`;
    }
  }
}

// ── Detailed view ────────────────────────────────────────────────────────

function renderBestballDetail(alloc: BestballAlloc, m: Match): string[] {
  const lines = [`  ${teamLabel(m.a)}  vs  ${teamLabel(m.b)}`, ''];
  lines.push('    Player        HI     CH    PH    Shots');
  for (const p of alloc.players) {
    lines.push(
      `    ${p.player.name.padEnd(10)}  ${fmtHi(p.player.hcpIndex).padStart(5)}    ${fmtCh(p.player.ch).padStart(3)}   ${fmtCh(p.ph).padStart(3)}    ${p.shots}`
    );
  }
  lines.push('');
  lines.push('    → PH = round(CH × 0.90). Lowest PH plays scratch.');
  return lines;
}

function renderFoursomeDetail(alloc: FoursomeAlloc, m: Match): string[] {
  const lines = [`  ${teamLabel(m.a)}  vs  ${teamLabel(m.b)}`, ''];
  lines.push('    Player        HI     CH');
  for (const pl of [...alloc.a, ...alloc.b]) {
    lines.push(
      `    ${pl.name.padEnd(10)}  ${fmtHi(pl.hcpIndex).padStart(5)}    ${fmtCh(pl.ch).padStart(3)}`
    );
  }
  lines.push('');
  lines.push(`    A (PH): ${alloc.a.map(p => fmtCh(p.ch)).join(' + ')}  =  ${fmtCh(alloc.aSum)}`);
  lines.push(`    B (PH): ${alloc.b.map(p => fmtCh(p.ch)).join(' + ')}  =  ${fmtCh(alloc.bSum)}`);
  lines.push('');
  if (alloc.receiving === null) {
    lines.push('    → Even. No shots given.');
  } else {
    const side = alloc.receiving === 'a' ? m.a : m.b;
    lines.push(`    → ${teamLabel(side)} receives ${alloc.diff} shots.`);
  }
  return lines;
}

function renderSinglesDetail(alloc: SinglesAlloc): string[] {
  const lines = [`  ${alloc.a.name}  vs  ${alloc.b.name}`, ''];
  lines.push('    Player        HI     CH (= PH)');
  for (const pl of [alloc.a, alloc.b]) {
    lines.push(
      `    ${pl.name.padEnd(10)}  ${fmtHi(pl.hcpIndex).padStart(5)}    ${fmtCh(pl.ch).padStart(3)}`
    );
  }
  lines.push('');
  if (alloc.receiving === null) {
    lines.push('    → Even. No shots given.');
  } else {
    const winner = alloc.receiving === 'a' ? alloc.a : alloc.b;
    lines.push(`    → ${winner.name} receives ${alloc.diff} shots.`);
  }
  return lines;
}

function renderDetail(round: Round, m: Match, idx: number): string[] {
  const alloc = allocate(round, m);
  const header = `Match ${idx + 1}  [${m.format}]`;
  switch (alloc.format) {
    case 'bestball': return [header, ...renderBestballDetail(alloc, m)];
    case 'foursome': return [header, ...renderFoursomeDetail(alloc, m)];
    case 'singles':  return [header, ...renderSinglesDetail(alloc)];
  }
}

// ── Entry ────────────────────────────────────────────────────────────────

const bar = '='.repeat(72);
const rule = '─'.repeat(72);
const detail = process.argv.includes('--detail');

console.log(bar);
console.log(`Course: ${course.name}   CR ${course.cr}   Slope ${course.slope}   Par ${course.par}`);
console.log(bar);
console.log();

if (detail) {
  console.log('Course handicaps   —   CH = HI × (Slope/113) + (CR − Par)');
  console.log(rule);
  const entries = Object.entries(players);
  const blue = entries.filter(([, pl]) => pl.team === 'blue');
  const red = entries.filter(([, pl]) => pl.team === 'red');
  const printRoster = (label: string, list: [string, Player][]) => {
    console.log(`${label}:`);
    console.log('  Player        HI     CH');
    for (const [, pl] of list) {
      const ch = courseHandicap(pl.hcpIndex);
      console.log(`  ${pl.name.padEnd(10)}  ${fmtHi(pl.hcpIndex).padStart(5)}    ${fmtCh(ch).padStart(3)}`);
    }
  };
  printRoster('BLUE', blue);
  console.log();
  printRoster('RED', red);
  console.log();

  for (const round of rounds) {
    console.log(rule);
    console.log(round.name);
    console.log(rule);
    round.matches.forEach((m, i) => {
      for (const line of renderDetail(round, m, i)) console.log(line);
      console.log();
    });
  }
} else {
  for (const round of rounds) {
    console.log(round.name);
    console.log(rule);
    round.matches.forEach((m, i) => {
      const suffix = m.format === 'singles' ? '  (singles)' : '';
      console.log(`  M${i + 1}  ${teamLabel(m.a)}  vs  ${teamLabel(m.b)}${suffix}`);
      console.log(`      → ${summarize(round, m)}`);
    });
    console.log();
  }
  console.log('(run with --detail for full handicap breakdown, or `bun holes` for stroke allocation per hole)');
}
