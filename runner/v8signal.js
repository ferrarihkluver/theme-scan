/* Strategy v8 daily signal for the Theme scanner website.
   Runs in GitHub Actions after the US close. Takes the Nasdaq-100 history stored with the v8 page (v8/data2/sig.json),
   adds the newer days (official Nasdaq-100 closes from FRED, or from Nasdaq's index history or Yahoo for days FRED
   doesn't have or when FRED doesn't answer; open and intraday low from QQQ on Alpaca, converted with the
   last 5 days' Nasdaq-100 / QQQ ratio, like the backtest), runs the page's own signal code (SigCore, read straight out of
   v8/index.html so the rules can never drift apart), then writes data/v8/signal.json and data/v8/history.json and
   sends the message to Telegram, ntfy and/or Gmail, whichever secrets are set.
   If no source has the latest close yet, that close is estimated from QQQ and the message says so; the later
   confirm run re-checks with the official close and only sends again if the answer changed.
   Plain Node 20, no packages. */
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUTD = path.join(ROOT, 'data', 'v8');
const KEY = process.env.ALPACA_KEY_ID || '', SEC = process.env.ALPACA_SECRET_KEY || '';
const MODE = process.env.V8_MODE || 'close';            // close = first run after the US close; confirm = the later re-check
const FORCE_SEND = process.env.FORCE_SEND === 'true';
const FIX = process.env.V8_FIXTURES || '';               // tests: folder with fred.csv, gs10.csv, bars.json, calendar.json
const NOW = process.env.FAKE_NOW ? Date.parse(process.env.FAKE_NOW) : Date.now();
const SITE = process.env.SITE_URL || 'https://ferrarihkluver.github.io/theme-scan/';

const out = (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const day = ms => new Date(ms).toISOString().slice(0, 10);
const addDays = (d, k) => day(Date.parse(d + 'T00:00:00Z') + k * 864e5);
const nyDay = ms => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/New_York'}).format(new Date(ms));

/* ---------- the page's signal code ---------- */
function loadSigCore() {
  const h = fs.readFileSync(path.join(ROOT, 'v8', 'index.html'), 'utf8');
  const m = [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(x => x[1].includes('v8 daily signal state'));
  if (!m) throw new Error('SigCore not found in v8/index.html');
  const ctx = {module: {exports: {}}, Math, Float64Array, Int32Array, Uint8Array, Int16Array, Map, Set, Date, Number, String, Array, Object};
  vm.runInNewContext(m[1], ctx);
  return ctx.module.exports;
}

/* ---------- data ---------- */
/* every download has a time limit: on 14 Dec 2026 FRED stopped answering and one request without a limit hung until
   GitHub cancelled the whole job, so no signal came out at all (not even the estimate from QQQ) */
async function getText(url, headers) {
  for (let n = 0; ; n++) {
    try { const r = await fetch(url, {headers, signal: AbortSignal.timeout(25e3)}); if (r.ok) return await r.text();
      if (n >= 3 || r.status < 500 && r.status !== 429) throw new Error(`HTTP ${r.status} from ${new URL(url).host}`); }
    catch (e) { if (n >= 3 || e.name === 'TimeoutError' && n >= 1) throw e; }   /* a site that doesn't answer gets 2 tries */
    await sleep(4000 * (n + 1));
  }
}
const fredUrl = (id, from) => `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}${from ? '&cosd=' + from : ''}`;
function parseCsv(t) { const rows = []; for (const line of t.trim().split(/\r?\n/).slice(1)) { const [d, v] = line.split(','); const x = parseFloat(v); if (/^\d{4}-\d\d-\d\d$/.test(d) && isFinite(x)) rows.push([d, x]); } return rows; }
let fredDown = null;   /* once FRED fails in a run, the other FRED download is skipped */
async function fred(id, from) {
  if (FIX) return parseCsv(fs.readFileSync(path.join(FIX, id === 'GS10' ? 'gs10.csv' : 'fred.csv'), 'utf8'));
  if (fredDown) throw new Error('skipped, FRED did not answer before (' + fredDown + ')');
  try { return parseCsv(await getText(fredUrl(id, from))); }
  catch (e) { fredDown = e.message; throw e; }
}
/* backups for the official Nasdaq-100 close, for days FRED doesn't have yet or when FRED doesn't answer (it often
   stalls on GitHub's runners): Nasdaq's own index history, then Yahoo. Both answered from the runner on 14 Dec 2026. */
const UA = {'user-agent': 'Mozilla/5.0 (compatible; theme-scan v8 signal)', accept: 'application/json'};
async function nasdaqNdx(from) {
  const j = JSON.parse(await getText(`https://api.nasdaq.com/api/quote/NDX/historical?assetclass=index&fromdate=${from}&limit=9999&todate=${addDays(nyDay(NOW), 1)}`, UA));
  const rows = (((j || {}).data || {}).tradesTable || {}).rows || [];
  return rows.map(r => { const m = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(r && r.date || ''), c = parseFloat(String(r && r.close || '').replace(/[$,]/g, ''));
    return m && c > 0 ? [`${m[3]}-${m[1]}-${m[2]}`, c] : null; }).filter(Boolean);
}
async function yahooNdx(from) {
  const j = JSON.parse(await getText(`https://query1.finance.yahoo.com/v8/finance/chart/%5ENDX?period1=${Math.floor(Date.parse(from + 'T00:00:00Z') / 1000)}&period2=${Math.floor(NOW / 1000) + 86400}&interval=1d`, UA));
  const r = j && j.chart && j.chart.result && j.chart.result[0], ts = r && r.timestamp || [], cl = r && r.indicators && r.indicators.quote && r.indicators.quote[0].close || [];
  return ts.map((t, k) => [nyDay(t * 1000), cl[k]]).filter(([, c]) => c > 0);
}
const AP = {'APCA-API-KEY-ID': KEY, 'APCA-API-SECRET-KEY': SEC};
async function alpacaBars(syms, from) {
  if (FIX) return readJson(path.join(FIX, 'bars.json'));
  if (!KEY || !SEC) return {};
  const res = {}; let tok = null;
  do { const u = `https://data.alpaca.markets/v2/stocks/bars?symbols=${syms.join(',')}&timeframe=1Day&start=${from}&limit=10000&adjustment=split&feed=sip${tok ? '&page_token=' + encodeURIComponent(tok) : ''}`;
    const j = JSON.parse(await getText(u, AP)); for (const k in j.bars || {}) (res[k] = res[k] || []).push(...j.bars[k]); tok = j.next_page_token; } while (tok);
  const o = {}; for (const k in res) o[k] = res[k].map(b => ({d: b.t.slice(0, 10), o: b.o, h: b.h, l: b.l, c: b.c}));
  return o;
}
async function calendar(from, to) {
  if (FIX) return readJson(path.join(FIX, 'calendar.json'));
  if (!KEY || !SEC) return null;
  try { return JSON.parse(await getText(`https://paper-api.alpaca.markets/v2/calendar?start=${from}&end=${to}`, AP)).map(x => x.date); } catch (e) { console.log('calendar:', e.message); return null; }
}

function unpack(s) {
  const D = [s.d0]; let t = Date.parse(s.d0 + 'T00:00:00Z'); for (const g of s.days) { t += g * 864e5; D.push(day(t)); }
  return {D, C: s.C.slice(), O: s.O.map(x => 1 + x / 1e7), L: s.L.map(x => 1 + x / 1e7), gs: s.gs.slice()};
}

/* ---------- formatting ---------- */
const pc = x => Math.round(x * 100) + '%', p1 = x => (x * 100).toFixed(1) + '%', n0 = x => Math.round(x).toLocaleString('en-US'), n2 = x => x.toFixed(2);
const WD = ['日', '一', '二', '三', '四', '五', '六'];
const wdOf = d => WD[new Date(d + 'T00:00:00Z').getUTCDay()];

(async () => {
  const SC = loadSigCore();
  const S = unpack(readJson(process.env.V8_SIG || path.join(ROOT, 'v8', 'data2', 'sig.json')));
  const end0 = S.D[S.D.length - 1], from = addDays(end0, -40);
  const notes = [];

  /* monthly 10-year yield (asked first: FRED answers a run's first request best, and the closes have backups) */
  try { const g = await fred('GS10', '1990-01-01'); const have = new Set(S.gs.map(x => x[0])); for (const [d, v] of g) { const m = d.slice(0, 7); if (!have.has(m)) S.gs.push([m, v]); } }
  catch (e) { notes.push('FRED 債息取不到：' + e.message); console.log('::warning::FRED GS10: ' + e.message); }
  S.gs.sort((a, b) => a[0] < b[0] ? -1 : 1);

  /* official closes from FRED, checked against the stored history where they overlap */
  let nd = [];
  try { nd = await fred('NASDAQ100', from); } catch (e) { console.log('::warning::FRED NASDAQ100: ' + e.message); }
  const idx = new Map(S.D.map((d, i) => [d, i]));
  let bad = 0; for (const [d, v] of nd) if (idx.has(d) && Math.abs(v / S.C[idx.get(d)] - 1) > 1e-4) bad++;
  if (bad) console.log(`::warning::${bad} FRED closes differ from the stored history (kept the stored ones).`);
  const ndx = new Map(nd), src = new Map(nd.map(([d]) => [d, 'FRED']));
  /* days FRED doesn't have: the same official close from Nasdaq, then Yahoo, each used only if it matches the
     stored history on the days they share */
  if (!FIX) for (const [name, get] of [['Nasdaq', nasdaqNdx], ['Yahoo', yahooNdx]]) {
    try { const rows = await get(from), both = rows.filter(([d]) => idx.has(d));
      const off = both.filter(([d, v]) => Math.abs(v / S.C[idx.get(d)] - 1) > 5e-4).length;
      if (both.length < 5 || off) { console.log(`::warning::${name}: ${off} of ${both.length} shared closes differ from the stored history, not used.`); continue; }
      let k = 0; for (const [d, v] of rows) if (d > end0 && !ndx.has(d)) { ndx.set(d, v); src.set(d, name); k++; }
      if (k) console.log(`${name}: ${k} close${k === 1 ? '' : 's'} that FRED does not have.`); }
    catch (e) { console.log(`::warning::${name} Nasdaq-100: ${e.message}`); }
  }
  if (!nd.length) notes.push(ndx.size ? 'FRED 未能回應，納指官方收市改用 Nasdaq／Yahoo。' : 'FRED 納指取不到，Nasdaq／Yahoo 亦取不到。');

  /* QQQ and TQQQ daily bars */
  let B = {}; try { B = await alpacaBars(['QQQ', 'TQQQ'], from); } catch (e) { notes.push('Alpaca 取不到：' + e.message); console.log('::warning::Alpaca: ' + e.message); }
  const Q = new Map((B.QQQ || []).map(b => [b.d, b])), T = new Map((B.TQQQ || []).map(b => [b.d, b]));

  /* only days that are over in New York (a bar for today exists while the market is open) */
  const todayNY = nyDay(NOW), nyMin = (() => { const f = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23'}).formatToParts(new Date(NOW)); const g = t => +f.find(x => x.type === t).value; return g('hour') * 60 + g('minute'); })();
  const closed = d => d < todayNY || (d === todayNY && nyMin >= 16 * 60 + 20);
  const newDays = [...new Set([...ndx.keys(), ...Q.keys()])].filter(d => d > end0 && closed(d)).sort();

  /* append each new day: the official close (FRED, else Nasdaq or Yahoo), otherwise QQQ close x ratio (marked estimated) */
  const ratio = i => { const r = []; for (let k = i - 1; k >= 0 && r.length < 5; k--) { const q = Q.get(S.D[k]); if (q) r.push(S.C[k] / q.c); } return r.length ? r.reduce((a, b) => a + b) / r.length : NaN; };
  const est = [];
  for (const d of newDays) {
    const i = S.D.length, q = Q.get(d), k = ratio(i), prev = S.C[i - 1];
    let c = ndx.get(d);
    if (c === undefined) { if (!q || !isFinite(k)) continue; c = q.c * k; est.push(d); }
    S.D.push(d); S.C.push(c);
    S.O.push(q && isFinite(k) ? q.o * k / prev : 1); S.L.push(q && isFinite(k) ? q.l * k / prev : 1);
  }
  const last = S.D.length - 1, asof = S.D[last];
  /* the closes since the stored history ended, for the backtests (runner/v8data.js) */
  if (process.env.V8_SERIES) { const k = S.D.indexOf(end0) + 1; fs.writeFileSync(process.env.V8_SERIES, JSON.stringify({from: end0, D: S.D.slice(k), C: S.C.slice(k), O: S.O.slice(k), L: S.L.slice(k), est, gs: S.gs.slice(-36)})); }
  if (est.some(d => d !== asof)) notes.push(`${est.filter(d => d !== asof).join('、')} 的納指收市是用 QQQ 估算的（FRED、Nasdaq、Yahoo 都未有）。`);

  /* the next trading day (Alpaca calendar, else the next weekday) */
  const cal = await calendar(addDays(asof, 1), addDays(asof, 10));
  let next = cal && cal.find(d => d > asof);
  if (!next) { next = addDays(asof, 1); while ([0, 6].includes(new Date(next + 'T00:00:00Z').getUTCDay())) next = addDays(next, 1); }
  S.D.push(next); S.C.push(S.C[last]); S.O.push(1); S.L.push(1);   // placeholder row: its target is computed from close `asof`

  const G = SC.build(S), i = S.D.length - 1, j = i - 1;
  const tgt = G.tgt[i], prevT = G.tgt[j];
  const alloc = k => G.cashA[k] ? '美元現金（急跌現金模式）' : G.bondA[k] ? 'IEF' : 'SGOV／現金';
  const change = Math.abs(tgt - prevT) > 0.005, allocChange = alloc(i) !== alloc(j);
  const reasons = SC.reasons(G, i).map(r => ({t: r[0], s: r[1]}));
  const todayLad = G.LAD.get(j);   // tranches that filled during day `asof`
  const newMonth = next.slice(0, 7) !== asof.slice(0, 7);

  /* ladder orders for the next day */
  const q = Q.get(asof), tq = T.get(asof), ladder = [];
  const fast = G.fastFrom(j) >= 0;
  for (let k = 0; k < SC.LV.length; k++) {
    const held = (G.actA[i] >> k) & 1, armed = (G.armA[i] >> k) & 1, P = G.HI[j] * (1 + SC.LV[k]), gap = P / G.C[j] - 1;
    const L = G.LAD.get(i);
    ladder.push({k: k + 1, lv: SC.LV[k], level: P, gap, held: !!held, was: !!((G.actA[j] >> k) & 1), armed: !!armed && fast && !held,
      qqq: q ? q.c * (1 + gap) : null, tqqq: tq ? tq.c * (1 + 3 * gap) : null,
      stop: held && L ? L.stp[k] : null, entry: held && L ? L.ent[k] : null});
  }
  const lights = [0, 1, 2].map(k => ({on: !!((G.tOnA[i] >> k) & 1), pair: G.PAIRS[k], s50: G.S50[j], sl: G.SL[k][j]}));

  const sig = {
    v: 1, generated: new Date(NOW).toISOString(), mode: MODE, asof, next, estimated: est.includes(asof),
    target: tgt, prev: prevT, core: G.core[i], corePrev: G.core[j], lad: G.lad[i], change, allocChange, alloc: alloc(i), allocPrev: alloc(j),
    ndx: G.C[j], s20: G.S20[j], s200: G.S200[j], v20: G.V20[j], vin: G.vinA[i], vout: G.voutA[i], gm: SC.frac(G.gmA[i]),
    lights, hot: !!G.hotA[i], early: !!G.earlyA[i], cash: !!G.cashA[i], weekCheck: !!G.wkA[i],
    high: G.HI[j], highDate: G.D[G.HIi[j]], dd: G.DD[j], fastWindow: fast, reasons,
    filledToday: todayLad ? todayLad.fills.map(f => ({k: f.k + 1, price: f.f})) : [],
    ladder, qqq: q ? q.c : null, tqqq: tq ? tq.c : null, newMonth, notes,
    bond: (() => { const b = G.bondInfo(next); return {m: b.m, y: b.y ?? null, avg: isFinite(b.avg) ? b.avg : null, up: !!b.up}; })(),
    hist: S.D.slice(Math.max(0, last - 59), last + 1).map((d, k) => [d, Math.round(S.C[Math.max(0, last - 59) + k] * 100) / 100]),
  };

  /* ---------- message ---------- */
  const M = [];
  M.push(`v8 信號｜${asof}（${wdOf(asof)}）收市${sig.estimated ? '（估算）' : ''}`);
  M.push(change || allocChange ? `⚠️ 需要調整：在 ${next}（${wdOf(next)}）美股收市前做` : '✅ 不用調整');
  M.push(`目標 TQQQ：${pc(tgt)}${change ? `（之前 ${pc(prevT)}）` : ''}`);
  M.push(`其餘的錢：${alloc(i)}${allocChange ? `（之前 ${alloc(j)}）` : ''}`);
  if (reasons.length) { M.push(''); M.push('原因：'); for (const r of reasons) M.push(`${r.s > 0 ? '▲' : r.s < 0 ? '▼' : '•'} ${r.t}`); }
  if (sig.filledToday.length) M.push(`今日撈底成交：第 ${sig.filledToday.map(f => f.k).join('、')} 段`);
  M.push('');
  M.push(`納指 ${n0(sig.ndx)}｜距 52 週高位 ${p1(sig.dd)}（${n0(sig.high)}，${sig.highDate}）`);
  M.push(`趨勢燈 ${lights.filter(l => l.on).length}/3（${lights.map(l => (l.on ? '●' : '○') + l.pair).join(' ')}）`);
  M.push(`20 日波幅 ${p1(sig.v20)}（綠燈 ${p1(sig.vin)}、紅燈 ${p1(sig.vout)}）→ 倍數 ${sig.gm}`);
  M.push(`核心 ${pc(sig.core)}｜撈底 ${pc(sig.lad)}${sig.hot ? '｜過熱（每盞燈最多一半）' : ''}${sig.early ? '｜提早回補中' : ''}`);
  const open = ladder.filter(x => x.armed), held = ladder.filter(x => x.held);
  if (fast && (open.length || held.length)) {
    M.push(''); M.push(`撈底單（急跌窗口內）：`);
    for (const x of open.slice(0, 7)) M.push(`第 ${x.k} 段 ${Math.round(x.lv * 100)}%：納指 ${n0(x.level)}（${p1(x.gap)}）${x.qqq ? `｜QQQ 觸發 ${n2(x.qqq)}` : ''}${x.tqqq ? `｜TQQQ 限價 ${n2(x.tqqq)}` : ''}`);
    for (const x of held) M.push(`第 ${x.k} 段持有：止蝕＝收市低過 ${n0(x.stop)}`);
    if (open.length) M.push('（撈底單是盤中自動成交的條件單；成交了目標會再高些，不用等推送。）');
  }
  if (sig.cash) M.push('急跌現金模式：IEF／SGOV 轉做美元現金，準備撈底單。');
  if (newMonth) M.push(`\n${next} 是新一個月：每月入金 $400，按目標 ${pc(tgt)} 分配。`);
  if (sig.estimated) M.push(`\n註：未有 ${asof} 官方收市（FRED、Nasdaq、Yahoo），用 QQQ 估算；稍後會用官方收市再核對，有分別會再通知。`);
  for (const n of notes) M.push('註：' + n);
  M.push(`\n${SITE}#v8`);
  M.push('（歷史回測規則，不是投資建議）');
  sig.text = M.join('\n');

  fs.mkdirSync(OUTD, {recursive: true});
  fs.writeFileSync(path.join(OUTD, 'signal.json'), JSON.stringify(sig));
  const hist = readJson(path.join(OUTD, 'history.json')) || [];
  const row = {asof, next, target: tgt, prev: prevT, alloc: alloc(i), change: change || allocChange, est: sig.estimated, r: reasons.map(r => r.t)};
  const hi = hist.findIndex(h => h.asof === asof); if (hi >= 0) hist[hi] = row; else hist.push(row);
  hist.sort((a, b) => a.asof < b.asof ? -1 : 1);
  fs.writeFileSync(path.join(OUTD, 'history.json'), JSON.stringify(hist.slice(-400)));
  console.log(sig.text);

  /* ---------- send ---------- */
  const sentF = path.join(OUTD, 'sent.json'), sent = readJson(sentF) || {};
  const key = `${asof}|${Math.round(tgt * 1000)}|${alloc(i)}`;
  const send = FORCE_SEND || sent.key !== key;
  if (sent.asof === asof && sent.key !== key) sig.text = '🔁 更正（用官方收市重新計）\n' + sig.text;
  if (!send) { console.log(`Already sent the ${asof} signal, nothing new.`); out('sent', 'false'); return; }
  const ok = await notify(sig.text, change || allocChange);
  if (ok) fs.writeFileSync(sentF, JSON.stringify({asof, key, est: sig.estimated, at: new Date(NOW).toISOString(), via: ok}));
  out('sent', ok ? 'true' : 'false');
})().catch(e => { console.log('::error::' + (e && e.stack || e)); process.exitCode = 1; });

async function notify(text, urgent) {
  const via = [];
  const tg = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (tg && chat) {
    try { const r = await fetch(`https://api.telegram.org/bot${tg}/sendMessage`, {method: 'POST', headers: {'content-type': 'application/json'},
        body: JSON.stringify({chat_id: chat, text, disable_web_page_preview: true})});
      if (r.ok) via.push('telegram'); else console.log(`::warning::Telegram answered HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`); }
    catch (e) { console.log('::warning::Telegram: ' + e.message); }
  }
  const topic = process.env.NTFY_TOPIC;
  if (topic) {
    try { const r = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {method: 'POST', body: text,
        headers: {Title: encodeURIComponent(text.split('\n')[1] || 'v8'), Priority: urgent ? 'high' : 'default', Tags: urgent ? 'warning' : 'white_check_mark'}});
      if (r.ok) via.push('ntfy'); else console.log(`::warning::ntfy answered HTTP ${r.status}`); }
    catch (e) { console.log('::warning::ntfy: ' + e.message); }
  }
  const user = process.env.GMAIL_ADDRESS, pass = process.env.GMAIL_APP_PASSWORD;
  if (user && pass) {
    try {
      const to = process.env.MAIL_TO || user, lines = text.split('\n');
      const subj = `=?UTF-8?B?${Buffer.from(lines[1] + '｜' + lines[0]).toString('base64')}?=`;
      const mail = [`From: ${user}`, `To: ${to}`, `Subject: ${subj}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64', '', Buffer.from(text).toString('base64').replace(/.{76}/g, '$&\r\n')].join('\r\n');
      const f = path.join(require('os').tmpdir(), 'v8mail.txt'); fs.writeFileSync(f, mail);
      const r = cp.spawnSync('curl', ['-sS', '--ssl-reqd', '--url', 'smtps://smtp.gmail.com:465', '--user', `${user}:${pass}`,
        '--mail-from', user, '--mail-rcpt', to, '--upload-file', f], {encoding: 'utf8'});
      if (r.status === 0) via.push('gmail'); else console.log('::warning::Gmail: ' + (r.stderr || '').slice(0, 200));
    } catch (e) { console.log('::warning::Gmail: ' + e.message); }
  }
  if (!via.length) console.log('No message sent: add TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID, NTFY_TOPIC, or GMAIL_ADDRESS + GMAIL_APP_PASSWORD as repository secrets.');
  return via.join(',');
}
