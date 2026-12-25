/* Lists the text each page shows, so it can be translated, or (--missing) the text that still has no translation.
   Needs Playwright and a local web server serving the site folder, e.g.  python3 -m http.server 8765
     node i18n/tools/collect.js [--base http://127.0.0.1:8765/] [--missing] [--out dir] [page ...]
   pages: scanner, pre (premarket panel), v8, signal, playbook, day (default: all). Writes <out>/<page>.json: [{k, g, where, n}], where k is the
   key the dictionary needs (exact text), g the same with numbers and dates as {0}/{D0}, and n how often it was seen.
   It opens every theme, wave, failed signal, month and backtest view it can reach, at desktop and phone widths. */
const {chromium} = require('playwright');
const fs = require('fs'), path = require('path');
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const flag = n => { const i = args.indexOf(n); if (i < 0) return false; args.splice(i, 1); return true; };
const BASE = opt('--base', 'http://127.0.0.1:8765/');
const OUT = opt('--out', path.join(__dirname, 'out'));
const MISSING = flag('--missing');
const QUICK = flag('--quick');
const WIDTHS = [[1280, 900], [390, 844]].slice(0, flag("--desktop") ? 1 : 2);
const PAGES = args.length ? args : ['scanner', 'pre', 'v8', 'signal', 'playbook', 'day'];
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function each(page, sel, fn, cap = 1e9) {
  const n = Math.min(cap, await page.locator(sel).count());
  for (let i = 0; i < n; i++) { try { await fn(page.locator(sel).nth(i), i); } catch (e) { /* element went away: carry on */ } }
}
const click = async (loc, wait = 60) => { await loc.scrollIntoViewIfNeeded({timeout: 2000}).catch(() => {}); await loc.click({timeout: 3000, force: true}); await sleep(wait); };

const TOURS = {
  async scanner(page, w) {
    await page.goto(BASE + 'index.html#scanner', {waitUntil: 'networkidle'}); await sleep(2500);
    await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; }));
    /* every theme's detail, all leader styles */
    const keys = await page.evaluate(() => window.__tsKeys ? window.__tsKeys() : []);
    for (const k of QUICK ? keys.slice(0, 4) : keys) {
      await page.evaluate(k => { try { window.__tsSel(k); } catch (e) {} }, k);
      await sleep(30);
    }
    await each(page, '#board .chip', l => click(l, 80), QUICK ? 3 : 1e9);
    const styles = await page.$$eval('#sty option', o => o.map(x => x.value)).catch(() => []);
    for (const s of styles) { await page.selectOption('#sty', s).catch(() => {}); await sleep(150); }
    await each(page, '#lbnow .lbc', l => click(l, 80));
    await each(page, '#bearnow .lbc', l => click(l, 80));
    await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; }));
    /* Theme history */
    await page.evaluate(() => { location.hash = 'history'; }); await sleep(2500);
    await each(page, '#lbyr button', l => click(l, 120));
    await click(page.locator('#lbtog'), 100); await click(page.locator('#lbtog'), 100);
    await click(page.locator('#gftog'), 300); await click(page.locator('#gftog'), 300);
    await each(page, '#bearh button[data-a]', l => click(l, 150));
    for (const v of ['gain', 'len', 'new']) { await page.selectOption('#wsort', v).catch(() => {}); await sleep(300); }
    await page.evaluate(() => document.querySelectorAll('#waves details').forEach(d => { d.open = true; }));
    await each(page, '#waves .wbtn', l => click(l, 40), QUICK ? 10 : 1e9);
    await each(page, '#hm tr[data-k]', async l => { await click(l, 150); await click(page.locator('#wclear'), 150); }, QUICK ? 2 : 8);
    await each(page, '#gantt .gb', l => click(l, 120), QUICK ? 3 : 12);
    /* How it works */
    await page.evaluate(() => { location.hash = 'method'; }); await sleep(800);
    await page.evaluate(() => { location.hash = 'scanner'; }); await sleep(800);
  },
  /* the premarket panel at three times of day: before the open, after it, and on a weekend */
  async pre(page, w, ctx) {
    for (const t of ['2026-12-11T13:30:00Z', '2026-12-11T16:00:00Z', '2026-12-13T15:00:00Z']) {
      const p = await ctx.newPage();
      await p.clock.setFixedTime(new Date(t));
      await p.goto(BASE + 'index.html#scanner', {waitUntil: 'networkidle'}); await sleep(2500);
      await p.evaluate(() => { const d = document.getElementById('pm'); if (d) d.open = true; });
      await each(p, '#pm [data-t]', l => click(l, 100));
      await each(p, '#pm [data-side]', l => click(l, 100));
      await each(p, '#pm [data-all]', l => click(l, 100));
      await each(p, '#pm [data-all]', l => click(l, 100));
      await p.evaluate(() => window.tsLang && window.tsLang.rescan()).catch(() => {});
      const recs = await p.evaluate(() => window.__tsRecs || []).catch(() => []);
      await page.evaluate(r => { window.__tsRecs.push(...r); }, recs);
      await p.close();
    }
  },
  async v8(page) {
    await page.goto(BASE + 'v8/index.html', {waitUntil: 'networkidle'}); await sleep(2000);
    for (const t of ['#guide', '#methods', '#audit']) { await page.evaluate(h => { location.hash = h; }, t); await sleep(1200); }
    await each(page, '#tlChips button', l => click(l, 200));
    /* backtests: date presets, then rank mode, then every filter and some trades opened */
    await page.evaluate(() => { location.hash = '#bt'; }); await sleep(2500);
    const runs = async () => {
      await sleep(3000);
      await each(page, '#actFilter .chip', async l => { await click(l, 400); await each(page, '#acts button.acth', b => click(b, 60), QUICK ? 3 : 25); });
      await click(page.locator('#cTv'), 200).catch(() => {}); await click(page.locator('#cTv'), 200).catch(() => {});
    };
    await each(page, '#presets button', async l => { await click(l, 200); await runs(); }, QUICK ? 1 : 8);
    await each(page, '#btMode button', l => click(l, 300));
    await each(page, '#pPresets button', async l => { await click(l, 200); await runs(); }, QUICK ? 1 : 3);
    await each(page, '#rankbar button[data-d]', async l => { await click(l, 200); await sleep(2000); }, 2);
    const hs = await page.$$eval('#yH option', o => o.map(x => x.value)).catch(() => []);
    for (const h of QUICK ? hs.slice(0, 1) : hs.filter((x, i) => i % 4 === 0)) { await page.selectOption('#yH', h).catch(() => {}); await sleep(100); await each(page, '#yPop button', l => click(l, 100)); }
  },
  async signal(page) {
    await page.goto(BASE + 'v8/signal.html', {waitUntil: 'networkidle'}).catch(() => {}); await sleep(2000);
    await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; }));
    await sleep(500);
  },
  async playbook(page) {
    await page.goto(BASE + 'monis/playbook.html', {waitUntil: 'networkidle'}); await sleep(2000);
    await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; }));
    const ocs = await page.$$eval('#oc option', o => o.map(x => x.value)).catch(() => []);
    for (const v of ocs) { await page.selectOption('#oc', v).catch(() => {}); await sleep(150); }
    for (const id of ['#la', '#ls', '#lacct', '#lp']) {
      const vs = await page.$$eval(id + ' option', o => o.map(x => x.value)).catch(() => []);
      for (const v of vs) { await page.selectOption(id, v).catch(() => {}); await sleep(120); }
      await page.selectOption(id, vs[0] || '').catch(() => {});
    }
    await each(page, '#lmore', l => click(l, 300));
    await each(page, 'button[data-j]', l => click(l, 60));
    await page.check('#soxxWide').catch(() => {}); await page.check('#soxxBB').catch(() => {}); await sleep(200);
  },
  async day(page) {
    await page.goto(BASE + 'monis/day.html', {waitUntil: 'networkidle'}); await sleep(2000);
    const ms = await page.$$eval('#months button:not([disabled])', b => b.map(x => x.dataset.m)).catch(() => []);
    for (const m of QUICK ? ms.slice(0, 1) : ms) {
      await page.evaluate(m => { location.hash = m; }, m); await sleep(1800);
      await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; }));
      await each(page, '#view button[data-j]', l => click(l, 40), 60);
      await page.evaluate(() => { for (const c of document.querySelectorAll('#view input[type=checkbox]')) { c.checked = !c.checked; c.dispatchEvent(new Event('change', {bubbles: true})); } });
      await sleep(200);
    }
  }
};

(async () => {
  fs.mkdirSync(OUT, {recursive: true});
  const b = await chromium.launch();
  for (const name of PAGES) {
    const all = new Map();
    for (const [w, h] of WIDTHS) {
      const ctx = await b.newContext({viewport: {width: w, height: h}});
      await ctx.addInitScript(m => { window.__tsRecs = []; if (m) window.__tsMissing = true; window.__tsCollect = r => window.__tsRecs.push(r); }, MISSING);
      const page = await ctx.newPage();
      const errs = []; page.on('pageerror', e => errs.push(e.message));
      if (name === 'pre') await page.goto(BASE + 'i18n.js').catch(() => {});
      try { await TOURS[name](page, w, ctx); } catch (e) { console.error(name, w, 'tour stopped:', e.message.split('\n')[0]); }
      await page.evaluate(() => window.tsLang && window.tsLang.rescan()).catch(() => {});
      for (const f of page.frames()) {
        const recs = await f.evaluate(() => window.__tsRecs || []).catch(() => []);
        for (const r of recs) { const x = all.get(r.k); if (x) x.n++; else all.set(r.k, {k: r.k, g2: r.g2, g3: r.g3, g4: r.g4, where: r.where, n: 1, ...(r.bad ? {bad: r.bad} : {})}); }
      }
      if (errs.length) console.error(name, w, 'page errors:', [...new Set(errs)].slice(0, 5).join(' | '));
      await ctx.close();
    }
    const list = [...all.values()];
    fs.writeFileSync(path.join(OUT, name + '.json'), JSON.stringify(list, null, 1));
    console.log(name, MISSING ? 'missing' : 'strings', list.length);
  }
  await b.close();
})();
