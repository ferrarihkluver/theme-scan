/* "What's new today": the box at the top of the Scanner tab (drawn by today.js in the site's root).
     node runner/today.js      writes data/live/today.json
   Runs after the emails' scripts in both jobs, with the same rules as the two emails (runner/daily.js, runner/premail.js):
     premarket job   8:00 AM New York until the open: what changed at the last close, and this morning's news
     refresh job     from the open: what changed since the last close, live; after the close: what the day changed
   The news of the email before the open is carried on, and read again about every 2 hours during the session and once
   after the close. Those extra reads ask Gemini's Lite model first: the bigger one has about 20 free requests a day,
   and the catalyst notes and the email need them. */
'use strict';
const fs=require('fs'),path=require('path');
const {ny,session}=require('./market');
const {ROOT,DAY,LIVE,readJson,readDoc,build,known,scan}=require('./daily');
const {NEWS_V,leaders,news,watch}=require('./premail');
const {dates}=require('./earnings');

const OUT=path.join(ROOT,'data','live','today.json');
const KEY=process.env.ALPACA_KEY_ID||'',SEC=process.env.ALPACA_SECRET_KEY||'';
const NOW=+process.env.LOOP_NOW||(process.env.FAKE_NOW?Date.parse(process.env.FAKE_NOW):Date.now());
const JOB=process.env.LOOP_JOB||'';                      /* set by runner/loop.js: each job writes only in its own hours */
const AGAIN=110*60e3,RETRY=25*60e3,IDLE=6*3600e3;
const log=m=>console.log('What\'s new today: '+m);

/* epoch ms of a New York clock time on a day */
const nyAt=(day,min)=>{for(const off of [4,5]){const ms=Date.parse(day+'T00:00:00Z')+(min+off*60)*60e3,t=ny(ms);if(t.day===day&&t.min===min)return ms}return NaN};
const closeOf=async day=>{const s=await session(day,KEY,SEC);return nyAt(day,s?s.close:960)};
/* leaders of the running themes that report within a week */
function soon(R,day){const E=dates(day),end=new Date(Date.parse(day+'T12:00:00Z')+7*864e5).toISOString().slice(0,10),out=new Map();
 for(const t of R.T.filter(x=>LIVE.has(x.stage)).sort((a,b)=>(b.rs20??-99)-(a.rs20??-99)))for(const s of t.top){const e=E[s];if(e&&e.d<=end&&!out.has(s))out.set(s,{s,d:e.d,t:e.t,k:t.k,n:t.n})}
 return[...out.values()].sort((a,b)=>a.d<b.d?-1:a.d>b.d?1:0).slice(0,12)}
const item=t=>({k:t.k,n:t.n,st:t.stage,rs:t.rs20,ld:t.lead,lq:t.liq,top:t.top});
/* the grade only where a signal starts: a new signal, a new theme, a theme that turned Rising */
const graded=t=>({...item(t),...(t.g?{g:t.g}:{})});

/* the news to show: what is already there, or a new read when that is old. When Gemini is down, the picks it made earlier
   today stay for up to 4 hours (better than plain headlines), and it is asked again about every 25 minutes. */
async function freshNews(have,{phase,close,since,R,pre}){
 const age=have?NOW-have.at:Infinity,wait=have&&have.tried&&NOW-have.tried<RETRY,old=!have||have.v!==NEWS_V||
  (phase==='live'?age>=AGAIN:have.at<close||(ny(NOW).day!==ny(close).day&&age>=IDLE))||(have.by==='headlines'&&!!process.env.GEMINI_API_KEY&&age>=RETRY);
 if(!old||wait)return have;
 const {follow,syms}=watch(R,pre),got=await news(since,follow,syms,{lite:true,when:phase==='live'?'read while the US stock market is open':'read after the US stock market closed'});
 if(!got||(got.by==='headlines'&&have&&have.by!=='headlines'&&age<4*3600e3))return have&&{...have,tried:NOW};
 return got}

async function main(){
 const {snap,exp}=scan(),t=ny(NOW);
 if(!exp||!DAY.test(exp.asof||'')||!exp.th||!exp.spy){log('no scan to report.');return}
 const s=await session(t.day,KEY,SEC),open=s?s.open:570,before=t.day>exp.asof&&s!==null&&!['Sat','Sun'].includes(t.wd)&&t.min<open;
 const mail=readJson(path.join(ROOT,'data','mail','daily.json'))||{},pm=readJson(path.join(ROOT,'data','mail','premarket.json'))||{};
 const pre=readJson(path.join(ROOT,'data','live','pre.json')),old=readJson(OUT)||{};
 if(before?JOB==='refresh':JOB==='premarket'){log('the other job writes it at this hour.');return}
 if(before&&pm.day!==t.day){log('waits for this morning\'s news.');return}
 if(DAY.test(mail.day||'')&&mail.day>exp.asof){log('the scan is older than the last email.');return}
 const at=ny(+snap.at),close=await closeOf(exp.asof),phase=before?'pre':at.day===exp.asof&&+snap.at<close?'live':'close';
 const prev=mail.day===exp.asof?mail.prev||null:mail.st?{day:mail.day,st:mail.st}:null;
 const K=known(),R=build(exp,prev,K),L=readDoc('lead');
 const was=old.led&&L&&old.led.day<L.asof?old.led:old.prevLed||null,lead=leaders(L,was,K.name);
 let nw=null;
 if(before)nw=pm.news||null;
 else{
  const have=[old.day===exp.asof?old.news:null,pm.day===exp.asof?pm.news:null].filter(n=>n&&Array.isArray(n.items)).sort((a,b)=>b.at-a.at)[0]||null;
  const since=t.day!==exp.asof?close:prev?await closeOf(prev.day):close-864e5;
  nw=await freshNews(have,{phase,close,since,R,pre})}
 const out={v:1,day:before?t.day:exp.asof,asof:exp.asof,since:prev?prev.day:'',phase,at:NOW,
  sigs:R.sigs.map(x=>({...graded(x),up:x.up})),fresh:R.fresh.map(graded),
  ups:R.ups.map(x=>({...(x.t.stage==='core'?graded:item)(x.t),was:x.was})),downs:R.downs.map(x=>({...item(x.t),was:x.was,fail:x.fail})),
  early:R.early.map(item),soon:soon(R,t.day),lead:lead?lead.rows.slice(0,5).map(r=>r.d):[],
  news:nw,led:lead&&lead.led,prevLed:was};
 const same=o=>JSON.stringify({...o,at:0});
 if(phase!=='live'&&same(out)===same(old)){log('no change.');return}
 fs.mkdirSync(path.dirname(OUT),{recursive:true});fs.writeFileSync(OUT,JSON.stringify(out));
 log(`written (${phase}, ${out.day}): ${out.sigs.length} signals, ${out.fresh.length} new themes, ${out.ups.length} up, ${out.downs.length} weaker, ${out.lead.length} new leaders, ${nw?`${nw.items.length} news items by ${nw.by}`:'no news'}.`)}
module.exports={freshNews};
if(require.main===module)main().catch(e=>{console.log('::error::What\'s new today: '+String(e&&e.stack||e).slice(0,600));process.exitCode=1});
