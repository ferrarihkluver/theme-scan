/* Premarket scan for the Theme scanner website.
   Runs in GitHub Actions from 4:00 to 9:50 AM New York on weekdays (Alpaca's free plan is 15 minutes late,
   so the last run still sees trades up to 9:30). Compares each stock's latest premarket price with the
   previous close, groups the moves by theme and writes data/live/pre.json for the page.
   Plain Node 20, no browser: daily bars, 5-minute bars and news from Alpaca. */
const fs=require('fs'),path=require('path');

const ROOT=path.resolve(__dirname,'..');
const OUT=path.join(ROOT,'data','live','pre.json');
const KEY=process.env.ALPACA_KEY_ID||'',SEC=process.env.ALPACA_SECRET_KEY||'';
const FORCE=process.env.FORCE_RUN==='true';
const BASE=process.env.ALPACA_DATA_URL||'https://data.alpaca.markets';
const NOW=process.env.FAKE_NOW?Date.parse(process.env.FAKE_NOW):Date.now();
/* the 11 S&P 500 sectors, by their ETFs */
const SECTORS=['XLK','XLC','XLY','XLP','XLV','XLF','XLI','XLE','XLB','XLU','XLRE'];
const SYMOK=/^[A-Z][A-Z0-9.\-]{0,9}$/;

function out(k,v){if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,`${k}=${v}\n`)}
/* New York date, weekday, minute of day and UTC offset ("-05:00") at a given moment */
function ny(ms){const f=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'numeric',minute:'numeric',hourCycle:'h23',timeZoneName:'shortOffset'});
 const p=Object.fromEntries(f.formatToParts(new Date(ms)).map(x=>[x.type,x.value]));
 const m=/GMT([+-])(\d+)(?::(\d+))?/.exec(p.timeZoneName)||['','-','5'];
 const off=`${m[1]}${String(m[2]).padStart(2,'0')}:${m[3]||'00'}`;
 return{day:`${p.year}-${p.month}-${p.day}`,wd:p.weekday,min:(+p.hour)*60+(+p.minute),off}}
const at=(day,hm,off)=>Date.parse(`${day}T${hm}:00${off}`);
const toAp=s=>s.replace('-','.'),fromAp=s=>s.replace('.','-');
const r1=x=>Math.round(x*10)/10,r2=x=>Math.round(x*100)/100;

let requests=0;
async function get(url){for(let tryN=0;;tryN++){requests++;
 let r;try{r=await fetch(url,{headers:{'APCA-API-KEY-ID':KEY,'APCA-API-SECRET-KEY':SEC}})}catch(e){if(tryN<3){await sleep(3000*(tryN+1));continue}
  const c=e&&e.cause;throw new Error(`Alpaca could not be reached: ${e&&e.message||e}${c?` (${[c.code,c.message].filter(Boolean).join(': ')})`:''}`)}
 if(r.status===200)return r.json();
 if(r.status===429&&tryN<4){await sleep(15000*(tryN+1));continue}
 if(r.status>=500&&tryN<3){await sleep(5000);continue}
 const b=(await r.text().catch(()=>'')).replace(/\s+/g,' ').slice(0,160);
 const e=new Error(`Alpaca answered HTTP ${r.status}${b?': '+b:''}`);e.status=r.status;throw e}}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

/* bars for many stocks, 200 a request, every page; a symbol Alpaca does not know is dropped by splitting the group */
async function bars(syms,tf,start,end){const acc={},chunks=[];for(let i=0;i<syms.length;i+=200)chunks.push(syms.slice(i,i+200));
 while(chunks.length){const ch=chunks.shift();let tok=null,pg=0;const tmp={};
  try{do{const url=`${BASE}/v2/stocks/bars?symbols=${ch.map(s=>encodeURIComponent(toAp(s))).join(',')}&timeframe=${tf}&start=${encodeURIComponent(start)}${end?'&end='+encodeURIComponent(end):''}&limit=10000&adjustment=split&feed=sip${tok?'&page_token='+encodeURIComponent(tok):''}`;
    const j=await get(url);const b=j&&j.bars&&typeof j.bars==='object'?j.bars:{};
    for(const k in b)if(Array.isArray(b[k]))(tmp[fromAp(k)]=tmp[fromAp(k)]||[]).push(...b[k]);
    tok=j&&j.next_page_token||null;pg++}while(tok&&pg<100)}
  catch(e){if(e.status!==400&&e.status!==422)throw e;if(ch.length===1)continue;const h=Math.ceil(ch.length/2);chunks.unshift(ch.slice(0,h),ch.slice(h));continue}
  Object.assign(acc,tmp)}
 return acc}

/* the page's own lists: theme names, hidden themes and the liquid-stock universe with industries */
function pageLists(){const h=fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
 const js=id=>{const m=new RegExp(`<script[^>]*id="${id}"[^>]*>([\\s\\S]*?)</script>`).exec(h);try{return m?JSON.parse(m[1]):null}catch(e){return null}};
 const meta=js('d-meta')||{},uni=js('d-uni')||{inds:[],s:''};
 const hm=/const HIDE=new Set\(\[([^\]]*)\]\)/.exec(h);
 const hide=new Set(hm?hm[1].split(',').map(s=>s.trim().replace(/^'|'$/g,'')):['ai_chips','ai_software','cloud','covid','reopening','semis_old']);
 const ind={};for(const x of String(uni.s||'').split(',')){const i=x.lastIndexOf('.');if(i>0)ind[x.slice(0,i)]=uni.inds[+x.slice(i+1)]||''}
 return{meta,hide,ind}}

function readJson(f){try{return JSON.parse(fs.readFileSync(f,'utf8'))}catch(e){return null}}

(async()=>{
 const t=ny(NOW);
 const weekday=!['Sat','Sun'].includes(t.wd);
 const inWindow=weekday&&t.min>=4*60+10&&t.min<=9*60+50;
 if(!inWindow&&!FORCE){console.log(`Not premarket in New York now (${t.wd} ${Math.floor(t.min/60)}:${String(t.min%60).padStart(2,'0')}), nothing to do.`);out('ran','false');return}
 if(!KEY||!SEC){console.log('::error::Add the ALPACA_KEY_ID and ALPACA_SECRET_KEY secrets in the repository settings first.');process.exitCode=1;return}

 /* themes and their stocks from the latest scanner snapshot (stage too), auto themes from data/auto/list.json */
 const {meta,hide,ind}=pageLists();
 const snap=readJson(path.join(ROOT,'data','live','snap.json'));let exp={};try{exp=JSON.parse(snap.exp)}catch(e){}
 const th=exp.th||{};
 let auto=[];try{auto=JSON.parse(readJson(path.join(ROOT,'data','auto','list.json')).d)}catch(e){}
 const autoName={};for(const a of auto)if(a&&a.k&&!a.off)autoName[a.k]=a.nm||a.name;
 const skip=new Set(auto.filter(a=>a&&(a.mix||a.into)).map(a=>a.k));   /* not themes of their own (runner/tidy.js) */
 /* the names the catalyst notes gave new themes (data/auto/story.json), as the page shows them */
 try{const st=JSON.parse(readJson(path.join(ROOT,'data','auto','story.json')).d)||{};for(const k in autoName)if(!(auto.find(a=>a.k===k)||{}).nm&&st[k]&&typeof st[k].name==='string'&&st[k].name.trim())autoName[k]=st[k].name.trim().slice(0,60)}catch(e){}
 const themes=[];
 for(const k in th){if(hide.has(k)||skip.has(k))continue;const r=th[k];if(!Array.isArray(r))continue;
  const stage=r[0];if(stage==='thin')continue;
  const syms=(Array.isArray(r[15])?r[15]:[]).map(m=>m&&m[0]).filter(s=>typeof s==='string'&&SYMOK.test(s));
  if(syms.length<2)continue;
  const name=(meta[k]&&meta[k].name)||autoName[k]||(auto.find(a=>a.k===k)||{}).name;if(!name)continue;
  themes.push({k,name,stage,auto:!meta[k],etf:meta[k]&&meta[k].etf||null,syms})}
 const all=[...new Set([...Object.keys(ind),...themes.flatMap(x=>x.syms),...themes.map(x=>x.etf).filter(Boolean),'SPY','QQQ','IWM',...SECTORS])].filter(s=>SYMOK.test(s)).sort();
 console.log(`${themes.length} themes, ${all.length} stocks to check.`);

 /* previous close and 20-day average volume */
 const open=at(t.day,'04:00',t.off),bell=at(t.day,'09:30',t.off);
 const daily=await bars(all,'1Day',new Date(NOW-40*864e5).toISOString().slice(0,10));
 const prev={};
 for(const s in daily){const b=daily[s].filter(x=>String(x.t).slice(0,10)<t.day);if(!b.length)continue;
  const last=b[b.length-1],v20=b.slice(-20);prev[s]={c:last.c,d:String(last.t).slice(0,10),av:v20.reduce((a,x)=>a+x.v,0)/v20.length}}

 /* 5-minute bars since 4:00 AM, only the ones before the 9:30 open */
 /* the free plan refuses trades from the last 15 minutes, so stop 16 minutes ago */
 const end=Math.min(bell,NOW-16*60e3);
 const m5=end>open?await bars(all,'5Min',new Date(open).toISOString(),new Date(end).toISOString()):{};
 const st={};let upto=0;
 for(const s in m5){const p=prev[s];if(!p||!(p.c>0))continue;
  const b=m5[s].filter(x=>{const ms=Date.parse(x.t);return ms>=open&&ms<bell}).sort((a,c)=>Date.parse(a.t)-Date.parse(c.t));if(!b.length)continue;
  const last=b[b.length-1];upto=Math.max(upto,Date.parse(last.t)+5*60e3);
  const vol=b.reduce((a,x)=>a+x.v,0),dv=b.reduce((a,x)=>a+x.v*(x.vw||x.c),0);
  st[s]={g:r1((last.c/p.c-1)*100),px:r2(last.c),dv:Math.round(dv),rv:p.av>0?r1(vol/p.av*100):null,hi:r1((Math.max(...b.map(x=>x.h))/p.c-1)*100),lo:r1((Math.min(...b.map(x=>x.l))/p.c-1)*100),n:b.length}}
 upto=Math.min(upto,bell);

 /* themes: average move of the stocks that traded, ranked by that */
 const tout=[];
 for(const x of themes){const m=x.syms.filter(s=>st[s]).map(s=>[s,st[s].g,st[s].dv,st[s].px,st[s].rv]).sort((a,b)=>b[1]-a[1]);
  if(!m.length)continue;const gs=m.map(r=>r[1]).sort((a,b)=>a-b);
  const avg=r1(gs.reduce((a,v)=>a+v,0)/gs.length),med=r1(gs.length%2?gs[(gs.length-1)/2]:(gs[gs.length/2-1]+gs[gs.length/2])/2);
  tout.push({k:x.k,name:x.name,stage:x.stage,auto:x.auto,etf:x.etf,etfg:x.etf&&st[x.etf]?st[x.etf].g:null,avg,med,
   up:m.filter(r=>r[1]>=1).length,dn:m.filter(r=>r[1]<=-1).length,n:x.syms.length,traded:m.length,dv:m.reduce((a,r)=>a+r[2],0),m})}
 tout.sort((a,b)=>b.avg-a.avg);

 /* biggest movers among all liquid stocks: at least $1M traded before the open */
 const themeOf={};for(const x of themes)for(const s of x.syms)(themeOf[s]=themeOf[s]||[]).push(x.k);
 const liquid=Object.keys(st).filter(s=>st[s].dv>=1e6&&!['SPY','QQQ','IWM',...SECTORS].includes(s));
 const row=s=>({s,g:st[s].g,px:st[s].px,dv:st[s].dv,rv:st[s].rv,hi:st[s].hi,lo:st[s].lo,ind:ind[s]||'',th:themeOf[s]||[]});
 const up=liquid.filter(s=>st[s].g>=2).sort((a,b)=>st[b].g-st[a].g).slice(0,30).map(row);
 const dn=liquid.filter(s=>st[s].g<=-2).sort((a,b)=>st[a].g-st[b].g).slice(0,20).map(row);

 /* news since yesterday's close for the movers, newest first */
 const movers=[...up,...dn].map(r=>r.s);
 if(movers.length){const since=new Date(at(prev.SPY?prev.SPY.d:t.day,'16:00',t.off)).toISOString();
  try{let tok=null,pg=0;const seen={};
   do{const j=await get(`${BASE}/v1beta1/news?symbols=${movers.map(s=>encodeURIComponent(toAp(s))).join(',')}&start=${encodeURIComponent(since)}&limit=50&sort=desc${tok?'&page_token='+encodeURIComponent(tok):''}`);
    for(const n of (j&&j.news)||[])for(const s0 of n.symbols||[]){const s=fromAp(s0);if(movers.includes(s)&&!seen[s])seen[s]={h:String(n.headline||'').slice(0,200),u:/^https:\/\//.test(n.url||'')?n.url:'',t:Date.parse(n.created_at)||0,src:String(n.source||'')}}
    tok=j&&j.next_page_token||null;pg++}while(tok&&pg<4);
   for(const r of [...up,...dn])if(seen[r.s])r.news=seen[r.s]}catch(e){console.log('News skipped: '+e.message)}}

 const idx={};for(const s of ['SPY','QQQ','IWM'])if(st[s])idx[s]=st[s].g;
 const sec={};for(const s of SECTORS)if(st[s])sec[s]=st[s].g;
 const doc={v:1,at:NOW,day:t.day,prevDay:prev.SPY?prev.SPY.d:null,upto:upto||null,src:'alpaca',idx,sec,themes:tout,up,dn,checked:Object.keys(st).length,requests};
 fs.mkdirSync(path.dirname(OUT),{recursive:true});
 /* keep the morning's last premarket picture once the open has passed */
 const old=readJson(OUT);
 if(old&&old.upto&&(!doc.upto||(old.day===t.day&&doc.upto<old.upto))){console.log('Nothing newer than the saved premarket scan.');out('ran','true');return}
 fs.writeFileSync(OUT,JSON.stringify(doc));
 console.log(`Premarket scan saved: ${Object.keys(st).length} stocks traded, up to ${upto?new Date(upto).toISOString():'none'}, ${requests} Alpaca requests.`);
 out('ran','true');
})().catch(e=>{console.log('::error::'+String(e&&e.stack||e).slice(0,800));process.exitCode=1});
