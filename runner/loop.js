/* Keeps a cloud job going through its market window, so one late or skipped GitHub schedule can't stop the day.
     node runner/loop.js refresh     prices, stages, radar, new themes, leaders, catalyst notes:
                                     every 10 minutes from 9:25 AM to 4:35 PM New York
     node runner/loop.js premarket   premarket scan: every 10 minutes from 4:10 to 9:50 AM New York
   LOOP_MODE=once runs one update now (even when the market is closed) and stops.
   Each update runs the job's scripts as separate processes, then commits and pushes the new data.
   The loop stops when the window ends, on a market holiday, or before GitHub's 6-hour job limit; then it starts the
   next run itself (the same concurrency group queues it), so one schedule that GitHub does start covers the whole day:
   a run that starts early waits for its window, and the premarket job starts the refresh job before the open. */
'use strict';
const {spawnSync}=require('child_process');
const fs=require('fs'),path=require('path'),crypto=require('crypto'),os=require('os');

const ROOT=path.resolve(__dirname,'..');
const JOB=process.argv[2]||'refresh';
const JOBS={
 refresh:{scripts:['runner/run.js','runner/notes.js'],from:-5,to:35,add:['data','state'],msg:'Prices',offset:4},
 premarket:{scripts:['runner/premarket.js'],pre:true,add:['data/live/pre.json'],msg:'Premarket',offset:7},
};
const CFG=JOBS[JOB];if(!CFG){console.log(`::error::unknown job "${JOB}"`);process.exit(1)}
const KEY=process.env.ALPACA_KEY_ID||'',SEC=process.env.ALPACA_SECRET_KEY||'';
const ONCE=process.env.LOOP_MODE==='once';
const PUBLISH=process.env.PUBLISH==='true';
const BUDGET=(+process.env.LOOP_MINUTES||330)*60e3;   /* GitHub stops a job at 6 hours; leave room for setup and the cache */
const EVERY=10*60e3;
const WAITMAX=(+process.env.LOOP_WAIT_MAX||150)*60e3;  /* a run that starts this early waits for its window */
/* FAKE_NOW (tests only): start the clock at that moment and skip the waiting */
const FAKE=!!process.env.FAKE_NOW;let SHIFT=FAKE?Date.parse(process.env.FAKE_NOW)-Date.now():0;
const now=()=>Date.now()+SHIFT;
const sleep=ms=>{ms=Math.max(0,ms);if(FAKE){SHIFT+=ms;return Promise.resolve()}return new Promise(r=>setTimeout(r,ms))};
const T0=now();
const log=m=>console.log(`[${new Date(now()).toISOString().slice(11,19)} UTC] ${m}`);
function out(k,v){if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,`${k}=${v}\n`)}

/* New York date, weekday and minute of the day */
function ny(ms=now()){const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'numeric',minute:'numeric',hourCycle:'h23'})
 .formatToParts(new Date(ms)).map(x=>[x.type,x.value]));return{day:`${p.year}-${p.month}-${p.day}`,wd:p.weekday,min:(+p.hour%24)*60+(+p.minute),sec:new Date(ms).getUTCSeconds()}}
const hm=m=>`${Math.floor(m/60)}:${String(m%60).padStart(2,'0')}`;

/* today's session from Alpaca's market calendar: {open,close} in New York minutes, null on a holiday,
   undefined when the calendar can't be read (then a normal Monday-to-Friday session is assumed) */
async function session(day){if(!KEY||!SEC)return undefined;
 for(const host of ['https://paper-api.alpaca.markets','https://api.alpaca.markets']){
  try{const r=await fetch(`${host}/v2/calendar?start=${day}&end=${day}`,{headers:{'APCA-API-KEY-ID':KEY,'APCA-API-SECRET-KEY':SEC},signal:AbortSignal.timeout(20e3)});
   if(r.status===401||r.status===403)continue;if(!r.ok)return undefined;const j=await r.json();if(!Array.isArray(j))return undefined;
   const d=j.find(x=>x&&x.date===day);if(!d)return null;
   const t=s=>{const m=/^(\d\d?):(\d\d)/.exec(String(s||''));return m?(+m[1])*60+(+m[2]):null};
   const o=t(d.open),c=t(d.close);return o!=null&&c!=null&&c>o?{open:o,close:c}:undefined}
  catch(e){return undefined}}
 return undefined}

/* the job's window today, in New York minutes */
function windowOf(s){const open=s?s.open:570,close=s?s.close:960;
 return CFG.pre?{from:4*60+10,to:open+20}:{from:open+CFG.from,to:close+CFG.to}}

/* the saved price files: the workflow keeps them for the next job only when they changed */
const CACHE=path.resolve(process.env.SCANNER_CACHE||path.join(os.homedir(),'.cache','theme-scanner'),'theme-scanner-prices');
const cacheHash=()=>['main-cache.json','radar-cache.json'].map(f=>{try{return crypto.createHash('sha256').update(fs.readFileSync(path.join(CACHE,f))).digest('hex')}catch(e){return''}}).join(',');

function git(args,quiet){const r=spawnSync('git',args,{cwd:ROOT,encoding:'utf8'});if(r.status&&!quiet)log(`git ${args[0]}: ${(r.stderr||r.stdout||'').trim().slice(0,300)}`);return r.status===0}
/* start another run of a workflow on this branch (the main branch only; GitHub allows this with the job's own token) */
function dispatch(file,why){
 if(!PUBLISH){log(`Test run: would start ${file} (${why}).`);return false}
 const br=(spawnSync('git',['rev-parse','--abbrev-ref','HEAD'],{cwd:ROOT,encoding:'utf8'}).stdout||'').trim()||'main';
 const r=spawnSync('gh',['workflow','run',file,'--ref',br,'-f','mode=loop'],{cwd:ROOT,encoding:'utf8'});
 if(r.status===0){log(`Started ${file} ${why}.`);return true}
 console.log(`::warning::Could not start ${file} ${why}: ${(r.stderr||r.stdout||String(r.error||'')).trim().slice(0,200)}`);return false}
/* commit and push the new data; on a clash with someone else's push, drop this commit (the next update redoes it) */
function publish(){
 if(!PUBLISH){log('Test run on a branch: the data is not pushed.');return true}
 git(['add',...CFG.add]);
 const staged=!git(['diff','--cached','--quiet'],true);
 if(staged&&!git(['commit','-q','-m',`${CFG.msg} ${new Date().toISOString().slice(0,16).replace('T',' ')} UTC`]))return false;
 for(let i=1;i<=4;i++){
  if(git(['pull','-q','--rebase','--autostash'])){if(!staged||git(['push','-q']))return true}
  else{git(['rebase','--abort'],true);git(['fetch','-q','origin'],true);
   const br=(spawnSync('git',['rev-parse','--abbrev-ref','HEAD'],{cwd:ROOT,encoding:'utf8'}).stdout||'').trim();
   if(br&&git(['reset','-q','--hard','origin/'+br]))log('Someone else changed the same data files; this update was dropped and the next one redoes it.');return false}
  spawnSync('sleep',[String(i*5)])}
 return false}

/* one update: every script of the job in turn; the first one (the data download) must succeed */
function update(force){let ok=true;
 const scripts=process.env.LOOP_SCRIPTS?process.env.LOOP_SCRIPTS.split(','):CFG.scripts;
 for(const [i,s] of scripts.entries()){
  if(!fs.existsSync(path.join(ROOT,s)))continue;
  const t=Date.now();const r=spawnSync(process.execPath,[s],{cwd:ROOT,stdio:'inherit',env:{...process.env,FORCE_RUN:force?'true':'false',LOOP_NOW:String(now())},timeout:20*60e3});
  if(FAKE)SHIFT+=(+process.env.FAKE_RUN_SECONDS||70)*1e3;
  const good=r.status===0;log(`${s} ${good?'finished':'failed'} in ${Math.round((Date.now()-t)/1e3)} s`);
  if(!good&&i===0){ok=false;break}}
 return ok}

(async()=>{
 const h0=cacheHash();
 try{
  if(ONCE){const ok=update(true);publish();if(!ok)process.exitCode=1;return}
  const t0=ny();
  if(['Sat','Sun'].includes(t0.wd)){log(`It is ${t0.wd} in New York: nothing to do.`);return}
  const s=await session(t0.day);
  if(s===null){log(`${t0.day} is a US market holiday: nothing to do.`);return}
  const w=windowOf(s);
  log(`${JOB}: window today ${hm(w.from)} to ${hm(w.to)} New York${s?` (market ${hm(s.open)} to ${hm(s.close)})`:' (normal hours assumed)'}.`);
  let fails=0,runs=0,started=false;
  const open=s?s.open:570;
  for(;;){
   const t=ny();
   if(t.day!==t0.day||t.min>w.to){log(`The window is over after ${runs} update${runs===1?'':'s'}.`);break}
   /* the premarket job starts the session's refresh job shortly before the open (it waits in line if one already runs) */
   if(CFG.pre&&!started&&t.min>=open-15){started=true;dispatch('refresh.yml','for the session')}
   if(t.min<w.from){const wait=((w.from-t.min)*60-t.sec)*1e3;
    if(wait>WAITMAX){log(`The window starts in ${Math.round(wait/60e3)} minutes; a later starter covers it.`);break}
    if(now()-T0+wait>BUDGET-20*60e3){log('Not enough time left in this job for the window.');break}
    log(`Waiting ${Math.round(wait/60e3)} minutes for the window to open.`);await sleep(wait);continue}
   if(now()-T0>BUDGET-20*60e3){log('This job has used its time.');dispatch(`${JOB}.yml`,'to carry on until the window ends');break}
   const start=now();const ok=update(false);runs++;fails=ok?0:fails+1;publish();
   if(fails>=5){console.log('::error::5 updates in a row failed. The next starter will try again.');process.exitCode=1;break}
   /* the next slot: every 10 minutes at the job's own offset (refresh :04, :14 ... premarket :07, :17 ...),
      at least 5 minutes after this update started */
   const off=CFG.offset*60e3;let nx=Math.floor((now()-off)/EVERY)*EVERY+EVERY+off;if(nx-start<5*60e3)nx+=EVERY;
   await sleep(nx-now())}
 }finally{out('cache_changed',String(cacheHash()!==h0))}
})().catch(e=>{console.log('::error::'+String(e&&e.stack||e).slice(0,800));process.exitCode=1});
