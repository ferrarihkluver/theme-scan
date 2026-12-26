/* English / 繁體中文 switch, shared by every page of the Theme scanner (website and app).
   A page loads it once, inside <head>:
     <script src="i18n.js" data-src="en" data-dict="i18n/scanner.json" data-slot="#nav"></script>
   data-src    the language the page is written in: "en" or "zh".
   data-dict   dictionary file(s) for the other language, comma separated, relative to this script's folder.
   data-slot   CSS selector of the element that gets the EN / 中文 buttons. data-slot-mode="float" floats them right
               at the start of that element. With no slot they sit at the top right of the page.
   data-host   set on the page that holds the others in frames (the scanner). Its buttons switch the framed pages too.
   The reader's choice is kept in localStorage "ts_lang" (null = every page in its own language). Text is swapped in
   place, text a page adds later is translated as it appears, and anything without a translation stays as written.
   How dictionaries work and how to add to them: i18n/README.md. */
(() => {
'use strict';
const me = document.currentScript;
if (!me || window.tsLang) return;
const SRC = me.dataset.src === 'zh' ? 'zh' : 'en';
const OTHER = SRC === 'zh' ? 'en' : 'zh';
const BASE = new URL('.', me.src).href;
const DICTS = (me.dataset.dict || '').split(',').map(s => s.trim()).filter(Boolean).map(u => new URL(u, BASE).href);
const SLOT = me.dataset.slot || '', SLOTMODE = me.dataset.slotMode || 'append';
const HOST = me.hasAttribute('data-host');
const KEY = 'ts_lang';
let framed = false; try { framed = window.parent !== window; } catch (e) { framed = true; }
const EMBED = framed && !HOST;            /* a page shown inside the scanner: the scanner's buttons drive it */
const COLLECT = typeof window.__tsCollect === 'function' ? window.__tsCollect : null;   /* i18n/tools/collect.js */
const ALL = COLLECT && !window.__tsMissing;   /* list every string, change nothing; else translate and list what is missing */

const readPref = () => { try { const v = localStorage.getItem(KEY); return v === 'en' || v === 'zh' ? v : null; } catch (e) { return null; } };
let pref = readPref();
let lang = COLLECT ? OTHER : (pref || SRC);
const LANG0 = document.documentElement.getAttribute('lang');

/* ---------- dictionaries ---------- */
let D = new Map(), RULES = [], loading = null;
function load() {
  if (loading) return loading;
  const seen = new Set(), map = new Map(), rules = [], nm = new Map(), late = [];
  const get = async url => {
    if (seen.has(url)) return; seen.add(url);
    let j = null;
    try { const r = await fetch(url, {cache: 'no-cache'}); if (r.ok) j = await r.json(); } catch (e) {}
    if (!j) return;
    const t = j.t || {};
    for (const k in t) if (typeof t[k] === 'string') map.set(k, t[k]);
    const n = j.n || {}; for (const k in n) if (typeof n[k] === 'string') { nm.set(k, n[k]); if (!map.has(k)) map.set(k, n[k]); }
    for (const r of j.re || []) { try { rules.push([new RegExp(r[0]), r[1]]); } catch (e) {} }
    for (const u of j.late || []) late.push(new URL(u, url).href);   /* long texts: the page doesn't wait for them */
    await Promise.all((j.inc || []).map(u => get(new URL(u, url).href)));
  };
  loading = Promise.all(DICTS.map(get)).then(() => { D = ALL ? new Map() : map; RULES = ALL ? [] : rules; names(nm); CACHE.clear(); if (EXTRA.size || EXN.size) withExtra();
    for (const u of late) fetch(u, {cache: 'no-cache'}).then(r => r.ok ? r.json() : null).then(j => { if (j && j.t) add({to: OTHER, t: j.t}); }).catch(() => {}); });
  return loading;
}

/* ---------- keys: whitespace folded, inline tags as ⟨0⟩…⟨/0⟩, other elements as ⟨1/⟩ ---------- */
const norm = s => s.replace(/\s+/g, ' ').trim();
const WORD = SRC === 'zh' ? /[㐀-鿿豈-﫿]/ : /[A-Za-z]{2}/;
const hasWords = s => WORD.test(s.replace(/⟨\/?\d+\/?⟩/g, ' '));

/* Values become placeholders, so one entry covers every value. Level 2: {0} numbers, {D0} dates, {T0} times.
   Level 3 adds {N0}: names from the dictionaries' "n" lists (themes, sectors, industries), each translated on its own.
   Level 4 adds {S0} ticker symbols and {L0} lists such as "NVDA +5%, MU +3% and AMD +2%" or "Solar, Steel and Gold".
   A lookup tries the exact text first, then levels 2, 3 and 4, then the regex rules ("re"). */
const MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MON = '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const WK = '(?:(Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:r(?:s(?:day)?)?)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)\\b\\.?,? )?';
const DRE = SRC === 'zh'
  ? /(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月(?:\s*(\d{1,2})\s*日)?/g
  : new RegExp([
    `\\b${WK}(\\d{1,2}) ${MON}\\b\\.?(?:,? (\\d{4})\\b)?`,
    `\\b${WK}${MON}\\b\\.? (\\d{1,2})(?!\\d)(?:st|nd|rd|th)?\\b(?:,? (\\d{4})\\b)?`,
    `\\b${MON} (\\d{4})\\b`,
    `\\bQ([1-4]) (\\d{4})\\b`,
    `\\b${WK}(\\d{1,2}):(\\d{2})(?::(\\d{2}))? ?([AaPp][Mm])\\b`,
    '\\b(January|February|March|April|June|July|August|September|October|November|December)\\b'
  ].join('|'), 'g');
const NRE = /[+\-−]?\d+(?:[.,:/–-]\d+)*/g, GLUE = /[\w.)\]%]/;   /* a sign belongs to its number (one entry covers +5% and -5%), but not in 12)-5 or 2020-21. No lookbehind: older iPhones can't read it */
const WKZ = {Mon: '一', Tue: '二', Wed: '三', Thu: '四', Fri: '五', Sat: '六', Sun: '日'};
const mon = s => MONS.indexOf(s.slice(0, 3)) + 1;
const zhD = (y, m, d, w) => (y ? y + '年' : '') + m + '月' + (d ? d + '日' : '') + (w ? '（星期' + WKZ[w.slice(0, 3)] + '）' : '');
function dateTok(m) {
  if (SRC === 'zh') { const [, y, mo, d] = m; const M = MONS[+mo - 1]; if (!M) return null; return {t: 'D', o: d ? `${M} ${+d}${y ? ', ' + y : ''}` : `${M}${y ? ' ' + y : ''}`}; }
  if (m[3]) return {t: 'D', o: zhD(m[4], mon(m[3]), +m[2], m[1])};
  if (m[6]) return {t: 'D', o: zhD(m[8], mon(m[6]), +m[7], m[5])};
  if (m[9]) return {t: 'D', o: zhD(m[10], mon(m[9]))};
  if (m[11]) return {t: 'D', o: `${m[12]}年第${m[11]}季`};
  if (m[14]) return {t: 'T', o: (m[13] ? '星期' + WKZ[m[13].slice(0, 3)] + ' ' : '') + (/p/i.test(m[17]) ? '下午' : '上午') + m[14] + ':' + m[15] + (m[16] ? ':' + m[16] : '')};
  if (m[18]) return {t: 'D', o: mon(m[18]) + '月'};
  return null;
}
let NAMES = new Map(), NRX = null;
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function names(map) {
  NAMES = map;
  const ks = [...map.keys()].filter(k => k.length > 2).sort((a, b) => b.length - a.length);
  NRX = ks.length ? new RegExp(`(^|[^\\w&])(${ks.map(esc).join('|')})( \\((?:[A-Za-z][\\w.\\-]*)(?:, [A-Za-z][\\w.\\-]*)*\\))?(?![\\w])`, 'g') : null;
}
const MK = {n: '', D: '', T: '', N: '', S: '', L: ''};
const SRE = /(^|[^\w.$-])(\((?:[A-Z][A-Za-z0-9.-]*)(?:, [A-Z][A-Za-z0-9.-]*)+\)|[A-Z][A-Z0-9]{1,5}(?:\.[A-Z])?|^[A-Z](?=\s*$)|[A-Z](?= \uE001[\uE100-\uE8FF]%))(?![\w])/g;
const IT = '[][-](?: [+\\-−]?[-]%)?';
const LRE = new RegExp(`${IT}(?:(?:, ${IT})+(?:,? and ${IT})?|,? and ${IT})`, 'g');
function tok(text, lvl) {
  const parts = text.split(/(⟨\/?\d+\/?⟩)/), T = [];
  const mk = (t, o) => { T.push({t, o}); return MK[t] + String.fromCharCode(0xE100 + T.length - 1); };
  const out = s => s.replace(/[-]([-])/g, (x, c) => T[c.charCodeAt(0) - 0xE100].o);
  for (let i = 0; i < parts.length; i += 2) {
    let s = parts[i];
    if (!s) continue;
    if (lvl >= 3 && NRX) s = s.replace(NRX, (m, p, n, suf) => p + mk('N', NAMES.get(n) + (suf || '')));
    s = s.replace(DRE, (...m) => { const d = dateTok(m); return d ? mk(d.t, d.o) : m[0]; });
    s = s.replace(NRE, (x, at, all) => at && !/^\d/.test(x) && GLUE.test(all[at - 1]) ? x[0] + mk('n', x.slice(1)) : mk('n', x));
    if (lvl >= 4 && SRC === 'en') {
      s = s.replace(SRE, (m, p, x) => p + mk('S', x));
      s = s.replace(LRE, x => { const and = /,? and /.test(x), it = x.split(/,? and |, /).map(out); return mk('L', OTHER === 'zh' ? (and ? it.slice(0, -1).join('、') + '及' + it[it.length - 1] : it.join('、')) : it.join(', ')); });
    }
    parts[i] = s;
  }
  if (!T.length) return null;
  const v = {n: [], D: [], T: [], N: [], S: [], L: []};
  const k = parts.join('').replace(/([-])([-])/g, (x, m, c) => {
    const t = Object.keys(MK).find(z => MK[z] === m), a = v[t]; a.push(T[c.charCodeAt(0) - 0xE100].o);
    return '{' + (t === 'n' ? '' : t) + (a.length - 1) + '}';
  });
  return {k, v};
}
/* {0:wan} and {0:yi}: a number the Chinese text gives in 萬 or 億 */
const big = (v, u) => { const x = parseFloat(String(v).replace(/,/g, '')) * (u === 'yi' ? 1e8 : 1e4); return !(x >= 0) ? v : x >= 1e6 ? +(x / 1e6).toFixed(2) + 'M' : x.toLocaleString('en-US'); };
const fill = (tpl, v) => tpl.replace(/\{([DTNSL]?)(\d+)(?::(wan|yi))?\}/g, (x, c, i, u) => { const a = v[c || 'n'][+i]; return a == null ? x : u ? big(a, u) : a; });
/* a comma list, split outside brackets */
function splitList(s) { if (SRC === 'zh') return s.split('、'); const out = []; let d = 0, a = 0; for (let i = 0; i < s.length; i++) { const c = s[i]; if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') d--; else if (c === ',' && !d && s[i + 1] === ' ') { out.push(s.slice(a, i)); a = i + 2; } } out.push(s.slice(a)); return out; }
const JOIN = OTHER === 'zh' ? '、' : ', ';
function rule(k) {
  for (const [re, tpl] of RULES) {
    const m = re.exec(k); if (!m) continue;
    return tpl.replace(/\{(\d+)(?::(\w+))?\}/g, (x, i, f) => { const v = m[+i] || ''; const all = (a, j) => a.map(p => look(p) ?? p).join(j);
      return f === 'tr' ? (look(v) ?? v) : f === 'list' ? all(splitList(v), JOIN) : f === 'semi' ? all(v.split(/; |；/), OTHER === 'zh' ? '；' : '; ') : f === 'and' ? all(v.split(/,? and |, /), JOIN) : v; });
  }
  return null;
}
/* a line made of parts: "Quiet to Early · +39% vs SPY in 20 days · Leaders: X, Y", or 目標 29% → 100%・提早回補、急跌現金模式解除.
   Each part is translated on its own. English keeps a part it has no translation for; Chinese needs all of them. */
const CUTS = SRC === 'zh' ? [['；', '; '], ['・', ' · '], ['、', ', ']] : [[' · ', ' · ']];
function dots(k) {
  for (const [cut, join] of CUTS) {
    if (!k.includes(cut)) continue;
    const t = k.split(cut).map(p => look(p));
    if (SRC === 'zh' ? t.every(x => x != null) : t.some(x => x != null)) { const p = k.split(cut); return t.map((x, n) => x ?? p[n]).join(join); }
  }
  return null;
}
/* a catalyst note: each sentence on its own (data/auto/zh.json, written by runner/zh.js). sents() is the same there. */
function sents(s) {
  const out = [], re = /[.!?]["”)]? (?=[A-Z0-9$"“(])/g; let a = 0, m;
  while ((m = re.exec(s))) {
    const e = m.index + m[0].length - 1, w = s.slice(a, e);
    if (/(?:^|[^A-Za-z])(?:[A-Z]|Inc|Corp|Co|Ltd|vs|Dr|Mr|Ms|St|No|Jr|Sr)\.$/.test(w)) continue;
    out.push(w); a = e + 1;
  }
  out.push(s.slice(a)); return out;
}
function para(k) {
  if (SRC === 'zh') return null;
  const p = sents(k); if (p.length < 2) return null;
  const t = p.map(look); if (!t.some(x => x != null)) return null;
  return t.map((x, n) => x == null ? (n ? ' ' : '') + p[n] + (n < p.length - 1 ? ' ' : '') : x).join('').replace(/  +/g, ' ');
}
const LEVELS = SRC === 'en' ? [2, 3, 4] : [2];
const CACHE = new Map();
function look(k) {
  if (!k) return null;
  let t = D.get(k); if (t != null) return t;
  if (CACHE.has(k)) return CACHE.get(k);
  let r = null, prev = null;
  for (const lvl of LEVELS) {
    const g = tok(k, lvl); if (!g || g.k === prev) continue; prev = g.k;
    t = D.get(g.k); if (t != null) { r = fill(t, g.v); break; }
  }
  if (r == null) r = rule(k);
  if (r == null) r = dots(k);
  if (r == null && k.length > 40) r = para(k);
  if (CACHE.size > 8000) CACHE.clear();
  CACHE.set(k, r);
  return r;
}
const keys = k => { const o = {}; let prev = k; for (const lvl of [2, 3, 4]) { const g = tok(k, lvl); if (g && g.k !== prev) o['g' + lvl] = prev = g.k; } return o; };

/* ---------- which elements are text ---------- */
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'data', 'del', 'dfn', 'em', 'font', 'i', 'ins', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'tspan']);
const VOID = new Set(['br', 'wbr', 'img']);
const SKIP = new Set(['script', 'style', 'noscript', 'template', 'textarea', 'pre', 'code', 'iframe', 'canvas', 'video', 'audio', 'object', 'embed', 'annotation', 'annotation-xml', 'input']);
const off = el => el.getAttribute('translate') === 'no' || el.dataset && el.dataset.i18n === 'off' || el.classList.contains('notranslate');
const skipEl = el => SKIP.has(el.localName) || off(el);
/* inline = part of the sentence around it. A <span> laid out as a block, chip or flex item is its own text. */
const FLOW = new Set(['inline', 'none', 'contents']);
const flows = el => { try { return FLOW.has(getComputedStyle(el).display); } catch (e) { return true; } };
const inl = c => INLINE.has(c.localName) && !c.id && !off(c) && flows(c);
function inlineOnly(el) { for (const c of el.children) { if (VOID.has(c.localName)) continue; if (!inl(c) || !inlineOnly(c)) return false; } return true; }
const foldable = el => inl(el) && inlineOnly(el);
function ownText(el) {
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 3) { if (/\S/.test(n.data)) return true; }
    else if (n.nodeType === 1 && foldable(n) && ownText(n)) return true;
  }
  return false;
}
/* <td><b>Text</b></td>: translate the <b> itself */
function unwrap(el) {
  for (;;) {
    let one = null, more = false;
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3 ? /\S/.test(n.data) : n.nodeType === 1) { if (one) { more = true; break; } one = n; }
    }
    if (more || !one || one.nodeType !== 1 || !foldable(one)) return el;
    el = one;
  }
}
function segKey(root) {
  const slots = [];
  const ser = el => {
    let s = '';
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) s += n.data;
      else if (n.nodeType === 1) {
        if (!VOID.has(n.localName) && foldable(n)) { const i = slots.push({el: n, op: false}) - 1; s += '⟨' + i + '⟩' + ser(n) + '⟨/' + i + '⟩'; }
        else { const i = slots.push({el: n, op: true}) - 1; s += '⟨' + i + '/⟩'; }
      }
    }
    return s;
  };
  return {key: norm(ser(root)), slots};
}

/* ---------- swapping text ---------- */
const TR = new Set();          /* roots now showing a translation */
const ST = new WeakMap();      /* root -> {kids, inner: Map(inline element -> kids)} */
const OWN = new WeakMap();     /* inline element -> its root */
const MINE = new WeakSet();    /* text nodes this script made */
const ATS = new Set(), AT = new WeakMap();   /* translated attributes */

function parseT(s, nSlots) {
  const out = [], stack = [out], open = [];
  const re = /⟨(\/?)(\d+)(\/?)⟩/g; let m, last = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) stack[stack.length - 1].push(s.slice(last, m.index));
    last = re.lastIndex;
    const i = +m[2]; if (i >= nSlots) return null;
    if (m[3]) stack[stack.length - 1].push({i, self: true});
    else if (!m[1]) { const it = {i, kids: []}; stack[stack.length - 1].push(it); stack.push(it.kids); open.push(i); }
    else { if (open.pop() !== i) return null; stack.pop(); }
  }
  if (last < s.length) stack[stack.length - 1].push(s.slice(last));
  return open.length ? null : out;
}
function build(items, slots, used, plan) {
  const nodes = [];
  for (const it of items) {
    if (typeof it === 'string') { const t = document.createTextNode(it); MINE.add(t); nodes.push(t); continue; }
    const sl = slots[it.i]; if (used.has(it.i)) return null; used.add(it.i);
    if (it.self) { nodes.push(sl.el); if (!sl.op) plan.set(sl.el, []); continue; }
    if (sl.op) return null;
    const kids = build(it.kids, slots, used, plan); if (!kids) return null;
    plan.set(sl.el, kids); nodes.push(sl.el);
  }
  return nodes;
}
function applySeg(root, slots, tr) {
  const items = parseT(tr, slots.length); if (!items) return false;
  const used = new Set(), plan = new Map();
  const nodes = build(items, slots, used, plan); if (!nodes) return false;
  if (used.size !== slots.length) return false;   /* every tag must come back: never drop a button, swatch or link */
  const inner = new Map();
  for (const s of slots) if (!s.op) { inner.set(s.el, [...s.el.childNodes]); OWN.set(s.el, root); }
  ST.set(root, {kids: [...root.childNodes], inner}); TR.add(root);
  root.replaceChildren(...nodes);
  for (const [el, kids] of plan) el.replaceChildren(...kids);
  return true;
}
function restoreSeg(root) {
  const st = ST.get(root); if (!st) { TR.delete(root); return; }
  root.replaceChildren(...st.kids);
  for (const [el, kids] of st.inner) { el.replaceChildren(...kids); OWN.delete(el); }
  ST.delete(root); TR.delete(root);
}
function trySeg(root) {
  if (root.localName === 'option' && !root.hasAttribute('value')) root.setAttribute('value', root.value);   /* keep <select> values */
  const {key, slots} = segKey(root);
  for (const s of slots) if (!s.op) attrs(s.el);
  if (!key || !hasWords(key)) return;
  if (ALL) { COLLECT({k: key, ...keys(key), where: where(root)}); return; }
  const t = look(key);
  if (t != null && t !== key) { if (!applySeg(root, slots, t) && COLLECT) COLLECT({k: key, ...keys(key), where: where(root), bad: t}); }
  else if (COLLECT) COLLECT({k: key, ...keys(key), where: where(root)});
}
const ATTRS = ['title', 'aria-label', 'placeholder', 'alt'];
function attrs(el) {
  for (const a of ATTRS) {
    const v = el.getAttribute(a); if (!v || !hasWords(v)) continue;
    const m = AT.get(el); if (m && m[a] && m[a].tr === v) continue;
    if (ALL) { for (const line of v.split('\n')) { const k = norm(line); if (k && hasWords(k)) COLLECT({k, ...keys(k), where: where(el) + ' @' + a}); } continue; }
    let hit = false;
    const t = v.split('\n').map(line => { const k = norm(line); const x = k && hasWords(k) ? look(k) : null; if (x != null) { hit = true; return x; } if (COLLECT && k && hasWords(k)) COLLECT({k, ...keys(k), where: where(el) + ' @' + a}); return line; }).join('\n');
    if (!hit) continue;
    const mm = m || {}; mm[a] = {orig: v, tr: t}; AT.set(el, mm); ATS.add(el);
    el.setAttribute(a, t);
  }
}
function restoreAttrs() {
  for (const el of ATS) { const m = AT.get(el); if (m) for (const a in m) if (el.getAttribute(a) === m[a].tr) el.setAttribute(a, m[a].orig); AT.delete(el); }
  ATS.clear();
}
function where(el) {
  const p = []; let e = el;
  for (let i = 0; e && e.nodeType === 1 && i < 4; i++, e = e.parentElement) {
    p.unshift(e.localName + (e.id ? '#' + e.id : e.classList && e.classList.length ? '.' + [...e.classList].slice(0, 2).join('.') : ''));
    if (e.id) break;
  }
  return location.pathname.split('/').pop() + ' ' + p.join('>');
}
/* translate everything under el */
function scan(el) {
  const stack = [el];
  while (stack.length) {
    const x = stack.pop();
    if (x.nodeType !== 1 || skipEl(x)) continue;
    attrs(x);
    if (TR.has(x)) { for (const c of x.children) if (!OWN.has(c)) stack.push(c); continue; }
    if (ownText(x)) {
      const r = unwrap(x);
      if (r !== x) attrs(r);
      if (!TR.has(r)) trySeg(r);
      for (const c of r.children) if (!OWN.has(c) && (VOID.has(c.localName) || !foldable(c))) stack.push(c);
    } else for (const c of x.children) stack.push(c);
  }
}
/* restore every translation under el, then translate it again from the page's own text */
function redo(el) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT);
  const hit = [];
  for (let n = el; n; n = w.nextNode()) if (TR.has(n)) hit.push(n);
  for (const r of hit) restoreSeg(r);
  scan(el);
}
/* what an element holds in the page's own language after the page changed it while translated: all new content if it
   replaced everything, else the saved original with the elements it removed left out and the ones it added at the end */
function merge(saved, el) {
  const kids = [...el.childNodes], fresh = kids.filter(n => !MINE.has(n));
  if (fresh.length === kids.length && !fresh.some(n => saved.includes(n))) return fresh;
  return saved.filter(n => n.nodeType !== 1 || n.parentNode === el).concat(fresh.filter(n => !saved.includes(n)));
}
/* the page changed something inside a translated root: keep its new text as the original, then translate again */
function changed(el) {
  if (!el.isConnected) return;
  let root = null;
  for (let x = el; x && x.nodeType === 1; x = x.parentElement) {
    if (TR.has(x)) { root = x; break; }
    if (OWN.has(x)) { root = OWN.get(x); break; }
    if (!foldable(x)) break;
  }
  if (root) {
    const st = ST.get(root);
    if (st) {
      if (el === root) st.kids = merge(st.kids, el);
      else if (st.inner.has(el)) st.inner.set(el, merge(st.inner.get(el), el));
      for (const [e] of st.inner) if (!root.contains(e)) st.inner.delete(e);
    }
    restoreSeg(root);
    el = root;
  }
  let c = el;
  while (c.parentElement && c !== document.body && foldable(c)) c = c.parentElement;
  redo(c);
}

/* ---------- watching the page ---------- */
let mo = null;
function onMut(recs) {
  if (lang === SRC) return;
  const dirty = new Set();
  for (const r of recs) {
    if (r.type === 'attributes') { if (r.target.nodeType === 1) attrs(r.target); continue; }
    const t = r.type === 'characterData' ? r.target.parentElement : r.target;
    if (!t || t.nodeType !== 1) continue;
    if (r.type === 'characterData' && MINE.has(r.target)) continue;
    dirty.add(t);
  }
  for (const el of dirty) {
    let skip = false;
    for (let p = el.parentElement; p; p = p.parentElement) if (dirty.has(p)) { skip = true; break; }
    if (!skip) { try { changed(el); } catch (e) {} }
  }
  titleNow();
  if (mo) mo.takeRecords();
  if (TR.size > 4000) for (const r of TR) if (!r.isConnected) { TR.delete(r); ST.delete(r); }
}
function watch(on) {
  if (on && !mo) {
    mo = new MutationObserver(onMut);
    mo.observe(document.documentElement, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS});
  } else if (!on && mo) { mo.disconnect(); mo = null; }
}
let title0 = null, titleT = null;
function titleNow() {
  const t = document.title;
  if (lang === SRC) { if (title0 != null && t === titleT) document.title = title0; title0 = titleT = null; return; }
  if (!t || t === titleT) return;
  const k = norm(t); if (!hasWords(k)) return;
  if (ALL) { COLLECT({k, ...keys(k), where: 'title'}); return; }
  const x = look(k); if (x == null) { if (COLLECT) COLLECT({k, ...keys(k), where: 'title'}); return; }
  title0 = t; titleT = x; document.title = x;
}

/* ---------- switching ---------- */
function show() {
  const html = document.documentElement;
  if (lang === SRC) {
    watch(false);
    for (const r of [...TR]) restoreSeg(r);
    restoreAttrs(); titleNow();
    if (LANG0 == null) html.removeAttribute('lang'); else html.setAttribute('lang', LANG0);
  } else {
    if (mo) mo.takeRecords();
    scan(document.body); titleNow();
    html.setAttribute('lang', lang === 'zh' ? 'zh-Hant-HK' : 'en');
    watch(true);
    if (mo) mo.takeRecords();
  }
  shown = lang;
  reveal(); paint(); tell();
}
let ready = false, gen0 = 0, shown = SRC;
function setLang(l) {
  lang = l === 'en' || l === 'zh' ? l : SRC;
  paint();
  if (!ready) return;
  const g = ++gen0;
  if (lang === shown) { tell(); return; }
  if (lang === SRC) show();
  else load().then(() => { if (g === gen0) show(); });
}
function choose(l) {
  pref = l;
  try { localStorage.setItem(KEY, l); } catch (e) {}
  setLang(l);
  if (HOST) frames(f => f.postMessage({ts: 'lang', l}, '*'));
  setTimeout(keepTab, 300);
}
/* the tabs change width with the language: keep the open one in view, not under the buttons */
function keepTab() {
  const nav = ui && ui.closest('nav'), on = nav && nav.querySelector('a.on'); if (!on) return;
  const n = nav.getBoundingClientRect(), t = on.getBoundingClientRect(), b = ui.getBoundingClientRect();
  const right = b.top < n.bottom && b.bottom > n.top ? Math.min(n.right, b.left - 10) : n.right;
  if (t.right > right) nav.scrollLeft += t.right - right; else if (t.left < n.left) nav.scrollLeft -= n.left - t.left;
}
function frames(fn) { for (const f of document.querySelectorAll('iframe')) { try { if (f.contentWindow) fn(f.contentWindow); } catch (e) {} } }

/* ---------- the EN / 中文 buttons ---------- */
const CSS = `.tslang{display:inline-flex;flex:none;align-items:stretch;border:1px solid var(--line,#d0d7de);border-radius:999px;overflow:hidden;background:var(--bg,#fff);font:700 12px/1 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang HK","Microsoft JhengHei",sans-serif;letter-spacing:0;white-space:nowrap}
.tslang button{-webkit-appearance:none;appearance:none;margin:0;border:0;border-radius:0;background:transparent;color:var(--mute,var(--muted,#5b6570));font:inherit;padding:7px 11px;cursor:pointer;min-height:30px}
.tslang button[aria-pressed="true"]{background:var(--ink,var(--fg,#101418));color:var(--bg,#fff)}
.tslang button:focus-visible{outline:2px solid #2f81f7;outline-offset:-2px}
.tslang.tsfloat{float:right;margin:2px 0 10px 14px;position:relative;z-index:5}
.tslang.tsabs{position:absolute;top:10px;right:12px;z-index:50}
nav .tslang{margin-left:auto;align-self:center;position:sticky;right:0;box-shadow:-10px 0 10px -4px var(--bg,#fff)}
@media(max-width:700px){nav:has(.tslang){scroll-padding-right:100px}body:not(.ext) nav .tslang{position:absolute;top:calc(22px + env(safe-area-inset-top,0px));right:16px;box-shadow:none}}
html.tslwait body{visibility:hidden}`;
let ui = null;
function mount() {
  if (EMBED || COLLECT) return;
  ui = document.createElement('span');
  ui.className = 'tslang'; ui.setAttribute('role', 'group'); ui.setAttribute('aria-label', 'Language 語言'); ui.setAttribute('translate', 'no'); ui.dataset.i18n = 'off';
  ui.innerHTML = '<button type="button" data-l="en" lang="en" title="English">EN</button><button type="button" data-l="zh" lang="zh-Hant-HK" title="繁體中文">中文</button>';
  ui.addEventListener('click', e => { const b = e.target.closest('button[data-l]'); if (b) choose(b.dataset.l); });
  const slot = SLOT && document.querySelector(SLOT);
  if (slot && SLOTMODE === 'float') { ui.classList.add('tsfloat'); slot.prepend(ui); }
  else if (slot) slot.append(ui);
  else { ui.classList.add('tsabs'); document.body.append(ui); }
  paint();
  for (const ms of [300, 1500]) setTimeout(keepTab, ms);
  addEventListener('hashchange', () => setTimeout(keepTab, 300));
}
/* the scanner's buttons show the language of what is on screen, including a framed page */
const FL = new Map();
function seen() {
  if (!HOST) return lang;
  for (const f of document.querySelectorAll('iframe')) {
    if (f.hidden || !f.offsetParent) continue;
    let w = null; try { w = f.contentWindow; } catch (e) {}
    const s = w && FL.get(w); if (s) return s;
  }
  return lang;
}
function paint() {
  if (!ui) return;
  const l = seen();
  for (const b of ui.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.l === l));
}
function tell() { if (EMBED) { try { window.parent.postMessage({ts: 'lang-is', l: lang, src: SRC}, '*'); } catch (e) {} } }

addEventListener('message', e => {
  const d = e.data; if (!d || typeof d !== 'object') return;
  if (EMBED && e.source === window.parent && d.ts === 'lang') { pref = d.l === 'en' || d.l === 'zh' ? d.l : null; setLang(pref || SRC); return; }
  if (HOST && (d.ts === 'ready' || d.ts === 'lang-is')) {
    let mine = false; frames(w => { if (w === e.source) mine = true; }); if (!mine) return;
    if (d.ts === 'lang-is') { FL.set(e.source, d.l); paint(); }
    else try { e.source.postMessage({ts: 'lang', l: pref}, '*'); } catch (x) {}
  }
});
addEventListener('storage', e => { if (e.key !== KEY || COLLECT) return; pref = readPref(); setLang(pref || SRC); if (HOST) frames(f => f.postMessage({ts: 'lang', l: pref}, '*')); });
if (HOST) addEventListener('hashchange', () => setTimeout(paint, 0));

/* ---------- start ---------- */
const style = document.createElement('style'); style.textContent = CSS; (document.head || document.documentElement).append(style);
let revealT = 0;
function reveal() { document.documentElement.classList.remove('tslwait'); clearTimeout(revealT); }
if (lang !== SRC && !COLLECT) { document.documentElement.classList.add('tslwait'); revealT = setTimeout(reveal, 2000); load(); }
function start() {
  mount(); ready = true;
  if (ALL) { load().then(() => { scan(document.body); titleNow(); watch(true); }); return; }
  if (lang === SRC) { reveal(); tell(); return; }
  const g = ++gen0; load().then(() => { if (g === gen0) show(); });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

/* translations that come with the data: names and news lines the cloud job wrote in both languages */
let EXTRA = new Map(), EXN = new Map();
const withExtra = () => { for (const [k, v] of EXTRA) if (!D.has(k)) D.set(k, v); for (const [k, v] of EXN) { if (!D.has(k)) D.set(k, v); if (!NAMES.has(k)) NAMES.set(k, v); } if (EXN.size) names(NAMES); CACHE.clear(); };
function add(o) {
  if (!o || o.to !== OTHER) return;
  let n = 0;
  for (const [src, dst] of [[o.t, EXTRA], [o.n, EXN]]) for (const k in src || {}) { const v = src[k]; if (typeof v === 'string' && v && dst.get(norm(k)) !== v) { dst.set(norm(k), v); n++; } }
  if (!n || ALL) return;
  if (loading) loading.then(() => { withExtra(); if (shown !== SRC) redo(document.body); if (mo) mo.takeRecords(); });
}

window.tsLang = {add, get: () => lang, set: choose, src: SRC, rescan: () => scan(document.body), look: k => look(norm(k)), keys: k => keys(norm(k))};
})();
