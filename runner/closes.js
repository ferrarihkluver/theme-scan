/* The day's closing prices of about 2,000 stocks and the main ETFs, for the reader's own trades: the Google script
   (google/v8-signal-gmail.gs) compares them with the stops he sent it. This file is the same for everyone; whose trades
   they are stays in the Google project.
     node runner/closes.js      once per trading day, after the close; writes data/live/px.json
   {v,at,day,prev,s:{AAPL:[close, close of prev, lowest price of the last 3 days, 50 EMA]}}   adjusted for splits */
'use strict';
const fs=require('fs'),path=require('path');
const {ny,session}=require('./market');
const {ROOT,DAY,readJson,scan}=require('./daily');
const {bars}=require('./score');
const {stocks}=require('./earnings');

const OUT=path.join(ROOT,'data','live','px.json');
const KEY=process.env.ALPACA_KEY_ID||'',SEC=process.env.ALPACA_SECRET_KEY||'';
const NOW=+process.env.LOOP_NOW||(process.env.FAKE_NOW?Date.parse(process.env.FAKE_NOW):Date.now());
const BACK=225;      /* calendar days, about 155 trading days: enough for a steady 50 EMA */
const ETF=('SPY QQQ IWM DIA VOO VTI RSP TQQQ SQQQ UPRO SPXL SPXU TNA SOXL SOXS SMH SOXX XLK XLF XLE XLV XLI XLY XLP XLU XLB XLRE XLC XBI IBB ARKK ARKG ARKW ARKX '+
 'IGV CIBR HACK BOTZ ROBO QTUM AIQ ITA XAR JETS KRE KBE XHB ITB XRT XOP OIH URA URNM NLR TAN ICLN LIT REMX COPX XME SLX GDX GDXJ SIL GLD SLV USO UNG TLT IEF SHY SGOV BIL HYG '+
 'KWEB FXI MCHI EEM EWY EWJ EWT INDA EFA IBIT FBTC ETHA BITO NVDL TSLL UVXY VXX SVXY').split(' ');
const log=m=>console.log('Closing prices: '+m);
const r2=x=>Math.round(x*100)/100;

function row(b,cal){const day=cal[cal.length-1],prev=cal[cal.length-2],k=[...b.keys()].sort(),x=b.get(day);if(!x)return null;
 let e=null,s=0;k.forEach((d,i)=>{const c=b.get(d).c;if(i<50){s+=c;if(i===49)e=s/50}else e+=(c-e)*2/51});
 const p=b.get(prev);return[r2(x.c),p?r2(p.c):null,r2(Math.min(...k.slice(-3).map(d=>b.get(d).l>0?b.get(d).l:b.get(d).c))),e==null?null:r2(e)]}

async function main(){
 const {exp}=scan(),old=readJson(OUT)||{};
 if(!exp||!DAY.test(exp.asof||'')){log('no scan to read.');return}
 if(old.day>=exp.asof){log('already written.');return}
 const t=ny(NOW),s=await session(exp.asof,KEY,SEC),close=s?s.close:960;
 if(!(t.day>exp.asof||t.min>=close+17)){log('waits for the final prices.');return}
 if(!KEY||!SEC){log('::warning::no Alpaca key.');return}
 const syms=[...new Set([...ETF,...stocks()])],from=new Date(Date.parse(exp.asof)-BACK*864e5).toISOString().slice(0,10);
 const B=await bars(syms,from,exp.asof),cal=[...(B.SPY||new Map()).keys()].filter(d=>d<=exp.asof).sort();
 if(cal[cal.length-1]!==exp.asof){log('::warning::the prices of the last close are not there yet.');return}
 const o={};for(const k of Object.keys(B).sort()){for(const d of B[k].keys())if(d>exp.asof)B[k].delete(d);const r=row(B[k],cal);if(r)o[k]=r}
 const n=Object.keys(o).length;if(n<syms.length*.8){log(`::warning::only ${n} of ${syms.length} stocks have a price for ${exp.asof}; trying again at the next update.`);return}
 fs.mkdirSync(path.dirname(OUT),{recursive:true});fs.writeFileSync(OUT,JSON.stringify({v:1,at:NOW,day:exp.asof,prev:cal[cal.length-2],s:o}));
 log(`${n} of ${syms.length} stocks for ${exp.asof}.`)}
module.exports={row};
if(require.main===module)main().catch(e=>{console.log('::error::Closing prices: '+String(e&&e.stack||e).slice(0,600));process.exitCode=1});
