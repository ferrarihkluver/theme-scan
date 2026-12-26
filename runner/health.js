/* Daily check that the website's cloud jobs did their work, with a push or email when one did not.
   Runs in GitHub Actions after the US close. For the last trading day it checks:
     - Refresh prices: the scanner snapshot holds that day's closing prices (an update after 4:00 PM New York)
     - Premarket scan: a scan from that morning
     - v8 daily signal: the signal for that day
     - Catalyst notes: no new wave or theme waited more than 2 days for its note
     - Morning email: its text for that day is ready (runner/daily.js)
     - Email before the open: it was ready that morning, with news in it (runner/premail.js)
     - "What's new today" on the site: written after that day's close (runner/today.js)
   It writes data/health.json, re-starts a missed price refresh or v8 signal once (GitHub step outputs rerun_refresh /
   rerun_v8), and reports each problem once per day: on the main branch it sends an alert as a GitHub issue, which
   GitHub emails to the repository owner (runner/market.js; a run that the keeper starts belongs to GitHub's bot, so
   GitHub's own "Run failed" email would not reach the owner), and the check FAILS, so the run page shows what is wrong.
   When everything works again, the open alert issue is closed. If NTFY_TOPIC, GMAIL_* or TELEGRAM_* secrets exist, the
   same text also goes there, plus a one-line weekly summary on the week's last trading day.
   HEALTH_TEST=true sends a test alert and fails on purpose once, to check that the emails arrive. */
'use strict';
const fs=require('fs'),path=require('path');
const {notify,hasChannel}=require('./notify');
const {alert,clearAlerts}=require('./market');

const ROOT=path.resolve(__dirname,'..');
const OUT=path.join(ROOT,'data','health.json');
const KEY=process.env.ALPACA_KEY_ID||'',SEC=process.env.ALPACA_SECRET_KEY||'';
const NOW=process.env.FAKE_NOW?Date.parse(process.env.FAKE_NOW):Date.now();
const SITE=process.env.SITE_URL||'https://ferrarihkluver.github.io/theme-scan/';
const ACTIONS=process.env.ACTIONS_URL||'https://github.com/ferrarihkluver/theme-scan/actions';
const QUIET=process.env.HEALTH_WEEKLY==='off';
/* alerts as GitHub issues only on the main branch, with a token */
const ISSUES=!!(process.env.GH_TOKEN||process.env.GITHUB_TOKEN)&&(process.env.GITHUB_REF_NAME||'')===(process.env.DEFAULT_BRANCH||'main');
async function issueAlert(title,text){if(!ISSUES)return;
 try{const k=await alert(title,text);console.log(`Alert sent: GitHub issue #${k} (GitHub emails it to the owner).`)}
 catch(e){console.log('::warning::Could not send the alert as a GitHub issue: '+e.message)}}

const readJson=f=>{try{return JSON.parse(fs.readFileSync(f,'utf8'))}catch(e){return null}};
const inner=d=>{try{return d&&typeof d.d==='string'?JSON.parse(d.d):null}catch(e){return null}};
function out(k,v){if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,`${k}=${v}\n`)}
function ny(ms){const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'numeric',minute:'numeric',hourCycle:'h23',timeZoneName:'shortOffset'})
 .formatToParts(new Date(ms)).map(x=>[x.type,x.value]));const m=/GMT([+-])(\d+)/.exec(p.timeZoneName)||['','-','5'];
 return{day:`${p.year}-${p.month}-${p.day}`,wd:p.weekday,min:(+p.hour%24)*60+(+p.minute),off:`${m[1]}${String(m[2]).padStart(2,'0')}:00`}}
/* epoch ms of a New York wall-clock time on a New York date */
const nyAt=(day,min)=>{const off=ny(Date.parse(day+'T12:00:00Z')).off;return Date.parse(`${day}T${String(Math.floor(min/60)).padStart(2,'0')}:${String(min%60).padStart(2,'0')}:00${off}`)};
const nyText=ms=>new Date(ms).toLocaleString('en-US',{timeZone:'America/New_York',weekday:'short',day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})+' New York';
const dayText=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'short',day:'numeric',month:'short'});
const addDays=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*864e5).toISOString().slice(0,10);

/* trading days from Alpaca's market calendar ({date: closeMinute}); Monday to Friday when it can't be read */
async function tradingDays(from,to){
 if(KEY&&SEC)for(const host of ['https://paper-api.alpaca.markets','https://api.alpaca.markets']){
  try{const r=await fetch(`${host}/v2/calendar?start=${from}&end=${to}`,{headers:{'APCA-API-KEY-ID':KEY,'APCA-API-SECRET-KEY':SEC},signal:AbortSignal.timeout(20e3)});
   if(r.status===401||r.status===403)continue;if(!r.ok)break;const j=await r.json();if(!Array.isArray(j))break;const o={};
   for(const x of j){const m=/^(\d\d?):(\d\d)/.exec(String(x&&x.close||''));if(x&&/^\d{4}-\d\d-\d\d$/.test(x.date))o[x.date]=m?(+m[1])*60+(+m[2]):960}
   if(Object.keys(o).length)return o}catch(e){break}}
 const o={};for(let d=from;d<=to;d=addDays(d,1)){const wd=new Date(d+'T12:00:00Z').getUTCDay();if(wd>0&&wd<6)o[d]=960}return o}

function summary(md){if(process.env.GITHUB_STEP_SUMMARY)try{fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,md+'\n')}catch(e){}}

(async()=>{
 if(process.env.HEALTH_TEST==='true'){const m='Test alert from the Theme scanner health check. If this reached your email, alerts work. Nothing is wrong.';
  await issueAlert('Test alert',m+' This issue closes after the next check that finds everything working.');
  console.log('::error::'+m);summary('## Test alert\n\n'+m);process.exitCode=1;return}
 const today=ny(NOW).day;
 const cal=await tradingDays(addDays(today,-12),today);
 /* the last trading day whose session has closed (an hour of slack for the closing update) */
 const days=Object.keys(cal).sort().filter(d=>nyAt(d,cal[d]+60)<=NOW);
 const day=days[days.length-1];
 if(!day){console.log('No closed trading day in the last two weeks, nothing to check.');return}
 const close=nyAt(day,cal[day]);
 const H=readJson(OUT)||{};H.v=1;H.sent=H.sent||{};H.days=H.days||{};
 const checks={};

 /* 1) prices: the snapshot must hold that day's prices, written after the close */
 const snap=readJson(path.join(ROOT,'data','live','snap.json'))||{};
 const diag=inner(readJson(path.join(ROOT,'data','live','diag.json')))||{};
 const runs=Array.isArray(diag.log)?diag.log:[];const lastOk=runs.filter(r=>r&&r.ok).pop(),lastRun=runs[runs.length-1];
 {const ok=snap.asof===day&&+snap.at>=close;
  checks.refresh={ok,last:+snap.at||null,msg:ok?`Closing prices for ${dayText(day)} are in.`:
   `Prices last updated ${snap.at?nyText(+snap.at):'never'}${snap.asof?` (prices dated ${dayText(snap.asof)})`:''}.`+
   (lastRun&&!lastRun.ok&&lastRun.m?` The last update failed: ${String(lastRun.m).slice(0,140)}.`:'')}}
 /* 2) premarket scan of that morning */
 const pre=readJson(path.join(ROOT,'data','live','pre.json'))||{};
 {const ok=pre.day===day;checks.premarket={ok,last:+pre.at||null,msg:ok?`Premarket scan ran on ${dayText(day)}.`:`Last premarket scan: ${pre.at?nyText(+pre.at):'never'}.`}}
 /* 3) v8 signal for that day */
 const v8=readJson(path.join(ROOT,'data','v8','signal.json'))||{};
 {const ok=v8.asof===day;checks.v8={ok,last:v8.generated?Date.parse(v8.generated):null,msg:ok?`v8 signal for ${dayText(day)} is out.`:`Last v8 signal: ${v8.asof?dayText(v8.asof):'none'}.`}}
 /* the v8 backtests get each day once its official close is out, so the last day may still be missing; two weeks behind means it stopped */
 {const bt=readJson(path.join(ROOT,'data','v8','bt','ext.json'));if(bt&&bt.end){const ok=(Date.parse(day)-Date.parse(bt.end))/864e5<=14;checks.bt={ok,last:null,msg:`v8 backtests go up to ${dayText(bt.end)}.`}}}
 /* the big market dates (data/events.json) are written by hand once a year */
 {const L=(readJson(path.join(ROOT,'data','events.json'))||{}).list||[],end=L.length?L[L.length-1][0]:'';checks.dates={ok:end>=addDays(day,21),last:null,msg:end?`The Fed, inflation and jobs dates go up to ${dayText(end)}.`:'There are no Fed, inflation and jobs dates.'}}
 /* 4) catalyst notes: anything still waiting for a note after 2 days */
 const notes=inner(readJson(path.join(ROOT,'data','auto','notes.json')));
 if(notes&&notes.status){const late=(notes.status.waiting||[]).filter(w=>w&&w.since&&w.since<=addDays(day,-2));const ok=!late.length;
  checks.notes={ok,last:+notes.status.at||null,msg:ok?`Catalyst notes are up to date (${notes.status.by||'headlines'}).`:`${late.length} new ${late.length===1?'wave waits':'waves wait'} for a catalyst note: ${late.slice(0,3).map(w=>w.name).join(', ')}.`}}

 /* 5) the morning email's text (when the closing prices are missing, that is the problem to report) */
 if(checks.refresh.ok){const m=readJson(path.join(ROOT,'data','mail','daily.json'))||{},ok=m.day===day;
  checks.mail={ok,last:null,msg:ok?`Morning email for ${dayText(day)} is ready.`:`Last morning email: ${m.day?dayText(m.day):'none'}.`}}

 /* 6) the email before the open (without a premarket scan, that is the problem to report) */
 if(checks.premarket.ok){const m=readJson(path.join(ROOT,'data','mail','premarket.json'))||{},ok=m.day===day&&!!m.news;
  checks.premail={ok,last:+m.at||null,msg:ok?`Email before the open was ready on ${dayText(day)}.`:m.day===day?`The email before the open had no news on ${dayText(day)}.`:`Last email before the open: ${m.day?dayText(m.day):'none'}.`}}

 /* 7) "What's new today" on the site (when the closing prices are missing, that is the problem to report) */
 if(checks.refresh.ok){const m=readJson(path.join(ROOT,'data','live','today.json'))||{},ok=m.day===day&&m.phase==='close';
  checks.today={ok,last:+m.at||null,msg:ok?`"What's new today" shows ${dayText(day)}.`:`"What's new today" still shows ${m.day?dayText(m.day):'nothing'}.`}}

 /* 8) the closing prices for his own trades (runner/closes.js) */
 if(checks.refresh.ok){const m=readJson(path.join(ROOT,'data','live','px.json'))||{},ok=m.day===day;
  checks.px={ok,last:+m.at||null,msg:ok?`Closing prices for ${dayText(day)} are ready.`:`Last closing prices: ${m.day?dayText(m.day):'none'}.`}}

 const bad=Object.entries(checks).filter(([,c])=>!c.ok);
 H.at=NOW;H.day=day;H.checks=checks;H.days[day]=Object.fromEntries(Object.entries(checks).map(([k,c])=>[k,c.ok?1:0]));
 for(const d of Object.keys(H.days).sort().slice(0,-40))delete H.days[d];

 /* restart what can still be saved: a refresh now still brings in the closing prices; v8 can still be sent */
 const rerun=k=>{const key=`${day}|rerun|${k}`;if(H.sent[key])return false;H.sent[key]=NOW;return true};
 const rr=!checks.refresh.ok&&rerun('refresh'),rv=!checks.v8.ok&&rerun('v8');
 out('rerun_refresh',String(rr));out('rerun_v8',String(rv));

 const NAME={refresh:'Price refresh',premarket:'Premarket scan',v8:'v8 signal',notes:'Catalyst notes',mail:'Morning email',premail:'Email before the open',today:'What\'s new today',bt:'v8 backtests',dates:'Big market dates',px:'Closing prices for your trades'};
 const fresh=bad.filter(([k])=>!H.sent[`${day}|${k}`]);
 if(fresh.length){
  const text=[`Theme scanner check for ${dayText(day)}:`,...fresh.map(([k,c])=>`• ${NAME[k]}: ${c.msg}`),
   rr||rv?`I started ${[rr&&'the price refresh',rv&&'the v8 signal'].filter(Boolean).join(' and ')} again; look again in about 15 minutes.`:'',
   `Runs and errors: ${ACTIONS}`,`Website: ${SITE}`].filter(Boolean).join('\n');
  const title=`${fresh.map(([k])=>NAME[k]).join(', ')} need${fresh.length===1?'s':''} a look (${dayText(day)})`;
  await notify('Theme scanner: '+title,text,{urgent:true});
  await issueAlert(title,text.split('\n').slice(1).join('\n')+'\n\nWhat to try: open the failed run in Actions and press "Re-run all jobs". '+
   'Most often an Alpaca key expired: make new keys and update the ALPACA_KEY_ID and ALPACA_SECRET_KEY secrets.');
  console.log(text);for(const [k,c] of fresh){H.sent[`${day}|${k}`]=NOW;console.log(`::error::${NAME[k]}: ${c.msg}`)}
  summary(`## Theme scanner check for ${dayText(day)}\n\n${text.split('\n').slice(1).map(l=>l.startsWith('•')?'- '+l.slice(2):l).join('\n')}\n\n`+
   'What to try: open the failed run in Actions and press **Re-run all jobs**. A price refresh can also be started by hand: '+
   'Actions > Refresh prices > Run workflow. The health check runs again after the next close.');
  process.exitCode=1}
 else{const m=bad.length?'Problems already reported today.':`All cloud jobs did their work for ${dayText(day)}.`;console.log(m);
  summary(`## Theme scanner check for ${dayText(day)}\n\n${Object.entries(checks).map(([k,c])=>`- ${c.ok?'✅':'⚠️'} ${NAME[k]}: ${c.msg}`).join('\n')}`);
  if(!bad.length&&ISSUES)try{const k=await clearAlerts(`✅ All cloud jobs did their work for ${dayText(day)}. Closing this alert.`);if(k)console.log(`Closed ${k} alert issue${k===1?'':'s'}.`)}
   catch(e){console.log('Could not close the alert issues: '+e.message)}}

 /* weekly summary on the week's last trading day */
 const nextTd=Object.keys(cal).sort().find(d=>d>day);const weekEnd=nextTd?new Date(nextTd+'T12:00:00Z').getUTCDay()<new Date(day+'T12:00:00Z').getUTCDay():new Date(day+'T12:00:00Z').getUTCDay()===5;
 if(weekEnd&&!QUIET&&hasChannel()&&!H.sent[`${day}|week`]){
  const wk=Object.keys(H.days).filter(d=>d>addDays(day,-7)&&d<=day);const cnt=k=>wk.filter(d=>H.days[d]&&H.days[d][k]).length;
  const text=`Week to ${dayText(day)}: prices ${cnt('refresh')}/${wk.length} days, premarket ${cnt('premarket')}/${wk.length}, v8 ${cnt('v8')}/${wk.length}${checks.notes?`, notes ${cnt('notes')}/${wk.length}`:''}.\n${SITE}`;
  const via=await notify(bad.length?'Theme scanner weekly check: see the alerts':'Theme scanner weekly check: all good',text,{tag:bad.length?'warning':'white_check_mark'});
  if(via)H.sent[`${day}|week`]=NOW;console.log(text)}
 for(const k of Object.keys(H.sent))if(NOW-H.sent[k]>45*864e5)delete H.sent[k];
 fs.mkdirSync(path.dirname(OUT),{recursive:true});fs.writeFileSync(OUT,JSON.stringify(H));
})().catch(e=>{console.log('::error::'+String(e&&e.stack||e).slice(0,800));process.exitCode=1});
