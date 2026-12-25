/* The keeper: one small job that runs around the clock and starts the website's other jobs on time.
   GitHub's own timer (cron) has started almost none of the scheduled runs in this repository, so the site can't rely
   on it. Every 5 minutes the keeper reads the New York time and the market calendar and makes sure that, on market days:
   - the premarket scan runs from 4:10 AM until 10 minutes after the open (premarket.yml, which loops by itself);
   - the price refresh runs from 15 minutes before the open until 25 minutes after the close (refresh.yml);
   - the v8 signal runs 35 minutes after the close (v8-signal.yml), and again at 7:35 AM the next morning,
     Tuesday to Saturday, to confirm with FRED's official close;
   - the daily health check runs 2 hours 20 minutes after the close (health.yml).
   A looping job is started only when no run of it is waiting or running; a timed job only when no run since its time
   is waiting, running or succeeded (a failed one gets one more try 30 minutes later, while its window lasts). When a looping job failed 3 times in a row that day, the keeper stops restarting it until the next day and
   sends an alert (a GitHub issue, which GitHub emails to the owner; see runner/market.js). About 10 minutes before
   GitHub's 6-hour job limit the keeper starts the next keeper run, which waits in line (same concurrency group) and
   takes over, so the chain doesn't stop; if that can't be started, it sends an alert. The refresh and premarket jobs
   start a keeper themselves if none is running.
     KEEPER_MODE=loop    the normal mode (on a branch other than the default one it only logs, like check)
     KEEPER_MODE=check   one check: log what it would start, start nothing
     KEEPER_MODE=test    one check like "check", then really start one keeper run in "noop" mode (proves that starting works)
     KEEPER_MODE=noop    do nothing
     KEEPER_MODE=start   the scheduled backup: start a keeper run only if none is waiting or running */
'use strict';
const {ny,hm,session,runsOf,dispatchRun,ACTIVE,REPO,runUrl,openAlerts,alert}=require('./market');

const KEY=process.env.ALPACA_KEY_ID||'',SEC=process.env.ALPACA_SECRET_KEY||'';
const MODE=process.env.KEEPER_MODE||'loop';
const REF=process.env.GITHUB_REF_NAME||'main';
const LIVE=REF===(process.env.DEFAULT_BRANCH||'main');
const DRY=MODE==='check'||MODE==='test'||!LIVE;
const BUDGET=(+process.env.KEEPER_MINUTES||340)*60e3;   /* GitHub stops a job at 6 hours */
const EVERY=(+process.env.KEEPER_EVERY||5)*60e3;
/* FAKE_NOW (tests only): start the clock at that moment and skip the waiting */
const FAKE=!!process.env.FAKE_NOW;let SHIFT=FAKE?Date.parse(process.env.FAKE_NOW)-Date.now():0;
const now=()=>Date.now()+SHIFT;
const sleep=ms=>{ms=Math.max(0,ms);if(FAKE){SHIFT+=ms;return Promise.resolve()}return new Promise(r=>setTimeout(r,ms))};
const T0=now();
const log=m=>console.log(`[${new Date(now()).toISOString().slice(0,16).replace('T',' ')} UTC] ${m}`);

/* the market calendar, read once a day (again an hour later when it could not be read) */
const cal={};
async function sessionOf(day){const c=cal[day];if(c&&(c.s!==undefined||now()-c.at<60*60e3))return c.s;
 const s=await session(day,KEY,SEC);cal[day]={s,at:now()};return s}

/* what should be running or should have run by now */
async function wants(t){const n=ny(t),w=[];const weekday=!['Sat','Sun'].includes(n.wd);
 const s=weekday?await sessionOf(n.day):null;   /* null: a holiday; undefined: calendar unknown, normal hours */
 if(weekday&&s!==null){const O=s?s.open:570,C=s?s.close:960;
  if(n.min>=250&&n.min<O+10)w.push({file:'premarket.yml',loop:true,inputs:{mode:'loop'},what:'the premarket scan'});
  if(n.min>=O-15&&n.min<C+25)w.push({file:'refresh.yml',loop:true,inputs:{mode:'loop'},what:'the price refresh'});
  if(n.min>=C+35&&n.min<C+275)w.push({file:'v8-signal.yml',since:C+30,inputs:{send:'false'},what:'the v8 signal after the close'});
  if(n.min>=C+140&&n.min<C+440)w.push({file:'health.yml',since:C+135,inputs:{},what:'the daily health check'})}
 if(['Tue','Wed','Thu','Fri','Sat'].includes(n.wd)&&n.min>=455&&n.min<695)
  w.push({file:'v8-signal.yml',since:455-5,inputs:{send:'false',confirm:'true'},what:"the v8 signal's morning check with FRED's close"});
 return{n,w}}

const cap=x=>x[0].toUpperCase()+x.slice(1);
/* send an alert (once per key); in a test run only log it */
const alerted={};
async function warn(key,title,text){if(alerted[key])return;alerted[key]=1;console.log(`::warning::${title}. ${text}`);
 if(DRY)return;try{const k=await alert(title,text);log(`Alert sent (GitHub issue #${k}).`)}catch(e){log('Could not send the alert: '+e.message)}}

const started={};   /* what this keeper run started, and when */
async function tick(){const t=now();const{n,w}=await wants(t);
 for(const x of w){const key=x.loop?x.file:`${x.file}|${n.day}|${x.since}`;
  if(started[key]&&t-started[key]<20*60e3)continue;   /* a new run can take a while to show up in the list */
  let rs;try{rs=await runsOf(x.file,REF)}catch(e){log(`Could not read the runs of ${x.file}: ${e.message}`);continue}
  if(x.loop){if(rs.some(r=>ACTIVE.has(r.status)))continue;
   /* a looping job that failed 3 times in a row today is not started again until tomorrow (it would only fail again) */
   const last=rs.filter(r=>ny(r.created).day===n.day&&(r.conclusion==='success'||r.conclusion==='failure')).slice(0,3);
   if(last.length===3&&last.every(r=>r.conclusion==='failure')){
    await warn(`${x.file}|${n.day}`,`${cap(x.what)} failed 3 times in a row`,
     `The Keeper stops restarting it until tomorrow. Open the latest failed run and read the red lines: ${runUrl(last[0].id)} . `+
     'Most often an Alpaca key expired: make new keys and update the ALPACA_KEY_ID and ALPACA_SECRET_KEY secrets, then press "Re-run all jobs" on that run.');
    continue}}
  else{/* a timed job is done when a run since its time is waiting, running or succeeded; a failed or cancelled one
     gets one more try 30 minutes after it started; after two failed runs it waits for the next day */
   const mine=rs.filter(r=>r.created>=t-((n.min-x.since)*60+n.sec)*1e3);
   if(mine.some(r=>ACTIVE.has(r.status)||r.conclusion==='success'))continue;
   if(mine.length>=2){await warn(key,`${cap(x.what)} failed twice`,`Open the latest failed run and read the red lines: ${runUrl(mine[0].id)} . `+
     'Press "Re-run all jobs" there once the cause is fixed; otherwise the Keeper tries again at the next usual time.');continue}
   if(mine.length&&t-mine[0].created<30*60e3)continue}
  started[key]=t;
  if(DRY){log(`Would start ${x.what} (${x.file}).`);continue}
  try{await dispatchRun(x.file,REF,x.inputs);log(`Started ${x.what} (${x.file}).`)}
  catch(e){delete started[key];console.log(`::warning::Could not start ${x.what} (${x.file}): ${e.message}`)}}
 return n}

module.exports=(async()=>{
 if(MODE==='noop'){log('Nothing to do (a test run that only proves a run can be started).');return}
 if(MODE==='start'){let rs;try{rs=await runsOf('keeper.yml',REF)}catch(e){log('Could not read the keeper runs: '+e.message);return}
  if(rs.some(r=>String(r.id)!==String(process.env.GITHUB_RUN_ID||'')&&ACTIVE.has(r.status))){log('A keeper run is waiting or running: nothing to do.');return}
  if(DRY){log('No keeper run is waiting or running: a run on the main branch would start one.');return}
  try{await dispatchRun('keeper.yml',REF,{mode:'loop'});log('No keeper run was waiting or running, so this started one.')}
  catch(e){console.log('::error::Could not start a keeper run: '+e.message);process.exitCode=1}
  return}
 log(`Keeper on ${REF}${DRY?': it only logs what it would start':''}.`);
 if(MODE==='check'||MODE==='test'){const n=await tick();log(`Checked at ${hm(n.min)} New York (${n.wd} ${n.day}).`);
  if(MODE==='test'){try{await dispatchRun('keeper.yml',REF,{mode:'noop'});log("Started an empty keeper run: starting runs with this job's token works.")}
   catch(e){console.log('::error::Could not start a keeper run: '+e.message);process.exitCode=1}
   try{const a=await openAlerts();log(`Alert issues open: ${a.length} (reading issues works).`)}
   catch(e){console.log('::error::Could not read the alert issues: '+e.message);process.exitCode=1}}
  return}
 let handed=false,lastNote='';
 for(;;){const n=await tick();
  const note=`${n.wd} ${hm(n.min)} New York`;if(n.min%60<5&&note!==lastNote){lastNote=note;log(`Watching (${note}).`)}
  const left=BUDGET-(now()-T0);
  /* hand over: the next keeper run waits in line and starts as soon as this one ends */
  if(left<=10*60e3&&!handed){
   if(!LIVE){log('Test run: would start the next keeper run.');handed=true}
   else try{await dispatchRun('keeper.yml',REF,{mode:'loop'});handed=true;log('Started the next keeper run; it takes over when this one ends.')}
   catch(e){console.log('::warning::Could not start the next keeper run: '+e.message)}}
  if(left<=0){if(!handed&&LIVE){await warn('handoff','The Keeper stopped',
    'It could not start its next run, so nothing starts the website\'s jobs on time now. Start it again: '+
    `${process.env.GITHUB_SERVER_URL||'https://github.com'}/${REPO}/actions/workflows/keeper.yml , press "Run workflow" and keep mode "loop".`);
   process.exitCode=1}
   break}
  await sleep(Math.min(handed?EVERY:left>10*60e3?EVERY:60e3,left))}
 if(!handed){console.log('::error::The next keeper run could not be started, so the site stops updating. Start it by hand: Actions, Keeper, Run workflow.');process.exitCode=1}
})().catch(e=>{console.log('::error::'+String(e&&e.stack||e).slice(0,800));process.exitCode=1});
