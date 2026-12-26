/* "What's new today" at the top of the Scanner tab: new signals, themes that moved up or got weaker, new leaders and the
   market news. Reads data/events.json (big market dates), data/live/today.json (written by runner/today.js in the cloud), the strategy's data/v8/signal.json and
   the live score's data/auto/score.json.
   A theme's name opens it below, the same as a click on the board. */
(()=>{
'use strict';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const NAME={early:'Early',core:'Rising',crowded:'Established',fading:'Fading',quiet:'Quiet',na:'Too thin'};
const HUE={early:'--early',core:'--core',crowded:'--est',fading:'--fade',quiet:'--quiet',na:'--quiet'};
const pc=v=>v==null?'<span class="mute">n/a</span>':`<span class="${v>0?'pos':v<0?'neg':'mute'}">${v>0?'+':''}${esc(v)}%</span>`;
const nyDay=ms=>new Date(ms).toLocaleDateString('en-CA',{timeZone:'America/New_York'});
const dT=(d,o)=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric',...o});
const mT=m=>new Date(m+'-15T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'long'});
const ago=t=>{const m=Math.max(0,Math.round((Date.now()-t)/6e4));return m<1?'just now':m<60?`${m} min ago`:m<36*60?`${Math.round(m/60)} h ago`:`${Math.round(m/1440)} days ago`};
const SMALL=matchMedia('(max-width:900px)'),open={};let D=null,V=null,S0=null,EV=[],key='';

const css=document.createElement('style');css.textContent=`
.tdy{margin:14px 0 6px;border:1px solid var(--line);border-top:4px solid var(--yel);border-radius:6px;padding:12px 14px;background:var(--panel)}
.tdy h3{font-size:15px;margin:14px 0 2px}.tdg{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:0 26px}
.tdr{display:block;width:100%;text-align:left;font:inherit;color:inherit;background:none;border:0;border-top:1px solid var(--line);padding:7px 0;min-height:44px}
button.tdr{cursor:pointer}button.tdr:hover b{text-decoration:underline}.tdr a{display:block;color:inherit;font-weight:700}
.tdr .s{display:inline-block;border-radius:4px;padding:0 6px;font-size:11px;font-weight:700;line-height:17px;color:#fff;background:var(--c);white-space:nowrap;vertical-align:1px}
.tdr .s[data-s=early]{color:#101418}:root[data-theme=dark] .tdr .s{color:#101418}
@media(prefers-color-scheme:dark){:root:not([data-theme=light]) .tdr .s{color:#101418}}

.tdy .gr,.sco .gr{margin-left:2px}
.tdr small{display:block;font-size:13px;line-height:1.4}.tdm{font:inherit;font-size:13px;font-weight:700;background:none;border:0;color:var(--mute);cursor:pointer;padding:6px 0;min-height:36px;text-decoration:underline}
.tdv{margin:12px 0 0;padding-top:8px;border-top:1px solid var(--line)}
@media(max-width:900px){.tdg{grid-template-columns:minmax(0,1fr)}}`;
document.head.appendChild(css);

const onBoard=k=>document.querySelector(`#board .chip[data-k="${CSS.escape(k)}"]`);
const chip=s=>NAME[s]?` <span class="s" data-s="${s}" style="--c:var(${HUE[s]})">${NAME[s]}</span>`:'';
const gr=t=>/^[ABC]$/.test(t.g||'')?` <span class="gr" data-g="${t.g}">Grade ${t.g}</span>`:'';
const row=(t,sub,noStage)=>{const go=t.k&&onBoard(t.k),tag=go?'button':'div';return`<${tag} class="tdr"${go?` type="button" data-k="${esc(t.k)}"`:''}><b>${esc(t.n)}</b>${noStage?'':chip(t.st)}${gr(t)}<small class="mute">${sub}</small></${tag}>`};
const info=t=>`${pc(t.rs)} vs SPY in 20 days · ${esc(t.ld)} of ${esc(t.lq)} Leading`;
const tops=t=>t.top&&t.top.length?` · Leaders: ${esc(t.top.join(', '))}`:'';
const group=(id,h,rows)=>{if(!rows.length)return'';const SHOW=SMALL.matches?3:5,all=open[id]||rows.length<=SHOW+1;
 return`<h3>${h}</h3>${(all?rows:rows.slice(0,SHOW)).join('')}${rows.length>SHOW+1?`<button type="button" class="tdm" data-more="${id}">${all?'Show fewer':`Show all ${rows.length}`}</button>`:''}`};

function v8line(){if(!V||typeof V.target!=='number'||!/^\d{4}-\d\d-\d\d$/.test(V.next||''))return'';const p=v=>`${Math.round(v*100)}%`,ch=Math.abs(V.target-V.prev)>.001;
 return`<p class="small tdv"><b>Strategy v8:</b> ${ch?`target TQQQ <b>${p(V.target)}</b>, was ${p(V.prev)}. Trade before the close on ${dT(V.next,{weekday:'short'})}.`:`no change, target TQQQ stays ${p(V.target)}.`} <a href="#v8sig">Open v8 Signal</a></p>`}

/* the live score in one line (score.js shows it all) */
function scoreline(){const a=S0&&S0.sum&&S0.sum.all;if(!a||!a.n||!S0.from)return'';const h=[60,20,5].find(x=>a[x]&&a[x].n>=10)||[5,20,60].find(x=>a[x]&&a[x].n);
 return`<p class="small" style="margin:4px 0 0"><b>Live score:</b> ${a.n} signals since ${dT(S0.from)}${h?`. After ${h} days, ${a[h].win} of ${a[h].n} beat SPY`:', no results yet'}. <a href="#method">See every signal</a></p>`}

/* Fed, inflation and jobs dates of the next 7 days, or else the next one (data/events.json, New York time) */
const EVN={jobs:'US jobs report',cpi:'Inflation report (CPI)',fed:'Fed rate decision'};
const zone=(ms,z,o)=>new Date(ms).toLocaleString('en-US',{...(z?{timeZone:z}:{}),...o}),CL={hour:'numeric',minute:'2-digit'};
function evAt(d,t){const w=z=>zone(z,'America/New_York',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});return[4,5].map(h=>Date.parse(`${d}T${t}:00Z`)+h*36e5).find(x=>nyDay(x)===d&&w(x)===t)}
function events(){const now=Date.now(),t=nyDay(now),gap=d=>Math.round((Date.parse(d)-Date.parse(t))/864e5);
 const L=EV.filter(e=>Array.isArray(e)&&EVN[e[2]]&&/^\d{4}-\d\d-\d\d$/.test(e[0])&&/^\d\d:\d\d$/.test(e[1])&&e[0]>=t),near=L.filter(e=>gap(e[0])<=7);
 return(near.length?near:L.slice(0,1)).map(([d,tm,k,m])=>{const at=evAt(d,tm);if(!at)return'';const g=gap(d),wd=z=>zone(at,z,{weekday:'short'}),ny=zone(at,'America/New_York',CL),my=zone(at,'',CL);
  const mine=my===ny&&wd('')===wd('America/New_York')?'':` · ${wd('')===wd('America/New_York')?'':wd('')+' '}${my} your time`;
  return row({n:EVN[k]+(m?` for ${m}`:'')},`${g===0?'Today':g===1?'Tomorrow':dT(d,{weekday:'short'})}, ${ny} New York${mine}${at<=now?' · already out':''}`,true)}).filter(Boolean)}

function render(){const h=document.getElementById('tdy');if(!h)return;if(!D||!D.day){h.hidden=true;return}h.hidden=false;
 const today=D.day===nyDay(Date.now()),since=D.since?` · changes since the ${dT(D.since)} close`:'';
 const status=D.phase==='pre'?`Before the open · changes at the ${dT(D.asof)} close`:D.phase==='live'&&today?`Live, a stage can change until the close${since}`:`${dT(D.asof,{weekday:'short'})} close${since}`;
 const L=(D.lead||[]).map(r=>r.sec?row({n:`${r.n} sector (${r.sec})`},`Now the #${esc(r.rk)} sector · ${pc(r.ret)} in ${mT(r.m)} · ${pc(r.rs3)} vs SPY in 3 months`,true)
  :row({k:r.k,n:r.n},`Now the #${esc(r.rk)} theme · ${pc(r.ret)} in ${mT(r.m)} · ${esc(r.ld)} of ${esc(r.lq)} Leading`,true));
 const left=group('sigs',`New signals${(D.sigs||[]).some(t=>t.g)?' <a href="#method" data-grade="1" class="small mute" style="font-weight:400">What the grade means</a>':''}`,(D.sigs||[]).map(t=>row(t,info(t)+(t.up&&t.up.length?` · Moving in 5 days: ${esc(t.up.join(', '))}`:''))))
  +group('fresh','New themes',(D.fresh||[]).map(t=>row(t,info(t)+tops(t))))
  +group('ups','Moved up',(D.ups||[]).map(t=>row(t,`${NAME[t.was]||''} to ${NAME[t.st]||''} · ${info(t)}`,true)))
  +group('downs','Weaker',(D.downs||[]).map(t=>row(t,t.fail?`The ${dT(t.fail)} signal failed`:`${NAME[t.was]||''} to ${NAME[t.st]||''}`,true)));
 const S=(D.soon||[]).filter(r=>r.d>=nyDay(Date.now())).map(r=>row({k:r.k,n:r.s},`${dT(r.d,{weekday:'short'})}${r.t==='a'?', after the close':r.t==='p'?', before the open':', time not given yet'} · ${esc(r.n)}`,true));
 const N=D.news&&Array.isArray(D.news.items)?D.news.items:[],safe=u=>/^https:\/\//.test(u||'');
 const news=N.map(n=>`<div class="tdr">${safe(n.u)?`<a href="${esc(n.u)}" target="_blank" rel="noopener">${esc(n.what||n.h)}</a>`:`<b>${esc(n.what||n.h)}</b>`}<small class="mute">${n.hits?`${esc(n.hits)} · `:''}${esc(n.src)}, ${ago(n.t)}</small></div>`);
 h.innerHTML=`<div class="lbnh"><h2>${today?'What\'s new today':'What\'s new'}</h2><span class="small mute">${status}</span></div>
 <div class="tdg"><div>${left||`<h3>Signals</h3><p class="small" style="margin:4px 0 0">No new signals and no stage changes${D.since?` since the ${dT(D.since)} close`:''}.</p>`}${!left&&(D.early||[]).length?group('early','Early themes to watch',D.early.map(t=>row(t,info(t)+tops(t),true))):''}${left&&!(D.sigs||[]).length?'<p class="small mute" style="margin:8px 0 0">No new burst signal.</p>':''}</div>
 <div>${group('news','Market news',news)||'<h3>Market news</h3><p class="small mute" style="margin:4px 0 0">No big market news.</p>'}${news.length?`<p class="small mute" style="margin:4px 0 0">${/gemini/i.test(D.news.by||'')?'Chosen and shortened by Gemini from the linked articles':'Picked from the headlines'}, ${ago(D.news.at)}. Open the article before you trade on it.</p>`:''}${group('events','Big market dates',events())}${group('lead','New leaders this month',L)}${group('soon','Leaders reporting earnings within a week',S)}</div></div>${v8line()}${scoreline()}`}

/* the news lines come with a Chinese copy: the language button (i18n.js) shows it */
function zh(){const t={};for(const n of(D&&D.news&&D.news.items)||[]){if(n.wz)t[n.what]=n.wz;if(n.hz)t[n.hits]=n.hz}if(window.tsLang)tsLang.add({to:'zh',t})}
const get=async f=>{try{const r=await fetch(`${f}?t=${Math.floor(Date.now()/30000)}`,{cache:'no-store'});return r.ok?await r.json():null}catch(e){return null}};
async function load(){const [d,v,s,e]=await Promise.all([get('data/live/today.json'),get('data/v8/signal.json'),get('data/auto/score.json'),EV.length?null:get('data/events.json')]);if(e&&Array.isArray(e.list))EV=e.list;const k=JSON.stringify([EV.length,d&&d.at,d&&d.day,v&&v.generated,s&&s.priced,s&&s.day]);
 if((d||v||s)&&k!==key){key=k;D=d||D;V=v||V;S0=s||S0;zh();render()}}
function start(){const v=document.getElementById('v-scanner');if(!v)return;
 const h=document.createElement('section');h.className='tdy';h.id='tdy';h.hidden=true;h.setAttribute('aria-label','What\'s new today');v.insertBefore(h,v.firstChild);
 h.addEventListener('click',e=>{const m=e.target.closest('button[data-more]');if(m){open[m.dataset.more]=!open[m.dataset.more];render();return}
  const b=e.target.closest('button[data-k]'),c=b&&onBoard(b.dataset.k);if(c)c.click()});
 SMALL.addEventListener('change',render);load();setInterval(load,60e3);setInterval(render,5*60e3)}
document.readyState==='loading'?document.addEventListener('DOMContentLoaded',start):start();
})();
