/* The live score: every signal the scanner gives, written down on the day it fires, and what happened next.
     node runner/score.js      runs after the close, after runner/daily.js; writes data/auto/score.json
   A signal is written once, with the stocks its theme had that day, and never changed or removed afterwards, so the score
   has no hindsight (the page's 2015 to 2026 test does: its theme lists were picked in 2026).
     sig   new burst signal            the same rules as the morning email (runner/daily.js)
     new   new theme found by the radar
     up    a theme turned Rising
   Result: buy the theme's liquid stocks ($50M+ a day), equal money in each, at the NEXT day's open, and hold to the close
   of the 5th, 20th and 60th trading day. "ld" is the same for the 3 leaders the scanner named, "spy" for SPY.
   Prices are Alpaca's daily bars, adjusted for splits. After day 60 a signal is finished and not read again.
   The list starts with the signals of December 14 to 24, 2026, worked out from the closing data the site saved on those days. */
'use strict';
const fs=require('fs'),path=require('path');
const {ny,session}=require('./market');
const {ROOT,DAY,readJson,build,known,scan}=require('./daily');

const OUT=path.join(ROOT,'data','auto','score.json');
const KEY=process.env.ALPACA_KEY_ID||'',SEC=process.env.ALPACA_SECRET_KEY||'';
const BASE=process.env.ALPACA_DATA_URL||'https://data.alpaca.markets';
const NOW=+process.env.LOOP_NOW||(process.env.FAKE_NOW?Date.parse(process.env.FAKE_NOW):Date.now());
const DAYS=[5,20,60],AGAIN=20,KEEP=1000;    /* the same theme and kind counts again after 20 trading days (28 calendar days) */
const log=m=>console.log('Live score: '+m);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const gap=(a,b)=>(Date.parse(b)-Date.parse(a))/864e5;
const toAp=s=>s.replace('-','.'),fromAp=s=>s.replace('.','-');
const r1=x=>Math.round(x*10)/10;

/* today's signals, with the stocks and leaders of that day */
function events(exp,R){const liquid=t=>(exp.th[t.k][15]||[]).filter(m=>m[2]>=50).map(m=>m[0]),e=(t,kind)=>({d:exp.asof,k:t.k,n:t.n,t:kind,...(t.g?{g:t.g}:{}),m:liquid(t),l:t.top});
 return[...R.sigs.map(t=>e(t,'sig')),...R.fresh.map(t=>e(t,'new')),...R.ups.filter(x=>x.t.stage==='core'&&x.was!=='crowded').map(x=>e(x.t,'up'))].filter(x=>x.m.length)}
/* one signal a day for a theme; the same kind again only after 20 trading days */
function record(list,add){let n=0;for(const x of add){if(list.some(o=>o.k===x.k&&(o.d===x.d||(o.t===x.t&&gap(o.d,x.d)<AGAIN*1.4))))continue;list.push(x);n++}return n}

async function bars(syms,start,end){const acc={},chunks=[];for(let i=0;i<syms.length;i+=200)chunks.push(syms.slice(i,i+200));
 while(chunks.length){const ch=chunks.shift(),tmp={};let tok=null,bad=0;
  for(let pg=0;pg<100;pg++){let r=null;
   for(let i=0;;i++){try{r=await fetch(`${BASE}/v2/stocks/bars?symbols=${ch.map(s=>encodeURIComponent(toAp(s))).join(',')}&timeframe=1Day&start=${start}&end=${end}&limit=10000&adjustment=split&feed=sip${tok?'&page_token='+encodeURIComponent(tok):''}`,
      {headers:{'APCA-API-KEY-ID':KEY,'APCA-API-SECRET-KEY':SEC},signal:AbortSignal.timeout(30e3)})}catch(e){r=null;if(i>=2)throw new Error('Alpaca could not be reached: '+e.message)}
     if(r&&(r.ok||r.status===400||r.status===422))break;if(i>=2)throw new Error(`Alpaca answered HTTP ${r?r.status:'?'}`);await sleep(process.env.ALPACA_DATA_URL?0:8000*(i+1))}
   if(!r.ok){bad=1;break}                      /* a stock Alpaca no longer knows: split the group to find it */
   const j=await r.json(),b=(j&&j.bars)||{};for(const k in b)if(Array.isArray(b[k]))(tmp[fromAp(k)]=tmp[fromAp(k)]||[]).push(...b[k]);
   tok=(j&&j.next_page_token)||null;if(!tok)break}
  if(bad){if(ch.length>1){const h=Math.ceil(ch.length/2);chunks.unshift(ch.slice(0,h),ch.slice(h))}continue}
  Object.assign(acc,tmp)}
 const out={};for(const s in acc){const m=new Map();for(const x of acc[s]){const d=String(x.t).slice(0,10);if(DAY.test(d)&&x.o>0&&x.c>0)m.set(d,x)}out[s]=m}
 return out}

/* fill in the results that the prices up to today allow */
function results(list,B){const cal=[...(B.SPY||new Map()).keys()].sort();let n=0;
 for(const x of list){if(x.end)continue;const i0=cal.findIndex(d=>d>x.d);if(i0<0)continue;
  const ret=(syms,i)=>{const v=[];for(const s of syms){const b=B[s];if(!b)continue;const o=b.get(cal[i0]);if(!o)continue;
    let c=null;for(let j=i;j>=i0&&!c;j--)c=b.get(cal[j]);v.push(c.c/o.o-1)}   /* a stock that stops trading keeps its last price */
   return v.length?r1(v.reduce((a,b)=>a+b,0)/v.length*100):null};
  const at=i=>[ret(x.m,i),ret(x.l,i),ret(['SPY'],i)],last=cal.length-1;
  x.r=x.r||{};for(const h of DAYS){const i=i0+h-1;if(i<=last){x.r[h]=at(i);n++}}
  if(last>=i0+59){x.end=1;delete x.now}else x.now=[last-i0+1,...at(last)]}
 return n}

/* per kind and horizon: how many, how many beat SPY, the middle result against SPY */
function summary(list){const med=a=>{a=a.slice().sort((x,y)=>x-y);const h=a.length>>1;return a.length?r1(a.length%2?a[h]:(a[h-1]+a[h])/2):null},o={};
 for(const t of ['all','sig','new','up','A','B','C']){const L=list.filter(x=>t==='all'||x.t===t||x.g===t),s={n:L.length};
  for(const h of DAYS){const R=L.map(x=>x.r&&x.r[h]).filter(r=>r&&r[0]!=null&&r[2]!=null),L3=R.filter(r=>r[1]!=null);
   if(R.length)s[h]={n:R.length,win:R.filter(r=>r[0]>r[2]).length,med:med(R.map(r=>r[0]-r[2])),up:R.filter(r=>r[0]>0).length,ld:med(L3.map(r=>r[1]-r[2]))}}
  o[t]=s}
 return o}

async function main(){
 const {snap,exp}=scan(),old=readJson(OUT)||{},before=JSON.stringify(old);let list=Array.isArray(old.list)?old.list:[];const K=known();
 if(!exp||!DAY.test(exp.asof||'')||!exp.th){log('no scan to read.');return}
 const at=ny(+snap.at),t=ny(NOW),s=await session(exp.asof,KEY,SEC),close=s?s.close:960;
 if(at.day===exp.asof&&at.min<close){log('waits for the close.');return}
 const mail=readJson(path.join(ROOT,'data','mail','daily.json'))||{};let add=0;
 /* on the day itself the list follows the last updates after the close, like the morning email; from then on it is fixed */
 if(mail.day===exp.asof&&mail.prev&&(!(old.day>=exp.asof)||(old.day===exp.asof&&t.day===exp.asof))){list=list.filter(x=>x.d!==exp.asof);add=record(list,events(exp,build(exp,mail.prev,K)))}
 const day=mail.day===exp.asof&&!(old.day>exp.asof)?exp.asof:old.day||'';
 /* the day's bar is final about 15 minutes after the close (Alpaca's free plan is that late) */
 const open=list.filter(x=>!x.end),ready=t.day>exp.asof||t.min>=close+17;let priced=old.priced||'';
 if(ready&&KEY&&SEC&&open.length&&priced<exp.asof){
  const from=open.reduce((a,x)=>x.d<a?x.d:a,exp.asof),B=await bars([...new Set(['SPY',...open.flatMap(x=>[...x.m,...x.l])])],from,exp.asof);
  if(B.SPY&&B.SPY.has(exp.asof)){for(const k in B)for(const d of B[k].keys())if(d>exp.asof)B[k].delete(d);results(list,B);priced=exp.asof}
  else log('::warning::the prices of the last close are not there yet.')}
 for(const x of list){const n=K.name(x.k);if(n)x.n=n}   /* a new theme's first name is often only its industry; the notes give it a better one */
 const out={v:1,from:(list[0]&&list[0].d)||exp.asof,day,priced,sum:summary(list),list:list.slice(-KEEP)};
 if(JSON.stringify(out)===before){log('no change.');return}
 fs.mkdirSync(path.dirname(OUT),{recursive:true});fs.writeFileSync(OUT,JSON.stringify(out));
 log(`${add} new, ${list.length} signals since ${out.from}, results through ${priced||'none yet'}.`)}
module.exports={events,record,results,summary,bars};   /* runner/closes.js uses bars */
if(require.main===module)main().catch(e=>{console.log('::error::Live score: '+String(e&&e.stack||e).slice(0,600));process.exitCode=1});
