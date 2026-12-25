/* Today's v8 signal card for the website copy of the v8 page: reads ../data/v8/signal.json (written each evening by the
   "v8 daily signal" GitHub Action, runner/v8signal.js) and shows it under the page header, above the tabs' content. */
(function () {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
  const pc = x => Math.round(x * 100) + '%', p1 = x => (x * 100).toFixed(1) + '%', n0 = x => Math.round(x).toLocaleString('en-US');
  const css = `.v8live{min-width:0;max-width:100%;overflow:hidden;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px;display:grid;grid-template-columns:minmax(0,1fr);gap:8px}.v8live>*{min-width:0}
.v8live h2{margin:0;font-size:18px}.v8live .big{font-size:22px;font-weight:600}.v8live .ok{color:var(--good)}.v8live .warn{color:var(--bad)}
.v8live ul{margin:0;padding-left:18px}.v8live li.up{color:var(--good)}.v8live li.dn{color:var(--bad)}.v8live .muted{color:var(--muted);font-size:13px}
.v8live table{border-collapse:collapse;font-size:13px}.v8live td,.v8live th{padding:2px 8px;border-bottom:1px solid var(--grid);text-align:right;white-space:nowrap}
.v8live button{font:inherit;padding:4px 10px;border-radius:8px;border:1px solid var(--line);background:var(--accent-soft);color:var(--fg);cursor:pointer}.v8live ol{margin:6px 0;padding-left:20px}.v8live details summary{cursor:pointer;color:var(--accent)}`;
  async function run() {
    const head = document.querySelector('.wrap > header'); if (!head) return;
    const st = document.createElement('style'); st.textContent = css; document.head.append(st);
    const box = document.createElement('section'); box.className = 'v8live'; box.id = 'v8-today';
    head.after(box);
    let s = null; try { const r = await fetch('../data/v8/signal.json?t=' + Date.now(), {cache: 'no-store'}); if (r.ok) s = await r.json(); } catch (e) {}
    if (!s) { box.innerHTML = '<h2>今日信號</h2><div class="muted">未有信號：GitHub 每個美股交易日收市後自動計（香港早上約 5:35），第一次計完就會在這裏出現。</div>' + gasBlock(); wireGas(box); return; }
    const adj = s.change || s.allocChange, gen = new Date(s.generated);
    const L = s.ladder.filter(x => x.armed), H = s.ladder.filter(x => x.held);
    box.innerHTML = `<h2>今日信號（${esc(s.asof)} 收市${s.estimated ? '，估算' : ''}）</h2>
<div class="big ${adj ? 'warn' : 'ok'}">${adj ? `⚠️ 需要調整：${esc(s.next)} 收市前買賣到 TQQQ ${pc(s.target)}` : `✅ 不用調整：TQQQ ${pc(s.target)}`}</div>
<div>目標 TQQQ <b>${pc(s.target)}</b>${s.change ? `（之前 ${pc(s.prev)}）` : ''}；其餘的錢：<b>${esc(s.alloc)}</b>${s.allocChange ? `（之前 ${esc(s.allocPrev)}）` : ''}</div>
${s.reasons.length ? `<ul>${s.reasons.map(r => `<li class="${r.s > 0 ? 'up' : r.s < 0 ? 'dn' : ''}">${esc(r.t)}</li>`).join('')}</ul>` : ''}
<div class="muted">納指 ${n0(s.ndx)}，距 52 週高位 ${p1(s.dd)}（${n0(s.high)}，${esc(s.highDate)}）｜趨勢燈 ${s.lights.filter(l => l.on).length}/3｜20 日波幅 ${p1(s.v20)}（綠 ${p1(s.vin)}、紅 ${p1(s.vout)}）→ 倍數 ${esc(s.gm)}｜核心 ${pc(s.core)}、撈底 ${pc(s.lad)}${s.hot ? '｜過熱' : ''}${s.early ? '｜提早回補中' : ''}${s.cash ? '｜急跌現金模式' : ''}</div>
${s.fastWindow && (L.length || H.length) ? `<details><summary>撈底單（${L.length} 張未成交${H.length ? `，${H.length} 段持有` : ''}）</summary><table><tr><th>段</th><th>距高位</th><th>納指</th><th>距今日</th><th>QQQ 觸發</th><th>TQQQ 限價</th><th>止蝕</th></tr>
${s.ladder.filter(x => x.armed || x.held).map(x => `<tr><td>${x.k}</td><td>${Math.round(x.lv * 100)}%</td><td>${n0(x.level)}</td><td>${p1(x.gap)}</td><td>${x.held ? '持有' : x.qqq ? x.qqq.toFixed(2) : '—'}</td><td>${!x.held && x.tqqq ? x.tqqq.toFixed(2) : '—'}</td><td>${x.held ? n0(x.stop) : ''}</td></tr>`).join('')}</table></details>` : ''}
${s.newMonth ? `<div>${esc(s.next)} 是新一個月：每月入金 $400，按目標 ${pc(s.target)} 分配。</div>` : ''}
<div class="muted">更新：${gen.toLocaleString('zh-HK', {hour12: false})}（你的時間）。每個美股交易日收市後約 35 分鐘自動計（香港早上 5:35 左右），晚上 8:35 再用 FRED 官方收市核對。${(s.notes || []).map(esc).join(' ')}</div>`;
    box.innerHTML += '<div><a href="../#v8sig" target="_top">看完整信號頁（全部指標、撈底、最近信號）→</a></div>' + gasBlock(); wireGas(box);
  }
  /* the Google Apps Script that emails the signal: shown here so it can be copied straight into script.google.com */
  function gasBlock() {
    return `<details class="v8gas"><summary>用 Google 每日電郵收信號和主題掃描摘要（複製 script）</summary>
<ol><li>開 <a href="https://script.google.com" target="_blank" rel="noopener">script.google.com</a> &gt; 新專案，刪走原本的程式碼。</li>
<li>按下面「複製 script」，貼上，按儲存。</li><li>上面選 <b>setup</b>，按「執行」，允許權限。之後每日香港早上 7 點和晚上 9 點自動計，有新信號就寄電郵給你；每個美股交易日收市後，早上 7 點另寄一封主題掃描摘要（英文）；美股開市前約半小時再寄一封開市前重點：突發新聞、新趨勢、新領先板塊（英文）。已有舊 script 的話，用新的取代全部內容，再執行一次 setup。</li></ol>
<button type="button" class="v8copy">複製 script</button> <span class="muted v8msg"></span>
<pre style="max-width:100%;box-sizing:border-box;max-height:240px;overflow:auto;font-size:11px;background:var(--bg);padding:8px;border-radius:8px;white-space:pre"></pre></details>`;
  }
  function wireGas(box) {
    const d = box.querySelector('.v8gas'); if (!d) return; const pre = d.querySelector('pre'), msg = d.querySelector('.v8msg');
    let code = null;
    const load = async () => { if (code) return code; const r = await fetch('../google/v8-signal-gmail.gs?t=' + Date.now(), {cache: 'no-store'}); code = await r.text(); pre.textContent = code; return code; };
    d.addEventListener('toggle', () => { if (d.open) load().catch(() => { pre.textContent = '載入失敗'; }); });
    d.querySelector('.v8copy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(await load()); msg.textContent = '已複製'; }
      catch (e) { const rg = document.createRange(); rg.selectNodeContents(pre); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(rg); msg.textContent = '已選取，請按複製'; } });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
