/**
 * Strategy v8 daily signal, worked out inside Google (Apps Script) and emailed to you by Gmail.
 * It emails the website's own signal, so the email and the site always agree. If GitHub's cloud job is behind,
 * it does not need it: it works the signal out by itself.
 *
 * Each run it:
 *   1. reads the v8 page's own signal code and stored Nasdaq-100 history from the theme-scan repository,
 *   2. adds the newer days from FRED (official Nasdaq-100 close, 10-year yield),
 *   3. works out the target TQQQ % for the next US trading day,
 *   4. emails the website's signal (data/v8/signal.json) when it is as new as that, else its own.
 * It emails once per new signal (and again only if a later run gets a different answer).
 * It also emails the Theme scanner's morning summary (new signals, stage changes, top themes) once per US trading day.
 * The website's cloud job writes that text after the US close (data/mail/daily.json).
 * About half an hour before each US open it emails the premarket summary: breaking news, new trends, new leaders
 * (data/mail/premarket.json).
 * And it watches the Theme scanner website: if the site's prices are older than the last US trading day,
 * it emails a warning (once per day), because then GitHub's cloud job did not run.
 *
 * Setup (once, about 3 minutes):
 *   1. Open https://script.google.com > New project. Delete the sample code, paste this whole file, press Save.
 *   2. In the function menu at the top pick "setup" and press Run. Allow the permissions it asks for
 *      (connect to external websites, send email as you, run on a timer). You get the first email at once.
 *   Newer version of this file: paste it over the old one, save, pick "timers" and press Run.
 *   3. Done. It runs every day at about 7 AM and 9 PM Hong Kong time, and at about 8:55 AM New York time.
 *   Run "sendNow" any time to get the latest signal and scanner summary by email again.
 *
 * Missed a 撈底 (ladder) order? Reply to any v8 email with only "miss 3" (tranche 3): the emails then count your own
 * account instead of the full strategy, until that tranche is over or you are back at the full target. "miss 0" clears
 * it. This stays in this Google project (script property MISSED); the public website never shows it.
 *
 * Your own trades: reply to any of these emails with "buy NVDA 182.5 100" (price, then shares) and you get an email when
 * the stock closes below its stop. "sell", "stop", "trades" and "undo" work too: see "your own trades" below. They stay in
 * this Google project; the public website never shows them.
 *
 * Optional, better 撈底 (ladder) fills in a crash when it has to work alone: Project Settings (gear) > Script Properties > add
 * ALPACA_KEY_ID and ALPACA_SECRET_KEY. Then the open and intraday low come from QQQ on Alpaca, like the backtest.
 * Without them the script only sees closes, so on a day when a ladder order fills only intraday it
 * cannot see that fill (it says so in the email when the ladder is active).
 */
const REPO = 'https://raw.githubusercontent.com/ferrarihkluver/theme-scan/main/';
const PAGE = 'https://ferrarihkluver.github.io/theme-scan/#v8';

function setup() { timers(); sendNow(); }
/* run this one after pasting a newer version of this file: it sets the timers again and sends nothing */
function timers() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('runDaily').timeBased().atHour(7).nearMinute(0).everyDays(1).inTimezone('Asia/Hong_Kong').create();
  ScriptApp.newTrigger('runDaily').timeBased().atHour(21).nearMinute(0).everyDays(1).inTimezone('Asia/Hong_Kong').create();
  /* before the US open, by New York time so summer time needs no change; the second one only if the first found nothing */
  ScriptApp.newTrigger('runPreopen').timeBased().atHour(8).nearMinute(55).everyDays(1).inTimezone('America/New_York').create();
  ScriptApp.newTrigger('runPreopen').timeBased().atHour(9).nearMinute(15).everyDays(1).inTimezone('America/New_York').create();
  ScriptApp.newTrigger('runTrades').timeBased().everyMinutes(15).create();   /* your buy / sell / stop replies */
}
function sendNow() { v8Run_(true); }
/* the email before the open: only today's, once, and not after the open */
function runPreopen() {
  const me = Session.getActiveUser().getEmail(), props = PropertiesService.getUserProperties();
  const now = Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd HH:mm').split(' ');
  if (now[1] >= '09:30' || props.getProperty('preDay') === now[0]) return;
  try {
    const m = JSON.parse(get_(REPO + 'data/mail/premarket.json?t=' + Date.now()));
    if (!m || m.day !== now[0] || !m.subject || !m.text) return;
    GmailApp.sendEmail(me, m.subject, m.text, m.html ? {htmlBody: m.html} : {});
    props.setProperty('preDay', m.day);
  } catch (e) {}
}
function runDaily() { v8Run_(false); }

function v8Run_(force) {
  const me = Session.getActiveUser().getEmail(), props = PropertiesService.getUserProperties();
  try { locked_(() => { tradeReplies_(me, props); tradeStops_(me); }); } catch (e) {}   /* your own trades must never stop the rest */
  scanMail_(me, props, force);
  if (replies_(props)) force = true;   /* answer a "miss" reply with the new numbers */
  const site = siteSignal_();
  let r;
  try { r = v8Compute_(); }
  catch (e) {
    r = null;
    /* the site's signal stands in, unless a newer US trading day is already over */
    if (!site || site.next < Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd')) {
      const day = Utilities.formatDate(new Date(), 'Asia/Hong_Kong', 'yyyy-MM-dd');
      if (force || props.getProperty('errDay') !== day) { props.setProperty('errDay', day); GmailApp.sendEmail(me, 'v8 信號：今日計唔到', String(e && e.stack || e) + '\n\n' + PAGE); }
      return;
    }
  }
  siteCheck_(r && (!site || r.asof > site.asof) ? r.asof : site.asof, me, props);
  /* the site's signal also has the calendar and QQQ's intraday prices, so it wins unless it is older */
  if (site && (!r || site.asof >= r.asof)) r = site;
  else r.text += '\n註：網站的信號未更新，這封是 Google 自己計的。';
  if (!force && r.asof < String(props.getProperty('lastAsof') || '')) return;
  r = mine_(r, r === site);
  const key = r.asof + '|' + Math.round(r.target * 1000) + '|' + r.alloc;
  if (!force && props.getProperty('lastKey') === key) return;
  const fix = !force && props.getProperty('lastAsof') === r.asof;
  const lines = r.text.split('\n');
  GmailApp.sendEmail(me, (fix ? '🔁 更正 ' : '') + lines[1] + '｜' + lines[0], (fix ? '🔁 更正（重新計的結果不同）\n' : '') + r.text);
  props.setProperty('lastKey', key); props.setProperty('lastAsof', r.asof);
}

/* the signal the website shows, or null when it can't be read or is incomplete */
function siteSignal_() {
  try {
    const s = JSON.parse(get_(REPO + 'data/v8/signal.json?t=' + Date.now()));
    const day = /^\d{4}-\d\d-\d\d$/;
    if (!s || !day.test(s.asof || '') || !day.test(s.next || '') || typeof s.target !== 'number' || !isFinite(s.target) || !s.alloc) return null;
    if (typeof s.text !== 'string' || s.text.split('\n').length < 3) return null;
    return {asof: s.asof, next: s.next, target: s.target, alloc: s.alloc, text: s.text,
      core: s.core, corePrev: s.corePrev, allocChange: !!s.allocChange, ladder: s.ladder};
  } catch (e) { return null; }
}

/* ---------- your own account: ladder tranches you missed ---------- */
const missed_ = () => [...new Set((PropertiesService.getScriptProperties().getProperty('MISSED') || '').match(/[1-7]/g) || [])].map(Number).sort();
function setMissed_(a) { const sp = PropertiesService.getScriptProperties(); if (a.length) sp.setProperty('MISSED', a.join(',')); else sp.deleteProperty('MISSED'); sp.deleteProperty('MISSED_END'); }

/* "miss 3" or "miss 0" as the first line of your own reply to a v8 email; true when something changed */
function replies_(props) {
  try {
    const since = Number(props.getProperty('replyAt') || 0), got = [];
    GmailApp.search('from:me subject:v8 newer_than:4d', 0, 20).forEach(th => th.getMessages().forEach(m => {
      const at = m.getDate().getTime();
      if (at <= since || m.getSubject().indexOf('v8 信號') < 0) return;
      const x = /^\s*miss(?:ed)?\s*([0-7](?:[\s,]+[0-7])*)\s*(?:\r?\n|$)/i.exec(m.getPlainBody());
      if (x) got.push([at, x[1].match(/[0-7]/g).map(Number)]);
    }));
    if (!got.length) return false;
    got.sort((a, b) => a[0] - b[0]);
    let list = missed_();
    got.forEach(g => { list = g[1].indexOf(0) >= 0 ? [] : [...new Set(list.concat(g[1]))].sort(); });
    setMissed_(list); props.setProperty('replyAt', String(got[got.length - 1][0]));
    return true;
  } catch (e) { return false; }
}

/* the signal counted for your account: each tranche is 1/7 of the account, and the target is the larger of the core
   and the tranches held, as in the strategy */
function mine_(r, site) {
  const L = Array.isArray(r.ladder) ? r.ladder : [];
  const tip = L.some(x => x.held || x.armed) ? '\n漏咗撈底單？直接回覆這封電郵，第一行只寫 miss 3（第 3 段）；寫 miss 0 就全部取消。' : '';
  const plain = Object.assign({}, r, {text: r.text + tip}), sp = PropertiesService.getScriptProperties();
  let miss = missed_();
  if (!miss.length || !L.length || typeof r.core !== 'number' || typeof r.corePrev !== 'number') return plain;
  /* you were told to go to the full target since then, so the missed tranche no longer matters */
  const end = sp.getProperty('MISSED_END');
  if (end && r.asof >= end) { setMissed_([]); return plain; }
  if (site) { const live = miss.filter(k => L.some(x => x.k === k && (x.held || x.was || x.armed))); if (live.length < miss.length) { setMissed_(live); miss = live; if (!miss.length) return plain; } }
  const part = f => Math.min(1, L.filter(x => x[f] && miss.indexOf(x.k) < 0).length / 7);
  const tgt = Math.max(r.core, part('held')), prev = Math.max(r.corePrev, part('was')), pc = x => Math.round(x * 100) + '%';
  if (tgt >= r.target - 0.005 && r.core > part('held')) sp.setProperty('MISSED_END', r.next); else sp.deleteProperty('MISSED_END');
  const held = miss.filter(k => L.some(x => x.k === k && (x.held || x.was)));
  if (site) { const on = miss.filter(k => !L.some(x => x.k === k && x.was && !x.held)); if (on.length < miss.length) setMissed_(on); }   /* sold today: over after this email */
  const T = r.text.split('\n');
  if (!held.length || !/^目標 TQQQ：/.test(T[2] || '')) return plain;
  const change = Math.abs(tgt - prev) > 0.005, wd = '日一二三四五六'[new Date(r.next + 'T00:00:00Z').getUTCDay()];
  T[1] = change || r.allocChange ? '⚠️ 需要調整：在 ' + r.next + '（' + wd + '）美股收市前做' : '✅ 不用調整';
  const model = T[2].replace('目標 TQQQ：', '');
  T[2] = '你的目標 TQQQ：' + pc(tgt) + (change ? '（你現時 ' + pc(prev) + '）' : '');
  T.splice(3, 0, '（按你的帳戶計：你未買到第 ' + held.join('、') + ' 段撈底。策略本身：' + model + '）');
  const text = T.join('\n').replace(/第 (\d) 段持有/g, (m, k) => held.indexOf(+k) >= 0 ? '第 ' + k + ' 段（你未買到）' : m).replace('按目標 ' + pc(r.target) + ' 分配', '按目標 ' + pc(tgt) + ' 分配');
  return Object.assign({}, r, {target: tgt, text: text + tip});
}

/* ---------- your own trades ---------- */
/* Write the command on the first line of a reply to any of these emails, or of a new email to yourself with the subject
   "trade" (one command per line):
     buy NVDA 182.5 100            bought 100 shares at 182.50. Its stops: the lowest price of the last 3 days and the 50 EMA
     buy NVDA 182.5 100 stop 171   the same with your own stop
     sell NVDA 190 50              sold 50 shares at 190 ("sell NVDA 190" = all of them)
     stop NVDA 175                 a new stop ("stop NVDA ema" = only the 50 EMA)
     trades                        shows your trades
     undo                          takes back the last change
   You get an answer within about 15 minutes. After each US close you get an email when a stock closes below its stop, and
   the morning email lists your trades. They stay in this Google project (script property TRADES): the public website and
   its repository never see them. Closing prices come from the website (data/live/px.json, about 2,000 stocks). */
const VERB = {buy: 'buy', bought: 'buy', '買': 'buy', '買入': 'buy', sell: 'sell', sold: 'sell', '賣': 'sell', '賣出': 'sell', '沽': 'sell', '沽出': 'sell',
  stop: 'stop', '止蝕': 'stop', trades: 'list', trade: 'list', '持倉': 'list', undo: 'undo'};
const HOW = 'Write one command per line at the top of your reply:\nbuy NVDA 182.5 100 (price, then shares)\nbuy NVDA 182.5 100 stop 171\nsell NVDA 190 50 (price, then shares; without shares it is all of them)\nstop NVDA 175\ntrades\nundo';
const sp_ = () => PropertiesService.getScriptProperties();
function trades_() { try { const t = JSON.parse(sp_().getProperty('TRADES')); if (t && Array.isArray(t.open)) return t; } catch (e) {} return {v: 1, open: [], pl: 0, sold: 0}; }
function px_() { try { const p = JSON.parse(get_(REPO + 'data/live/px.json?t=' + Date.now())); return p && p.s && /^\d{4}-\d\d-\d\d$/.test(p.day || '') ? p : null; } catch (e) { return null; } }
function locked_(fn) { const l = LockService.getScriptLock(); if (!l.tryLock(30000)) return null; try { return fn(); } finally { l.releaseLock(); } }
const usd_ = x => '$' + x.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const plus_ = x => (x < 0 ? '-$' : '+$') + Math.round(Math.abs(x)).toLocaleString('en-US');
const pct_ = x => (x < 0 ? '-' : '+') + Math.abs(x * 100).toFixed(1) + '%';
const qty_ = n => (Math.round(n * 1e4) / 1e4).toLocaleString('en-US', {maximumFractionDigits: 4}) + (n === 1 ? ' share' : ' shares');
const date_ = d => Utilities.formatDate(new Date(d + 'T12:00:00Z'), 'UTC', 'EEE, MMM d');

/* one line: {do, s, price, n, stop, ema}, {bad: line} when it starts like a command but can't be read, or null */
function command_(line) {
  const w = line.trim().replace(/[＄$，、]/g, ' ').replace(/(\d),(?=\d{3}(\D|$))/g, '$1').replace(/@/g, ' at ').split(/\s+/).filter(String);
  const act = VERB[(w[0] || '').toLowerCase()];
  if (!act) return null;
  if (act === 'list' || act === 'undo') return w.length === 1 ? {do: act} : {bad: line.trim()};
  const c = {do: act, s: (w[1] || '').toUpperCase().replace(/[./]/g, '-')}, num = [];
  if (!/^[A-Z][A-Z0-9]{0,5}(-[A-Z]{1,2})?$/.test(c.s)) return {bad: line.trim()};
  let stop = act === 'stop';
  for (let i = 2; i < w.length; i++) {
    const x = w[i].toLowerCase(), v = /^\d*\.?\d+$/.test(x) ? Number(x) : NaN;
    if (act !== 'stop' && VERB[x] === 'stop') stop = true;
    else if (stop && /^(50)?-?ema$/.test(x)) c.ema = true;
    else if (stop && v === 50 && /^ema$/i.test(w[i + 1] || '')) { c.ema = true; i++; }
    else if (v > 0 && stop && c.stop == null) c.stop = v;
    else if (v > 0 && !stop && /^(shares?|sh|股)$/i.test(w[i + 1] || '')) { c.n = v; i++; }
    else if (v > 0 && !stop) num.push(v);
    else if (!/^(at|to|shares?|價|股)$/.test(x)) return {bad: line.trim()};
  }
  num.forEach(v => { if (c.price == null) c.price = v; else if (c.n == null) c.n = v; else c.bad = line.trim(); });
  if (c.bad || (act === 'buy' && !(c.price && c.n)) || (act === 'stop' && !(c.stop || c.ema))) return {bad: line.trim()};
  return c;
}

/* the commands at the top of an email: reading stops at the first line that is not one */
function commands_(body) {
  const out = [];
  for (const l of String(body || '').split(/\r?\n/)) {
    if (!l.trim()) continue;
    const c = command_(l);
    if (!c) break;
    out.push(c);
  }
  return out;
}

/* carry out one command on T (changed in place); returns what to tell you */
function apply_(T, c, P) {
  if (c.bad) return 'Not understood, nothing changed: "' + c.bad.slice(0, 80) + '"';
  const t = T.open.find(x => x.s === c.s), q = P && P.s[c.s];
  if (c.do === 'list') return '';
  /* a price more than 40% away from the last close is most likely a share count in the wrong place */
  const far = v => q && Math.abs(v / q[0] - 1) > 0.4;
  if (c.do === 'buy') {
    if (!P) return 'The closing prices could not be read, so ' + c.s + ' was not added. Please send it again later.';
    if (!q) return c.s + ' was not added: it is not among the ' + Object.keys(P.s).length.toLocaleString('en-US') + ' stocks and ETFs with closing prices.';
    if (far(c.price)) return c.s + ' was not added: ' + usd_(c.price) + ' is far from its last close of ' + usd_(q[0]) + '. Write the price first, then the shares.';
    if (c.stop && c.stop >= c.price) return c.s + ' was not added: the stop ' + usd_(c.stop) + ' is not below your price.';
    if (T.open.length >= 40 && !t) return c.s + ' was not added: 40 trades is the most this can follow.';
    let x = t;
    if (x) { x.p = (x.p * x.n + c.price * c.n) / (x.n + c.n); x.n += c.n; }
    else { x = {s: c.s, p: c.price, n: c.n, d: P.day, c: q[0], cd: P.day}; T.open.push(x); }
    if (c.stop || !t) stops_(x, c, q, c.price);
    return 'Bought ' + qty_(c.n) + ' of ' + c.s + ' at ' + usd_(c.price) + '. ' + (t ? 'You now hold ' + qty_(x.n) + ' at ' + usd_(x.p) + ' on average. ' : '') + stopText_(x, q);
  }
  if (!t) return 'You have no open trade in ' + c.s + ', nothing changed.';
  if (c.do === 'stop') {
    if (c.stop && far(c.stop)) return 'The stop of ' + c.s + ' stays: ' + usd_(c.stop) + ' is far from its last close of ' + usd_(q[0]) + '.';
    stops_(t, c, q, Infinity);
    return c.s + ': ' + stopText_(t, q) + (t.st && q && q[0] < t.st ? ' It already closed below that, at ' + usd_(q[0]) + '.' : '');
  }
  const price = c.price || (q ? q[0] : t.c), n = c.n || t.n;
  if (c.price && far(c.price)) return c.s + ' was not sold here: ' + usd_(c.price) + ' is far from its last close of ' + usd_(q[0]) + '. Write the price first, then the shares.';
  if (n > t.n + 1e-6) return c.s + ' was not sold here: you hold ' + qty_(t.n) + ', not ' + qty_(n) + '.';
  const gain = (price - t.p) * n;
  T.pl = (T.pl || 0) + gain; T.sold = (T.sold || 0) + 1;
  t.n = Math.round((t.n - n) * 1e6) / 1e6;
  if (t.n <= 0) T.open = T.open.filter(x => x !== t);
  return 'Sold ' + qty_(n) + ' of ' + c.s + ' at ' + usd_(price) + (c.price ? '' : ' (the last close, because you gave no price)') + ': ' + pct_(price / t.p - 1) + ', ' + plus_(gain) + '.' + (t.n > 0 ? ' You still hold ' + qty_(t.n) + '.' : '');
}
/* st = the fixed stop, e = 1 also watch the 50 EMA; b = 1 while the stock is below the 50 EMA already */
function stops_(t, c, q, price) {
  delete t.st; delete t.e; t.a = 0; t.b = 0;
  if (c.stop) { t.st = c.stop; if (!c.ema) return; }
  else if (!c.ema && q[2] < price && q[2] <= q[0]) t.st = q[2];
  t.e = 1; t.b = q && q[3] && q[0] < q[3] ? 1 : 0;
}
function stopText_(t, q) {
  const e = t.e ? 'a close below the 50 EMA' + (q && q[3] ? ' (now ' + usd_(q[3]) + (t.b ? ', the price is already below it, so it counts once it has been above' : '') + ')' : '') : '';
  return 'You get an email after ' + [t.st ? 'a close below ' + usd_(t.st) : '', e].filter(String).join(', or ') + '.';
}

/* your trades as lines of text, with the last close */
function tradeLines_(T, P) {
  const E = {};
  try { const e = JSON.parse(get_(REPO + 'data/live/earn.json')), today = Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd');
    Object.keys(e.days).sort().forEach(d => { if (d >= today && d <= addDays_(today, 14)) String(e.days[d]).split(',').forEach(x => { const i = x.lastIndexOf('.'), s = x.slice(0, i); if (!E[s]) E[s] = d; }); }); } catch (e) {}
  let val = 0, open = 0;
  const L = T.open.map(t => {
    const q = P && P.s[t.s], c = q ? q[0] : t.c, g = (c - t.p) * t.n;
    val += c * t.n; open += g;
    const st = !t.st ? '' : c < t.st ? ' BELOW YOUR STOP of ' + usd_(t.st) + '.' : ' Stop ' + usd_(t.st) + ', ' + ((1 - t.st / c) * 100).toFixed(1) + '% below.';
    const e = !t.e || !q || !q[3] ? '' : c < q[3] ? ' Below the 50 EMA of ' + usd_(q[3]) + '.' : ' 50 EMA ' + usd_(q[3]) + ', ' + ((1 - q[3] / c) * 100).toFixed(1) + '% below.';
    return t.s + ': ' + qty_(t.n) + ' at ' + usd_(t.p) + ', ' + (q ? 'closed at ' : 'last known price ') + usd_(c) + ' (' + pct_(c / t.p - 1) + ', ' + plus_(g) + ').' + st + e + (E[t.s] ? ' Reports earnings around ' + date_(E[t.s]) + '.' : '');
  });
  if (T.open.length) L.push('Open trades: worth ' + usd_(val).replace(/\.\d\d$/, '') + ', ' + plus_(open) + '.' + (T.sold ? ' Sold so far: ' + plus_(T.pl) + '.' : ''));
  else L.push('No open trades.' + (T.sold ? ' Sold so far: ' + plus_(T.pl) + '.' : ''));
  return L;
}
function tradeMail_(me, subject, top, T, P) {
  GmailApp.sendEmail(me, subject, top + '\n\nYOUR TRADES' + (P ? ' (close of ' + date_(P.day) + ')' : '') + '\n' + tradeLines_(T, P).map(l => '- ' + l).join('\n') + '\n\n' + HOW + '\n\nNot financial advice.');
}

/* new commands in your emails, answered in one email */
function tradeReplies_(me, props) {
  const since = Number(props.getProperty('tradeAt') || 0), got = [];
  GmailApp.search('from:me newer_than:3d {subject:v8 subject:scanner subject:open subject:trade subject:trades}', 0, 30).forEach(th => th.getMessages().forEach(m => {
    const at = m.getDate().getTime();
    if (at <= since) return;
    const c = commands_(m.getPlainBody());
    if (c.length) got.push([at, c]);
  }));
  if (!got.length) return;
  got.sort((a, b) => a[0] - b[0]);
  props.setProperty('tradeAt', String(got[got.length - 1][0]));
  const P = px_(), said = [];
  let T = trades_();
  got.forEach(g => g[1].forEach(c => {
    const before = JSON.stringify(T);
    if (c.do === 'undo') { const u = sp_().getProperty('TRADES_UNDO'); if (u) { T = JSON.parse(u); sp_().deleteProperty('TRADES_UNDO'); said.push('The last change is taken back.'); } else said.push('There is nothing to take back.'); return; }
    const x = apply_(T, c, P);
    if (x) said.push(x);
    if (JSON.stringify(T) !== before) sp_().setProperty('TRADES_UNDO', before);
  }));
  sp_().setProperty('TRADES', JSON.stringify(T));
  tradeMail_(me, 'Your trades: ' + (said.length ? said[said.length - 1].split('. ')[0].replace(/\.$/, '').slice(0, 90) : T.open.length + ' open'), said.length ? 'Done:\n' + said.map(x => '- ' + x).join('\n') : 'Here they are.', T, P);
}

/* once per US close: compare each trade with its stops, and write when one is broken for the first time */
function tradeStops_(me) {
  const T = trades_();
  if (!T.open.length) return;
  const P = px_();
  if (!P || P.day <= (T.day || '')) return;
  const hit = [];
  T.open.forEach(t => {
    const q = P.s[t.s];
    if (!q || (t.cd && P.day <= t.cd)) return;
    /* a stock split: the site's prices are adjusted for it, so the close it had before tells by how much */
    if (t.cd === P.prev && t.c > 0 && q[1] > 0 && Math.abs(q[1] / t.c - 1) > 0.15) { const r = q[1] / t.c; t.p *= r; t.n = Math.round(t.n / r * 1e4) / 1e4; if (t.st) t.st = Math.round(t.st * r * 100) / 100; }
    const below = t.st && q[0] < t.st, under = t.e && q[3] && q[0] < q[3], why = [];
    if (below && !t.a) why.push('your stop of ' + usd_(t.st));
    if (under && !t.b) why.push('its 50 EMA of ' + usd_(q[3]));
    t.a = below ? 1 : 0; t.b = under ? 1 : 0; t.c = q[0]; t.cd = P.day;
    if (why.length) hit.push([t.s, t.s + ' closed at ' + usd_(q[0]) + ' on ' + date_(P.day) + ', below ' + why.join(' and ') + '. You bought ' + qty_(t.n) + ' at ' + usd_(t.p) + ': ' + pct_(q[0] / t.p - 1) + ', ' + plus_((q[0] - t.p) * t.n) + ' at that close.']);
  });
  T.day = P.day;
  sp_().setProperty('TRADES', JSON.stringify(T));
  if (hit.length) tradeMail_(me, '⚠️ ' + (hit.length === 1 ? hit[0][0] + ' closed below its stop' : hit.length + ' of your stocks closed below their stops: ' + hit.map(h => h[0]).join(', ')),
    hit.map(h => h[1]).join('\n\n') + '\n\nSold it? Reply "sell ' + hit[0][0] + '" and your price. Keeping it? Reply "stop ' + hit[0][0] + '" and a new price.', T, P);
}
/* every 15 minutes, for your commands */
function runTrades() { locked_(() => tradeReplies_(Session.getActiveUser().getEmail(), PropertiesService.getUserProperties())); }
/* the part of the morning email about your trades */
function ownPart_(m) {
  const T = trades_(), P = T.open.length ? px_() : null;
  const L = T.open.length ? tradeLines_(T, P) : [], tip = T.open.length ? 'Reply "sell NVDA 190", "stop NVDA 175" or "trades" (your stock and price).' : 'Want an email when a stock you hold closes below its stop? Reply "buy NVDA 182.5 100" (price, then shares).';
  const e = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  m.text += '\n\nYOUR TRADES\n' + L.map(l => '- ' + l + '\n').join('') + tip;
  if (m.html) m.html += '<div style="font-family:-apple-system,\'Segoe UI\',Roboto,Arial,sans-serif;font-size:14px;line-height:1.45;max-width:560px"><h3 style="font-size:15px;margin:20px 0 4px">Your trades</h3>' +
    L.map(l => '<div style="padding:7px 0;border-top:1px solid #ddd">' + e(l).replace(/^([A-Z0-9-]+):/, '<b>$1</b>:').replace(/BELOW YOUR STOP/, '<b style="color:#c62828">Below your stop</b>') + '</div>').join('') + '<p style="font-size:12px;color:#777;margin:8px 0 0">' + e(tip) + '</p></div>';
  return m;
}

/* the scanner's morning email: the cloud job writes it after each US close, this sends it once */
function scanMail_(me, props, force) {
  try {
    const m = JSON.parse(get_(REPO + 'data/mail/daily.json?t=' + Date.now()));
    if (!m || !/^\d{4}-\d\d-\d\d$/.test(m.day || '') || !m.subject || !m.text) return;
    if (!force && String(props.getProperty('scanDay') || '') >= m.day) return;
    try { ownPart_(m); } catch (e) {}
    GmailApp.sendEmail(me, m.subject, m.text, m.html ? {htmlBody: m.html} : {});
    props.setProperty('scanDay', m.day);
  } catch (e) {}
}

/* the website's own prices should reach the last US trading day; if not, the GitHub job did not run */
function siteCheck_(asof, me, props) {
  try {
    const snap = JSON.parse(get_(REPO + 'data/live/snap.json?t=' + Date.now()));
    const site = String(snap && snap.asof || '');
    if (!/^\d{4}-\d\d-\d\d$/.test(site) || site >= asof || props.getProperty('siteWarn') === asof) return;
    props.setProperty('siteWarn', asof);
    GmailApp.sendEmail(me, '⚠️ 網站停咗更新 Theme scanner website is behind',
      'The website still shows prices from ' + site + ', but the US market traded on ' + asof + '.\n' +
      'GitHub did not run the cloud jobs. To restart them, open https://github.com/ferrarihkluver/theme-scan/actions/workflows/keeper.yml , ' +
      'press "Run workflow" and keep mode "loop": the Keeper starts the other jobs on time again.\n' +
      'For prices right away, also run "Refresh prices" there (mode "loop" during US market hours, "once" at other times).\n' +
      'If a run there failed, open it: the red lines say why (most often an expired Alpaca key).\n\n' +
      'https://ferrarihkluver.github.io/theme-scan/');
  } catch (e) {}
}

/* ---------- data ---------- */
function get_(url, headers) {
  for (let n = 0; ; n++) {
    const res = UrlFetchApp.fetch(url, {muteHttpExceptions: true, headers: headers || {}});
    if (res.getResponseCode() === 200) return res.getContentText();
    if (n >= 2) throw new Error('HTTP ' + res.getResponseCode() + ' from ' + url.split('/')[2]);
    Utilities.sleep(3000 * (n + 1));
  }
}
function csv_(t) { const o = []; t.trim().split(/\r?\n/).slice(1).forEach(l => { const p = l.split(','), x = parseFloat(p[1]); if (/^\d{4}-\d\d-\d\d$/.test(p[0]) && isFinite(x)) o.push([p[0], x]); }); return o; }
function day_(ms) { return new Date(ms).toISOString().slice(0, 10); }
function addDays_(d, k) { return day_(Date.parse(d + 'T00:00:00Z') + k * 864e5); }

/* full-day New York Stock Exchange holidays, by rule */
function holiday_(d) {
  const y = +d.slice(0, 4), wd = x => new Date(x + 'T00:00:00Z').getUTCDay();
  const nth = (m, w, n) => { let x = y + '-' + m + '-01'; while (wd(x) !== w) x = addDays_(x, 1); return addDays_(x, 7 * (n - 1)); };
  const near = x => wd(x) === 6 ? addDays_(x, -1) : wd(x) === 0 ? addDays_(x, 1) : x;
  const ny = y + '-01-01', memorial = nth('05', 1, 5);
  /* Easter Sunday (Gregorian calendar); the market closes on Good Friday, two days before */
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7, k = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  const easter = y + '-0' + Math.floor(k / 31) + '-' + ('0' + (k % 31 + 1)).slice(-2);
  return [wd(ny) === 0 ? addDays_(ny, 1) : ny, nth('01', 1, 3), nth('02', 1, 3), addDays_(easter, -2),
    memorial.slice(5, 7) === '05' ? memorial : addDays_(memorial, -7), near(y + '-06-19'), near(y + '-07-04'),
    nth('09', 1, 1), nth('11', 4, 4), near(y + '-12-25')].indexOf(d) >= 0;
}
function nextSession_(d) { do d = addDays_(d, 1); while ([0, 6].indexOf(new Date(d + 'T00:00:00Z').getUTCDay()) >= 0 || holiday_(d)); return d; }

function loadSigCore_() {
  const h = get_(REPO + 'v8/index.html');
  const parts = h.split('<script>').map(s => s.split('</script>')[0]);
  const src = parts.find(s => s.indexOf('v8 daily signal state') >= 0);
  if (!src) throw new Error('v8 signal code not found');
  const module = {exports: {}};
  new Function('module', 'window', src)(module, undefined);
  return module.exports;
}

function v8Compute_() {
  const SC = loadSigCore_();
  const s = JSON.parse(get_(REPO + 'v8/data2/sig.json'));
  const S = {D: [s.d0], C: s.C.slice(), O: s.O.map(x => 1 + x / 1e7), L: s.L.map(x => 1 + x / 1e7), gs: s.gs.slice()};
  let t = Date.parse(s.d0 + 'T00:00:00Z'); s.days.forEach(g => { t += g * 864e5; S.D.push(day_(t)); });
  const end0 = S.D[S.D.length - 1], from = addDays_(end0, -40), notes = [];

  const nd = csv_(get_('https://fred.stlouisfed.org/graph/fredgraph.csv?id=NASDAQ100&cosd=' + from));
  const have = {}; S.gs.forEach(g => have[g[0]] = 1);
  try { csv_(get_('https://fred.stlouisfed.org/graph/fredgraph.csv?id=GS10&cosd=1990-01-01')).forEach(g => { const m = g[0].slice(0, 7); if (!have[m]) S.gs.push([m, g[1]]); }); }
  catch (e) { notes.push('FRED 債息取不到：' + e.message); }
  S.gs.sort((a, b) => a[0] < b[0] ? -1 : 1);

  /* optional QQQ / TQQQ bars from Alpaca */
  const sp = PropertiesService.getScriptProperties(), KEY = sp.getProperty('ALPACA_KEY_ID'), SEC = sp.getProperty('ALPACA_SECRET_KEY');
  const Q = {}, T = {};
  if (KEY && SEC) {
    try { const j = JSON.parse(get_('https://data.alpaca.markets/v2/stocks/bars?symbols=QQQ,TQQQ&timeframe=1Day&start=' + from + '&limit=10000&adjustment=split&feed=sip', {'APCA-API-KEY-ID': KEY, 'APCA-API-SECRET-KEY': SEC}));
      (j.bars.QQQ || []).forEach(b => Q[b.t.slice(0, 10)] = b); (j.bars.TQQQ || []).forEach(b => T[b.t.slice(0, 10)] = b); }
    catch (e) { notes.push('Alpaca 取不到：' + e.message); }
  }
  const useBars = Object.keys(Q).length > 0;
  const ratio = i => { const r = []; for (let k = i - 1; k >= 0 && r.length < 5; k--) { const q = Q[S.D[k]]; if (q) r.push(S.C[k] / q.c); } return r.length ? r.reduce((a, b) => a + b) / r.length : NaN; };
  nd.filter(x => x[0] > end0).forEach(x => {
    const d = x[0], i = S.D.length, prev = S.C[i - 1], q = Q[d], k = ratio(i);
    S.D.push(d); S.C.push(x[1]);
    S.O.push(q && isFinite(k) ? q.o * k / prev : 1); S.L.push(q && isFinite(k) ? q.l * k / prev : Math.min(1, x[1] / prev));
  });
  const last = S.D.length - 1, asof = S.D[last];
  const next = nextSession_(asof);
  S.D.push(next); S.C.push(S.C[last]); S.O.push(1); S.L.push(1);

  const G = SC.build(S), i = S.D.length - 1, j = i - 1, tgt = G.tgt[i], prevT = G.tgt[j];
  const alloc = k => G.cashA[k] ? '美元現金（急跌現金模式）' : G.bondA[k] ? 'IEF' : 'SGOV／現金';
  const change = Math.abs(tgt - prevT) > 0.005, allocChange = alloc(i) !== alloc(j);
  const pc = x => Math.round(x * 100) + '%', p1 = x => (x * 100).toFixed(1) + '%', n0 = x => Math.round(x).toLocaleString('en-US');
  const WD = '日一二三四五六', wd = d => WD[new Date(d + 'T00:00:00Z').getUTCDay()];
  const reasons = SC.reasons(G, i), fast = G.fastFrom(j) >= 0, q = Q[asof], tq = T[asof], LADi = G.LAD.get(i);
  const M = [];
  M.push('v8 信號｜' + asof + '（' + wd(asof) + '）收市');
  M.push(change || allocChange ? '⚠️ 需要調整：在 ' + next + '（' + wd(next) + '）美股收市前做' : '✅ 不用調整');
  M.push('目標 TQQQ：' + pc(tgt) + (change ? '（之前 ' + pc(prevT) + '）' : ''));
  M.push('其餘的錢：' + alloc(i) + (allocChange ? '（之前 ' + alloc(j) + '）' : ''));
  if (reasons.length) { M.push(''); M.push('原因：'); reasons.forEach(r => M.push((r[1] > 0 ? '▲ ' : r[1] < 0 ? '▼ ' : '• ') + r[0])); }
  M.push('');
  M.push('納指 ' + n0(G.C[j]) + '｜距 52 週高位 ' + p1(G.DD[j]) + '（' + n0(G.HI[j]) + '，' + G.D[G.HIi[j]] + '）');
  const lit = [0, 1, 2].filter(k => (G.tOnA[i] >> k) & 1).length;
  M.push('趨勢燈 ' + lit + '/3（' + [0, 1, 2].map(k => ((G.tOnA[i] >> k) & 1 ? '●' : '○') + G.PAIRS[k]).join(' ') + '）');
  M.push('20 日波幅 ' + p1(G.V20[j]) + '（綠燈 ' + p1(G.vinA[i]) + '、紅燈 ' + p1(G.voutA[i]) + '）→ 倍數 ' + SC.frac(G.gmA[i]));
  M.push('核心 ' + pc(G.core[i]) + '｜撈底 ' + pc(G.lad[i]) + (G.hotA[i] ? '｜過熱' : '') + (G.earlyA[i] ? '｜提早回補中' : ''));
  const rows = [];
  for (let k = 0; k < SC.LV.length; k++) {
    const held = (G.actA[i] >> k) & 1, armed = (G.armA[i] >> k) & 1, P = G.HI[j] * (1 + SC.LV[k]), gap = P / G.C[j] - 1;
    if (held && LADi) rows.push('第 ' + (k + 1) + ' 段持有：止蝕＝收市低過 ' + n0(LADi.stp[k]));
    else if (armed && fast) rows.push('第 ' + (k + 1) + ' 段 ' + Math.round(SC.LV[k] * 100) + '%：納指 ' + n0(P) + '（' + p1(gap) + '）' + (q ? '｜QQQ 觸發 ' + (q.c * (1 + gap)).toFixed(2) : '') + (tq ? '｜TQQQ 限價 ' + (tq.c * (1 + 3 * gap)).toFixed(2) : ''));
  }
  if (fast && rows.length) { M.push(''); M.push('撈底單（急跌窗口內）：'); rows.forEach(x => M.push(x)); if (!useBars) M.push('（未加 Alpaca 鑰匙：只看收市價，盤中才成交的撈底段可能未計入。）'); }
  if (G.cashA[i]) M.push('急跌現金模式：IEF／SGOV 轉做美元現金，準備撈底單。');
  if (next.slice(0, 7) !== asof.slice(0, 7)) M.push('\n' + next + ' 是新一個月：每月入金 $400，按目標 ' + pc(tgt) + ' 分配。');
  notes.forEach(n => M.push('註：' + n));
  M.push('\n' + PAGE);
  M.push('（Google Apps Script 計；歷史回測規則，不是投資建議）');
  return {asof, next, target: tgt, alloc: alloc(i), text: M.join('\n'), core: G.core[i], corePrev: G.core[j], allocChange,
    ladder: SC.LV.map((v, k) => ({k: k + 1, held: !!((G.actA[i] >> k) & 1), was: !!((G.actA[j] >> k) & 1), armed: !!((G.armA[i] >> k) & 1) && fast && !((G.actA[i] >> k) & 1)}))};
}
