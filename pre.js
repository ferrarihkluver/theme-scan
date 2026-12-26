/* Premarket panel for the Theme scanner website. Reads data/live/pre.json, which the "Premarket scan" GitHub job
   writes every 10 minutes from 4:00 to 9:50 AM New York on weekdays, and shows it at the top of the Scanner tab. */
(()=>{
const ST={early:['Early','--early'],core:['Rising','--core'],crowded:['Established','--est'],fading:['Fading','--fade'],quiet:['Quiet','--quiet'],na:['No signal','--thin'],thin:['Too few','--thin']};
const css=`.pm{margin:14px 0 6px;border:1px solid var(--line);border-radius:6px;background:var(--panel)}
.pm>summary{list-style:none;cursor:pointer;padding:12px 14px;display:flex;flex-wrap:wrap;gap:4px 14px;align-items:baseline}
.pm>summary::-webkit-details-marker{display:none}
.pm>summary::before{content:'▸';color:var(--mute)}.pm[open]>summary::before{content:'▾'}
.pm h2{font-size:17px;margin:0}.pm .pmb{padding:0 14px 14px}
.pm .pmg{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:16px}
@media(max-width:820px){.pm .pmg{grid-template-columns:minmax(0,1fr)}}
.pm h3{font-size:14.5px;margin:6px 0 6px}
.pm .u{color:var(--up)}.pm .d{color:var(--dn)}
.pm .num{font-variant-numeric:tabular-nums;white-space:nowrap}
.pm .tr{border-top:1px solid var(--line);padding:7px 0}
.pm .tr>button{all:unset;cursor:pointer;display:grid;grid-template-columns:minmax(0,1fr) 64px;gap:2px 8px;width:100%}
.pm .tr>button:focus-visible{outline:2px solid var(--ink)}
.pm .tn{font-weight:600}.pm .tn i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:6px;background:var(--c)}
.pm .tav{text-align:right;font-weight:700}
.pm .tm{grid-column:1/3;font-size:13px;color:var(--mute)}
.pm .tm b{font-weight:600;color:var(--ink)}
.pm table{width:100%;border-collapse:collapse;font-size:13.5px}
.pm td,.pm th{padding:5px 6px 5px 0;border-top:1px solid var(--line);text-align:left;vertical-align:top}
.pm th{font-weight:600;color:var(--mute);font-size:12.5px;border-top:0}
.pm td.r,.pm th.r{text-align:right}
.pm .nw{font-size:12.5px;color:var(--mute);margin-top:2px}.pm .nw a{color:inherit}
.pm .tabs button{font:inherit;font-size:13px;border:1px solid var(--line);background:var(--bg);color:var(--ink);border-radius:4px;padding:3px 9px;margin:0 6px 6px 0;cursor:pointer}
.pm .tabs button[aria-pressed=true]{background:var(--ink);color:var(--bg)}
.pm .more{font:inherit;font-size:13px;background:none;border:0;color:var(--ink);text-decoration:underline;cursor:pointer;padding:6px 0}`;
const el=document.createElement('style');el.textContent=css;document.head.appendChild(el);

const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pc=v=>v==null?'–':`<span class="num ${v>0?'u':v<0?'d':''}">${v>0?'+':''}${v.toFixed(1)}%</span>`;
const usd=v=>v>=1e9?`$${(v/1e9).toFixed(1)}B`:v>=1e6?`$${(v/1e6).toFixed(v>=1e7?0:1)}M`:`$${Math.round(v/1e3)}K`;
const nyParts=ms=>Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'numeric',minute:'numeric',hourCycle:'h23'}).formatToParts(new Date(ms)).map(x=>[x.type,x.value]));
const nyDay=ms=>{const p=nyParts(ms);return`${p.year}-${p.month}-${p.day}`};
const nyMin=ms=>{const p=nyParts(ms);return(+p.hour)*60+(+p.minute)};
const tNY=ms=>new Date(ms).toLocaleTimeString('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'});
const tLoc=ms=>new Date(ms).toLocaleString('en-US',{weekday:'short',hour:'numeric',minute:'2-digit'});
const dayName=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'short',month:'short',day:'numeric'});
const ago=ms=>{const m=Math.round((Date.now()-ms)/60e3);return m<1?'just now':m<60?`${m} min ago`:m<1440?`${Math.round(m/60)} h ago`:`${Math.round(m/1440)} days ago`};

let D=null,last='',lastKey='',showAll=false,side='up',userOpen=null;const openT=new Set();
try{userOpen=JSON.parse(sessionStorage.getItem('pm_open')||'null')}catch(e){}

/* the panel sits under "What's new today" (today.js) */
function host(){let h=document.getElementById('pm');if(h)return h;const v=document.getElementById('v-scanner');if(!v)return null;
 h=document.createElement('details');h.id='pm';h.className='pm';const t=document.getElementById('tdy');v.insertBefore(h,t?t.nextSibling:v.firstChild);
 h.addEventListener('toggle',()=>{if(userOpen==null&&String(h.open)===h.dataset.auto)return;userOpen=h.open;try{sessionStorage.setItem('pm_open',JSON.stringify(h.open))}catch(e){}});
 h.addEventListener('click',e=>{const b=e.target.closest('[data-t],[data-side],[data-all]');if(!b)return;
  if(b.dataset.t){openT.has(b.dataset.t)?openT.delete(b.dataset.t):openT.add(b.dataset.t)}
  else if(b.dataset.side)side=b.dataset.side;else showAll=!showAll;render()});
 return h}

function themeRow(t){const s=ST[t.stage]||ST.na,op=openT.has(t.k);
 const top=t.m.slice(0,3).map(r=>`<b>${esc(r[0])}</b> ${pc(r[1])}`).join(' · ');
 const all=op?`<table style="margin-top:6px"><tr><th>Stock</th><th class="r">Premarket</th><th class="r">Traded</th><th class="r">Vol. vs avg day</th></tr>${t.m.map(r=>`<tr><td>${esc(r[0])}</td><td class="r">${pc(r[1])}</td><td class="r num">${usd(r[2])}</td><td class="r num">${r[4]==null?'–':r[4]+'%'}</td></tr>`).join('')}</table>${t.traded<t.n?`<div class="tm">${t.n-t.traded} of ${t.n} stocks have no premarket trades yet.</div>`:''}`:'';
 return`<div class="tr"><button type="button" data-t="${esc(t.k)}" aria-expanded="${op}"><span class="tn" style="--c:var(${s[1]})"><i></i>${esc(t.name)}</span><span class="tav">${pc(t.avg)}</span>
 <span class="tm">${s[0]} · ${t.up} up, ${t.dn} down of ${t.traded}${t.etf&&t.etfg!=null?` · ${esc(t.etf)} ${pc(t.etfg)}`:''}<br>${top}</span></button>${all}</div>`}

function stockRows(list,themeName){return list.map(r=>{const tag=r.th.length?r.th.map(k=>themeName[k]).filter(Boolean).join(', '):r.ind;
 const nw=r.news&&r.news.h?`<div class="nw">${r.news.u?`<a href="${esc(r.news.u)}" target="_blank" rel="noopener">${esc(r.news.h)}</a>`:esc(r.news.h)}${r.news.src?` (${esc(r.news.src)})`:''}</div>`:'';
 return`<tr><td><b>${esc(r.s)}</b></td><td class="r">${pc(r.g)}</td><td class="r num">${usd(r.dv)}</td><td>${r.th.length?'<b>':''}${esc(tag||'–')}${r.th.length?'</b>':''}${nw}</td></tr>`}).join('')}

function render(){const h=host();if(!h)return;
 if(!D||!D.day||D.day<last){h.hidden=true;return}h.hidden=false;   /* a premarket from before the last close is no use any more */
 const now=Date.now(),today=nyDay(now)===D.day,m=nyMin(now);
 const live=today&&m<9*60+30,wd=new Date(now).toLocaleDateString('en-US',{timeZone:'America/New_York',weekday:'short'});
 const status=live?`Premarket now · ${dayName(D.day)}`:today?`Today's premarket · ${dayName(D.day)} (market open since 9:30)`:`Last premarket · ${dayName(D.day)}`;
 const want=userOpen==null?live:userOpen;h.dataset.auto=String(want);if(h.open!==want)h.open=want;
 const themeName={};for(const t of D.themes||[])themeName[t.k]=t.name;
 const idx=Object.entries(D.idx||{}).map(([k,v])=>`${k} ${pc(v)}`).join(' · ');
 const upto=D.upto?`prices up to <b>${tNY(D.upto)}</b> New York (${tLoc(D.upto)} your time), 15 min late`:'no premarket trades yet';
 const ts=D.themes||[];const shown=showAll?ts:[...ts.filter(t=>t.avg>0).slice(0,8),...ts.filter(t=>t.avg<0).slice(-4)].filter((t,i,a)=>a.indexOf(t)===i);
 const list=side==='up'?D.up:D.dn;
 h.innerHTML=`<summary><h2>${status}</h2><span class="small mute">${idx}</span></summary><div class="pmb">
 <p class="small mute" style="margin:0 0 10px">Move = latest premarket price against ${D.prevDay?dayName(D.prevDay):'the last'} close. ${upto[0].toUpperCase()+upto.slice(1)}. Updated ${ago(D.at)}${live?', next update in about 10 minutes':''}.${!today&&['Sat','Sun'].includes(wd)?' The next scan starts Monday at 4:15 AM New York.':''}</p>
 <div class="pmg"><div><h3>Themes moving before the open</h3><div class="small mute" style="margin-bottom:4px">Average move of the theme's stocks that traded. Click a theme to see every stock.</div>
 ${shown.map(themeRow).join('')||'<p class="small mute">No theme stocks have traded yet.</p>'}
 ${ts.length>shown.length||showAll?`<button class="more" type="button" data-all="1">${showAll?'Show fewer themes':`Show all ${ts.length} themes`}</button>`:''}</div>
 <div><h3>Biggest gaps, all liquid stocks</h3><div class="small mute" style="margin-bottom:6px">At least $1M traded before the open. Bold = in one of your themes.</div>
 <div class="tabs"><button type="button" data-side="up" aria-pressed="${side==='up'}">Gapping up (${(D.up||[]).length})</button><button type="button" data-side="dn" aria-pressed="${side==='dn'}">Gapping down (${(D.dn||[]).length})</button></div>
 ${list&&list.length?`<table><tr><th>Stock</th><th class="r">Move</th><th class="r">Traded</th><th>Theme or industry, news</th></tr>${stockRows(list,themeName)}</table>`:'<p class="small mute">None yet.</p>'}</div></div></div>`}

async function load(){try{const r=await fetch('data/live/pre.json?t='+Math.floor(Date.now()/30000),{cache:'no-store'});if(!r.ok)return;const d=await r.json();
 const t=await fetch('data/live/today.json',{cache:'no-cache'}).then(r=>r.ok?r.json():null).catch(()=>null);if(t&&/^\d{4}-\d\d-\d\d$/.test(t.asof))last=t.asof;
 const k=String(d.at)+d.day+last;if(k!==lastKey){lastKey=k;D=d;render()}}catch(e){}}
const start=()=>{load();setInterval(load,60e3);setInterval(()=>{if(D)render()},5*60e3)};
document.readyState==='loading'?document.addEventListener('DOMContentLoaded',start):start();
})();
