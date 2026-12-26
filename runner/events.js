/* Big US market dates (Fed rate decisions, inflation, jobs reports) for the two emails. The dates are in data/events.json,
   written by hand from the official schedules; today.js shows the same list on the page. */
'use strict';
const path=require('path');
const {ny}=require('./market');
const {ROOT,DAY,readJson}=require('./daily');

const NAME={jobs:'US jobs report',cpi:'Inflation report (CPI)',fed:'Fed rate decision'};
/* the moment of a New York wall-clock time */
const at=(d,t)=>[4,5].map(h=>Date.parse(`${d}T${t}:00Z`)+h*36e5).find(x=>{const n=ny(x);return n.day===d&&n.min===(+t.slice(0,2))*60+(+t.slice(3))});
const all=()=>((readJson(path.join(ROOT,'data','events.json'))||{}).list||[]).filter(e=>Array.isArray(e)&&DAY.test(e[0]||'')&&/^\d\d:\d\d$/.test(e[1]||'')&&NAME[e[2]])
 .map(([d,t,k,m])=>({d,k,at:at(d,t),n:NAME[k]+(m?` for ${m}`:'')})).filter(e=>e.at).sort((a,b)=>a.at-b.at);
const f=(ms,tz,o)=>new Date(ms).toLocaleString('en-US',{timeZone:tz,...o}),clock={hour:'numeric',minute:'2-digit'};
/* "8:30 AM New York (9:30 PM Hong Kong)", with the weekday when Hong Kong is already on the next day */
const time=ms=>{const [a,b]=['America/New_York','Asia/Hong_Kong'].map(z=>f(ms,z,{weekday:'short'}));return`${f(ms,'America/New_York',clock)} New York (${a===b?'':b+' '}${f(ms,'Asia/Hong_Kong',clock)} Hong Kong)`};
const when=ms=>`${f(ms,'America/New_York',{weekday:'short',month:'short',day:'numeric'})}, ${time(ms)}`;
/* the dates from New York day a up to n days later */
const within=(a,n)=>all().filter(e=>e.d>=a&&(Date.parse(e.d)-Date.parse(a))/864e5<=n);
module.exports={all,within,when,time};
