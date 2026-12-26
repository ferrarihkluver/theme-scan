/* Adds the newest trading days to the Strategy v8 backtests ("歷史回測").
   v8/data2/ holds the history the page came with (it ends on 2026-10-26). This script keeps the days since then in
   data/v8/bt/: ext.json (closes and prices, one more day after every US close) and w1.json ... w20.json (the starts that
   completed a holding period of 1 to 20 years since then). The page joins both. It runs right after runner/v8signal.js,
   which leaves the Nasdaq-100 closes it used in the file named by V8_SERIES.
   Only official closes are stored: a day whose close is still an estimate waits for the next run. A stored day is never
   changed (V8_REBUILD=true starts again from the end of v8/data2). The page's own code does all the sums, so the numbers
   here and on the page can't drift apart.
   Prices: TQQQ and IEF from Alpaca with splits and dividends, joined on the last stored day; cash earns the 3-month
   T-bill rate (FRED DTB3), as in the stored history. Plain Node 20, no packages. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..'), SRC = path.join(ROOT, 'v8', 'data2'), OUT = path.join(ROOT, 'data', 'v8', 'bt');
const AP = {'APCA-API-KEY-ID': process.env.ALPACA_KEY_ID || '', 'APCA-API-SECRET-KEY': process.env.ALPACA_SECRET_KEY || ''};
const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const write = (n, o) => { fs.mkdirSync(OUT, {recursive: true}); fs.writeFileSync(path.join(OUT, n + '.json'), JSON.stringify(o)); };
const day = ms => new Date(ms).toISOString().slice(0, 10), gap = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5;
const H = 20;

function pageCode() {
  const all = [...fs.readFileSync(path.join(ROOT, 'v8', 'index.html'), 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1]);
  return ['SimCore = api', 'ExCore = api', 'SigCore = api'].map(mark => {
    const code = all.find(x => x.includes(mark)); if (!code) throw new Error(mark + ' not found in v8/index.html');
    const ctx = {module: {exports: {}}, Math, Float64Array, Int32Array, Uint8Array, Int16Array, Map, Set, Date, Number, String, Array, Object, isNaN, NaN, Infinity};
    vm.runInNewContext(code, ctx); return ctx.module.exports; });
}
async function text(url, headers) {
  for (let n = 0; ; n++) {
    try { const r = await fetch(url, {headers, signal: AbortSignal.timeout(25e3)}); if (r.ok) return await r.text(); throw new Error(`HTTP ${r.status} from ${new URL(url).host}`); }
    catch (e) { if (n >= 2) throw e; await new Promise(r => setTimeout(r, 4000 * (n + 1))); } }
}
async function bars(from, adjustment) { // {TQQQ: Map(day -> close), IEF: ...}
  const o = {TQQQ: new Map(), IEF: new Map()}; let tok = '';
  do { const j = JSON.parse(await text(`https://data.alpaca.markets/v2/stocks/bars?symbols=TQQQ,IEF&timeframe=1Day&start=${from}&limit=10000&adjustment=${adjustment}&feed=sip${tok ? '&page_token=' + encodeURIComponent(tok) : ''}`, AP));
    for (const s in j.bars || {}) for (const b of j.bars[s]) o[s].set(b.t.slice(0, 10), b.c); tok = j.next_page_token; } while (tok);
  return o;
}
function dates(d0, days) { const D = [d0]; let t = Date.parse(d0 + 'T00:00:00Z'); for (const g of days) { t += g * 864e5; D.push(day(t)); } return D; }
const unpack = s => ({D: dates(s.d0, s.days), C: s.C, O: s.O.map(x => 1 + x / 1e7), L: s.L.map(x => 1 + x / 1e7), gs: s.gs});

(async () => {
  const [Sim, Ex, Sig] = pageCode(), b = read(path.join(SRC, 'base.json')), s = read(path.join(SRC, 'sig.json')), S = read(process.env.V8_SERIES || '');
  if (!S || S.from !== b.end) throw new Error('no new closes from runner/v8signal.js');
  let x = process.env.V8_REBUILD === 'true' ? null : read(path.join(OUT, 'ext.json'));
  if (!x || x.v !== 1 || x.from !== b.end) x = {v: 1, from: b.end, end: b.end, days: [], C: [], O: [], L: [], gs: [], px: [], bpx: [], rf: [], scale: 1};
  const rebuilt = !x.days.length, before = x.days.length;

  /* the new days, in order, up to the first one whose close is an estimate or that has no TQQQ or IEF price yet */
  const all = await bars(x.end, 'all'), split = await bars(x.end, 'split'), est = new Set(S.est);
  const p0 = all.TQQQ.get(x.end), i0 = all.IEF.get(x.end), P0 = x.px.length ? x.px[x.px.length - 1] : b.px[b.px.length - 1], I0 = x.bpx.length ? x.bpx[x.bpx.length - 1] : b.bpx[b.bpx.length - 1];
  if (!(p0 > 0 && i0 > 0)) throw new Error('Alpaca has no TQQQ or IEF price for ' + x.end);
  const r7 = v => Math.round((v - 1) * 1e7);
  for (let k = 0; k < S.D.length; k++) { const d = S.D[k]; if (d <= x.end) continue;
    const p = all.TQQQ.get(d), q = all.IEF.get(d); if (est.has(d) || !(p > 0 && q > 0)) { console.log(`${d}: ${est.has(d) ? 'the Nasdaq-100 close is still an estimate' : 'no TQQQ or IEF price yet'}, added by a later run.`); break; }
    x.days.push(gap(x.end, d)); x.C.push(Math.round(S.C[k] * 100) / 100); x.O.push(r7(S.O[k])); x.L.push(r7(S.L[k]));
    x.px.push(+(P0 * p / p0).toPrecision(12)); x.bpx.push(+(I0 * q / i0).toPrecision(12)); x.end = d; }
  /* the prices on the page are in today's shares: the last one equals the real close, whatever splits and dividends came since */
  const lastP = split.TQQQ.get(x.end); if (lastP > 0 && x.px.length) x.scale = +(lastP / x.px[x.px.length - 1]).toPrecision(10);
  x.gs = S.gs.filter(g => g[0] > s.gs[s.gs.length - 1][0]);
  /* cash: the T-bill rate of each day, from base.json's last day on; days FRED has not published yet use the last known rate */
  try { const T = new Map((await text(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=DTB3&cosd=${day(Date.parse(b.end) - 20 * 864e5)}`)).trim().split(/\r?\n/).slice(1).map(l => l.split(',')).filter(r => r[1] && isFinite(+r[1])).map(r => [r[0], +r[1] / 100 / 252]));
    let v = b.rf[b.rf.length - 1]; const D = dates(b.end, x.days); for (const [d, y] of T) if (d <= D[0]) v = y; x.rf = D.map(d => +(v = T.get(d) ?? v).toPrecision(8)); }
  catch (e) { console.log('::warning::FRED DTB3: ' + e.message + ' (the last known rate is used)'); }
  while (x.rf.length < x.days.length + 1) x.rf.push(x.rf.length ? x.rf[x.rf.length - 1] : +b.rf[b.rf.length - 1].toPrecision(8));
  const added = x.days.length - before; if (!x.days.length) { console.log('No new trading day yet.'); return; }

  /* the same steps as the page: signal, prices, then every start that has just completed a holding period */
  const G = Sig.build(unpack(Ex.extSig(s, x))), X = Ex.buildBase(Ex.extBase(b, x, G, Sig.wB)), G0 = G.D.indexOf(X.D[0]);
  if (X.n !== b.px.length + x.days.length || G.D[G0 + X.n - 1] !== X.D[X.n - 1] || X.D[X.n - 1] !== x.end) throw new Error('the new days do not line up');
  for (let k = b.px.length; k < X.n; k++) if (!(X.B.px[k] > 0) || Math.abs(X.B.px[k] / X.B.px[k - 1] - 1) > 0.6 || !(X.wT[k] >= 0 && X.wT[k] <= 1)) throw new Error('a price or target looks wrong on ' + X.D[k]);
  let rows = 0;
  for (let h = 1; h <= H; h++) {
    const n0 = read(path.join(SRC, `w${h}.json`)).n; let w = rebuilt ? null : read(path.join(OUT, `w${h}.json`));
    if (!w || w.n0 !== n0) { w = {h, n0}; for (const c of Ex.WK) w[c] = []; }
    const had = w.e.length; for (let r; (r = Ex.wRow(X, Sim, n0 + w.e.length, h)); rows++) for (const c of Ex.WK) w[c].push(r[c]);
    if (w.e.length !== had || rebuilt) write('w' + h, w);
  }
  write('ext', x);
  console.log(`Backtests: ${added} new day${added === 1 ? '' : 's'}, now up to ${x.end}; ${rows} more holding periods; TQQQ ${X.B.px[X.n - 1].toFixed(2)}, target ${Math.round(X.wT[X.n - 1] * 100)}%.`);
})().catch(e => { console.log('::error::Backtests: ' + (e && e.stack || e)); process.exitCode = 1; });
