/* Earnings dates for the leader table: Nasdaq's public earnings calendar, one page per weekday, 60 days ahead.
     node runner/earnings.js      writes data/live/earn.json, once per New York day (again after 2 hours if days are missing)
   {v,at,day,upto,days:{"2027-01-28":"AAPL.a,CAT.p,XYZ.n"}}  .a after the close, .p before the open, .n no time given yet
   (Nasdaq's own estimate, the date can still move). Only the scanner's stocks are kept, and the last 7 days stay so the
   page can say that a stock has just reported. If Nasdaq can't be reached, the dates read before stay. */
'use strict';
const fs=require('fs'),path=require('path');
const {ny}=require('./market');
const {ROOT,DAY,readJson,scan}=require('./daily');

const OUT=path.join(ROOT,'data','live','earn.json');
const BASE=(process.env.NASDAQ_URL||'https://api.nasdaq.com').replace(/\/+$/,'');
const NOW=+process.env.LOOP_NOW||(process.env.FAKE_NOW?Date.parse(process.env.FAKE_NOW):Date.now());
const AHEAD=60,BACK=7,PAUSE=process.env.NASDAQ_URL?0:250;
const UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const log=m=>console.log('Earnings dates: '+m);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const add=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*864e5).toISOString().slice(0,10);
const TIME={'time-after-hours':'a','time-pre-market':'p'};

/* every stock the scanner can show: the liquid-stock list in the page, and the themes' own stocks */
function stocks(){const out=new Set(),m=/<script[^>]*id="d-uni"[^>]*>([\s\S]*?)<\/script>/.exec(fs.readFileSync(path.join(ROOT,'index.html'),'utf8'));
 try{for(const x of String(JSON.parse(m[1]).s||'').split(',')){const i=x.lastIndexOf('.');if(i>0)out.add(x.slice(0,i))}}catch(e){}
 const {exp}=scan();for(const k in(exp&&exp.th)||{})for(const r of exp.th[k][15]||[])out.add(r[0]);
 return out}

async function page(day){for(let i=0;;i++){
 try{const r=await fetch(`${BASE}/api/calendar/earnings?date=${day}`,{headers:{'user-agent':UA,accept:'application/json, text/plain, */*','accept-language':'en-US,en;q=0.9'},signal:AbortSignal.timeout(20e3)});
  if(!r.ok)throw new Error(`HTTP ${r.status}`);const j=await r.json();if(!j||!j.status||j.status.rCode!==200)throw new Error('no calendar in the answer');
  return((j.data&&j.data.rows)||[]).filter(x=>x&&typeof x.symbol==='string').map(x=>[x.symbol.trim().toUpperCase().replace(/[./]/g,'-'),TIME[x.time]||'n'])}
 catch(e){if(i)throw e;await sleep(PAUSE*8)}}}

async function main(){
 const today=ny(NOW).day,old=readJson(OUT)||{},had=old.days&&typeof old.days==='object'?old.days:{};
 if(old.day===today&&(!old.miss||NOW-old.at<2*3600e3)){log('already read today.');return}
 const mine=stocks(),days={};let miss=0,run=0,n=0;
 for(const d in had)if(DAY.test(d)&&d>=add(today,-BACK)&&d<today)days[d]=had[d];
 for(let i=0;i<=AHEAD;i++){const d=add(today,i),wd=new Date(d+'T12:00:00Z').getUTCDay();if(wd===0||wd===6)continue;
  try{if(run>=3)throw new Error('skipped');const rows=(await page(d)).filter(([s])=>mine.has(s));run=0;
   if(rows.length)days[d]=[...new Map(rows)].map(([s,t])=>`${s}.${t}`).sort().join(',');n+=rows.length;await sleep(PAUSE)}
  catch(e){run++;miss++;if(had[d])days[d]=had[d];if(run<=3&&e.message!=='skipped')log(`${d}: ${e.message}`)}}
 if(miss&&!n&&!Object.keys(had).length){log('::warning::Nasdaq gave no dates; the table shows none for now.');return}
 fs.mkdirSync(path.dirname(OUT),{recursive:true});fs.writeFileSync(OUT,JSON.stringify({v:1,at:NOW,day:today,upto:add(today,AHEAD),...(miss?{miss}:{}),days}));
 log(`${n} dates for the scanner's stocks through ${add(today,AHEAD)}${miss?`, ${miss} days could not be read (their earlier dates stay)`:''}.`)}

/* the next (or latest) report of each stock: {AAPL:{d:'2027-01-28',t:'a'}} */
function dates(today){const E=readJson(OUT)||{},o={};for(const d of Object.keys(E.days||{}).sort())if(d>=today)for(const x of String(E.days[d]).split(',')){const i=x.lastIndexOf('.'),s=x.slice(0,i);if(!o[s])o[s]={d,t:x.slice(i+1)}}
 return o}
module.exports={dates,stocks};   /* runner/closes.js uses stocks */
if(require.main===module)main().catch(e=>{console.log('::error::Earnings dates: '+String(e&&e.stack||e).slice(0,600));process.exitCode=1});
