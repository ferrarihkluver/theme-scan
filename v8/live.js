/* Today's v8 signal card for the website copy of the v8 page: reads ../data/v8/signal.json (written each evening by the
   "v8 daily signal" GitHub Action, runner/v8signal.js) and shows it under the page header, above the tabs' content. */
(function () {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
  const pc = x => Math.round(x * 100) + '%', p1 = x => (x * 100).toFixed(1) + '%', n0 = x => Math.round(x).toLocaleString('en-US');
  const css = `.v8live{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px;display:grid;gap:8px}
.v8live h2{margin:0;font-size:18px}.v8live .big{font-size:22px;font-weight:600}.v8live .ok{color:var(--good)}.v8live .warn{color:var(--bad)}
.v8live ul{margin:0;padding-left:18px}.v8live li.up{color:var(--good)}.v8live li.dn{color:var(--bad)}.v8live .muted{color:var(--muted);font-size:13px}
.v8live table{border-collapse:collapse;font-size:13px}.v8live td,.v8live th{padding:2px 8px;border-bottom:1px solid var(--grid);text-align:right;white-space:nowrap}
.v8live details summary{cursor:pointer;color:var(--accent)}`;
  async function run() {
    let s; try { const r = await fetch('../data/v8/signal.json?t=' + Date.now(), {cache: 'no-store'}); if (!r.ok) return; s = await r.json(); } catch (e) { return; }
    const head = document.querySelector('.wrap > header'); if (!head) return;
    const st = document.createElement('style'); st.textContent = css; document.head.append(st);
    const box = document.createElement('section'); box.className = 'v8live'; box.id = 'v8-today';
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
    head.after(box);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
