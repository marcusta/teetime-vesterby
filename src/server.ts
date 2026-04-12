import { loadState, getState, setHole, setScrambleScores, setConfig, saveState } from './state.ts';
import { renderLandingPage, renderMatchPage, setBasePath, computeTotals } from './view.ts';
import { findMatchById, type HoleResult } from '../calc.ts';

loadState();

const port = Number(process.env.PORT ?? 3402);
const basePath = (process.env.BASE_PATH ?? '').replace(/\/+$/, '');
setBasePath(basePath);

function text(body: string, status = 200, contentType = 'text/plain; charset=utf-8'): Response {
  return new Response(body, { status, headers: { 'content-type': contentType } });
}
function html(body: string, status = 200): Response {
  return text(body, status, 'text/html; charset=utf-8');
}
function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
function redirect(location: string): Response {
  return new Response(null, { status: 303, headers: { location } });
}

function parseWinner(v: unknown): HoleResult | undefined {
  if (v === null || v === 'null' || v === '') return null;
  if (v === 'a' || v === 'b' || v === 'h') return v;
  return undefined;
}

async function readWinner(req: Request): Promise<HoleResult | undefined> {
  const ct = req.headers.get('content-type') ?? '';
  if (ct.startsWith('application/json')) {
    try {
      const body = (await req.json()) as { winner?: unknown };
      return parseWinner(body?.winner);
    } catch {
      return undefined;
    }
  }
  // form-urlencoded (default for HTML form submission)
  try {
    const form = await req.formData();
    return parseWinner(form.get('winner'));
  } catch {
    return undefined;
  }
}

const server = Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);
    const { pathname } = url;

    if (req.method === 'GET' && pathname === '/health') {
      return text('ok');
    }

    if (req.method === 'GET' && (pathname === '/' || pathname === '')) {
      return html(renderLandingPage(getState()));
    }

    // GET /match/:id
    const mMatch = pathname.match(/^\/match\/([^/]+)$/);
    if (mMatch && req.method === 'GET') {
      const id = decodeURIComponent(mMatch[1]);
      const page = renderMatchPage(getState(), id);
      if (page === null) return text('unknown match', 404);
      return html(page);
    }

    // POST /match/:id/hole/:h — accepts JSON or form-urlencoded
    const mHole = pathname.match(/^\/match\/([^/]+)\/hole\/(\d+)$/);
    if (mHole && req.method === 'POST') {
      const id = decodeURIComponent(mHole[1]);
      const holeIdx = Number(mHole[2]);
      const found = findMatchById(id);
      if (!found) return text('unknown match', 404);
      const winner = await readWinner(req);
      if (winner === undefined) return text('invalid winner', 400);
      try {
        setHole(id, holeIdx, winner);
      } catch (e) {
        return text(String(e instanceof Error ? e.message : e), 400);
      }
      await saveState();
      return redirect(`${basePath}/match/${encodeURIComponent(id)}`);
    }

    // POST /match/:id/scramble/:h — body: blue=<n|""> red=<n|"">
    const mScramble = pathname.match(/^\/match\/([^/]+)\/scramble\/(\d+)$/);
    if (mScramble && req.method === 'POST') {
      const id = decodeURIComponent(mScramble[1]);
      const holeIdx = Number(mScramble[2]);
      const found = findMatchById(id);
      if (!found || found.match.format !== 'scramble') {
        return text('not a scramble match', 404);
      }
      const parseShots = (v: FormDataEntryValue | null): number | null | undefined => {
        if (v === null) return null;
        const s = String(v).trim();
        if (s === '') return null;
        const n = Number(s);
        if (Number.isFinite(n) && Number.isInteger(n) && n >= 1 && n <= 30) return n;
        return undefined;
      };
      let blue: number | null | undefined;
      let red: number | null | undefined;
      try {
        const form = await req.formData();
        blue = parseShots(form.get('blue'));
        red  = parseShots(form.get('red'));
      } catch {
        return text('invalid scramble entry', 400);
      }
      if (blue === undefined || red === undefined) return text('invalid shots', 400);
      try {
        setScrambleScores(id, holeIdx, blue, red);
      } catch (e) {
        return text(String(e instanceof Error ? e.message : e), 400);
      }
      await saveState();
      if ((req.headers.get('accept') ?? '').includes('application/json')) {
        const s = getState();
        const totals = computeTotals(s);
        const holeResult = s.matches[id]?.holes[holeIdx] ?? null;
        return json({ holeResult, version: s.version, ...totals });
      }
      return redirect(`${basePath}/match/${encodeURIComponent(id)}`);
    }

    if (req.method === 'POST' && pathname === '/api/config') {
      let sundayHoles: 9 | 18 | undefined;
      try {
        const form = await req.formData();
        const v = form.get('sundayHoles');
        if (v === '9') sundayHoles = 9;
        else if (v === '18') sundayHoles = 18;
      } catch {
        return text('invalid config', 400);
      }
      if (sundayHoles === undefined) return text('invalid sundayHoles', 400);
      setConfig({ sundayHoles });
      await saveState();
      return redirect(`${basePath}/`);
    }

    if (req.method === 'GET' && pathname === '/api/state') {
      return json(getState());
    }

    if (req.method === 'GET' && pathname === '/api/version') {
      return json({ version: getState().version });
    }

    return text('not found', 404);
  },
});

console.log(
  `teetime listening on http://localhost:${server.port}${basePath ? ` (base path: ${basePath})` : ''}`
);
