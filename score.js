/* The live score at the top of "How it works and test results": every signal since launch and what happened next.
   Reads data/auto/score.json (runner/score.js writes it in the cloud after each close). */
(()=>{
'use strict';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dT=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric'});
const pc=v=>v==null?'<span class="mute">–</span>':`<span class="${v>0?'pos':v<0?'neg':'mute'}">${v>0?'+':''}${esc(v)}%</span>`;
const KIND={sig:'Burst signal',new:'New theme',up:'Turned Rising'},ROWS=[['all','All signals'],['sig','Burst signals'],['new','New themes'],['up','Turned Rising'],['A','Grade A'],['B','Grade B'],['C','Grade C']],H=[5,20,60],FIRST=15;
let D=null,lead=false,all=false,key='';

const css=document.createElement('style');css.textContent=`
.sco{margin-top:14px;padding-bottom:18px;border-bottom:1px solid var(--line)}.sco td{vertical-align:top}.sco small{display:block;color:var(--mute);font-size:12px;line-height:1.3}
.sco .sg{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0 6px;align-items:center}.sco .sg button{font-size:14px;min-height:40px;padding:6px 12px}.sco td.l{min-width:150px}`;
document.head.appendChild(css);

const r1=x=>Math.round(x*10)/10;
function cell(r,days){if(!r)return'<td><span class="mute">–</span></td>';const v=lead?r[1]:r[0],s=r[2];
 return`<td>${pc(v)}<small>${days?`day ${esc(days)}, `:''}${v!=null&&s!=null?`${v-s>0?'+':''}${r1(v-s)} vs SPY`:''}</small></td>`}
function render(){const h=document.getElementById('sco');if(!h)return;if(!D||!Array.isArray(D.list)||!D.list.length){h.hidden=true;return}h.hidden=false;
 const L=D.list.slice().reverse(),S=D.sum||{},n20=((S.all||{})[20]||{}).n||0;
 const sum=ROWS.filter(([k])=>S[k]&&S[k].n).map(([k,n])=>`<tr><td class="l"><b>${n}</b></td><td>${esc(S[k].n)}</td>${H.map(x=>{const r=S[k][x];return r?`<td>${esc(r.win)} of ${esc(r.n)}</td><td>${pc(lead?r.ld:r.med)}</td>`:'<td><span class="mute">–</span></td><td><span class="mute">–</span></td>'}).join('')}</tr>`).join('');
 const rows=(all?L:L.slice(0,FIRST)).map(x=>{const r=x.r||{};return`<tr><td class="l"><b>${esc(x.n)}</b>${/^[ABC]$/.test(x.g||'')?` <span class="gr" data-g="${x.g}">Grade ${x.g}</span>`:''}<small>${dT(x.d)} · ${KIND[x.t]||''}<br>${esc((lead?x.l:x.m).join(', '))}</small></td>${H.map(k=>cell(r[k])).join('')}${x.now?cell(x.now.slice(1),x.now[0]):`<td><span class="mute">${x.end?'finished':'waits for the next open'}</span></td>`}</tr>`}).join('');
 h.innerHTML=`<h2>Live score since ${dT(D.list[0].d)}</h2>
 <p class="small">Every signal the scanner gives is written down on the day it fires and stays in the list, good or bad. So there is no hindsight here, unlike in the tests below. The result is what you would have made by buying ${lead?'the 3 leaders it named':'all of the theme\'s liquid stocks'} at the next day's open and holding.${D.priced?` Prices through ${dT(D.priced)}.`:''}${n20<30?` <b>So far ${n20||'no'} signal${n20===1?' has':'s have'} a 20-day result. Under 30 is too few to judge.</b>`:''}</p>
 <div class="sg" role="group" aria-label="What to buy"><button type="button" class="t${lead?'':' on'}" data-l="0" aria-pressed="${!lead}">Whole theme</button><button type="button" class="t${lead?' on':''}" data-l="1" aria-pressed="${lead}">3 leaders only</button></div>
 <div class="scroll"><table><thead><tr><th class="l">Signal</th><th>Count</th>${H.map(x=>`<th>Beat SPY, ${x} days</th><th>Middle vs SPY</th>`).join('')}</tr></thead><tbody>${sum}</tbody></table></div>
 <p class="note">"Beat SPY" counts whole themes. "Middle vs SPY" is the middle result of all signals in points against SPY: half did better, half did worse. Days are trading days.</p>
 <div class="scroll" style="margin-top:10px"><table><thead><tr><th class="l">Theme, date and signal</th>${H.map(x=>`<th>${x} days</th>`).join('')}<th>Now</th></tr></thead><tbody>${rows}</tbody></table></div>
 ${L.length>FIRST?`<button type="button" class="t" data-all="1" style="margin-top:8px">${all?'Show the latest 15':`Show all ${L.length} signals`}</button>`:''}`}

async function load(){try{const r=await fetch('data/auto/score.json?t='+Math.floor(Date.now()/3e5),{cache:'no-store'});if(!r.ok)return;const d=await r.json(),k=`${d.day}|${d.priced}|${(d.list||[]).length}`;if(k!==key){key=k;D=d;render()}}catch(e){}}
function start(){const v=document.getElementById('v-method');if(!v)return;const h=document.createElement('section');h.className='sco';h.id='sco';h.hidden=true;v.insertBefore(h,v.firstChild);
 h.addEventListener('click',e=>{const l=e.target.closest('button[data-l]');if(l){lead=l.dataset.l==='1';render();return}if(e.target.closest('button[data-all]')){all=!all;render()}});
 load();setInterval(load,10*60e3)}
document.readyState==='loading'?document.addEventListener('DOMContentLoaded',start):start();
})();
