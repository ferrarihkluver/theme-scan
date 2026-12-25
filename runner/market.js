/* Shared by runner/loop.js, runner/keeper.js and runner/health.js: New York time, the market calendar, starting
   workflow runs through GitHub's REST API with the job's own token (GitHub lets GITHUB_TOKEN start workflow_dispatch
   runs), and alerts as GitHub issues. */
'use strict';

/* New York date, weekday and minute of the day */
function ny(ms){const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'numeric',minute:'numeric',hourCycle:'h23'})
 .formatToParts(new Date(ms)).map(x=>[x.type,x.value]));return{day:`${p.year}-${p.month}-${p.day}`,wd:p.weekday,min:(+p.hour%24)*60+(+p.minute),sec:new Date(ms).getUTCSeconds()}}
const hm=m=>`${Math.floor(m/60)}:${String(m%60).padStart(2,'0')}`;

/* a day's session from Alpaca's market calendar: {open,close} in New York minutes, null on a holiday,
   undefined when the calendar can't be read (then a normal Monday-to-Friday session is assumed) */
async function session(day,key,sec){if(!key||!sec)return undefined;
 const hosts=process.env.ALPACA_CAL_URL?[process.env.ALPACA_CAL_URL]:['https://paper-api.alpaca.markets','https://api.alpaca.markets'];
 for(const host of hosts){
  try{const r=await fetch(`${host}/v2/calendar?start=${day}&end=${day}`,{headers:{'APCA-API-KEY-ID':key,'APCA-API-SECRET-KEY':sec},signal:AbortSignal.timeout(20e3)});
   if(r.status===401||r.status===403)continue;if(!r.ok)return undefined;const j=await r.json();if(!Array.isArray(j))return undefined;
   const d=j.find(x=>x&&x.date===day);if(!d)return null;
   const t=s=>{const m=/^(\d\d?):(\d\d)/.exec(String(s||''));return m?(+m[1])*60+(+m[2]):null};
   const o=t(d.open),c=t(d.close);return o!=null&&c!=null&&c>o?{open:o,close:c}:undefined}
  catch(e){return undefined}}
 return undefined}

/* ---------- GitHub ---------- */
const API=(process.env.GITHUB_API_URL||'https://api.github.com').replace(/\/+$/,'');
const REPO=process.env.GITHUB_REPOSITORY||'ferrarihkluver/theme-scan';
const TOKEN=()=>process.env.GH_TOKEN||process.env.GITHUB_TOKEN||'';
async function gh(p,opt={}){
 const r=await fetch(`${API}/repos/${REPO}${p}`,{method:opt.method||'GET',signal:AbortSignal.timeout(30e3),
  headers:{authorization:`Bearer ${TOKEN()}`,accept:'application/vnd.github+json','x-github-api-version':'2022-11-28',...(opt.body?{'content-type':'application/json'}:{})},
  body:opt.body?JSON.stringify(opt.body):undefined});
 const tx=await r.text();if(!r.ok){const e=new Error(`GitHub answered HTTP ${r.status}: ${tx.replace(/\s+/g,' ').slice(0,160)}`);e.status=r.status;throw e}
 return tx?JSON.parse(tx):null}
const ACTIVE=new Set(['queued','in_progress','waiting','pending','requested']);
/* the latest runs of a workflow on a branch: [{id,status,conclusion,created (ms)}], newest first */
async function runsOf(file,ref){const j=await gh(`/actions/workflows/${encodeURIComponent(file)}/runs?branch=${encodeURIComponent(ref)}&per_page=20`);
 return((j&&j.workflow_runs)||[]).map(r=>({id:r.id,status:r.status,conclusion:r.conclusion,created:Date.parse(r.created_at)}))}
/* start a workflow_dispatch run; inputs are strings */
async function dispatchRun(file,ref,inputs){await gh(`/actions/workflows/${encodeURIComponent(file)}/dispatches`,{method:'POST',body:{ref,inputs:inputs||{}}});return true}

/* ---------- alerts ----------
   Runs that a job starts with its own token belong to GitHub's bot, so GitHub's "Run failed" emails don't reach the
   owner for them. Alerts go out as a GitHub issue instead: the issue mentions the owner, so GitHub emails the owner
   about it and about each later comment. One alert issue stays open; it is closed when a check finds all is well. */
const OWNER=process.env.GITHUB_REPOSITORY_OWNER||REPO.split('/')[0];
const ALERT='Website alert';
const runUrl=id=>`${process.env.GITHUB_SERVER_URL||'https://github.com'}/${REPO}/actions/runs/${id}`;
async function openAlerts(){const j=await gh('/issues?state=open&per_page=50');
 return(Array.isArray(j)?j:[]).filter(i=>!i.pull_request&&i.user&&i.user.type==='Bot'&&String(i.title||'').startsWith(ALERT))}
/* a new problem: comment on the open alert issue, or open one; returns the issue number */
async function alert(title,text){const open=await openAlerts();
 if(open.length){await gh(`/issues/${open[0].number}/comments`,{method:'POST',body:{body:`**${title}**\n\n${text}`}});return open[0].number}
 const j=await gh('/issues',{method:'POST',body:{title:`${ALERT}: ${title}`.slice(0,200),
  body:`${text}\n\n@${OWNER} This issue was opened by the website's cloud jobs. It closes by itself once a check finds everything working again.`}});
 return j&&j.number}
/* all is well again: say so on the open alert issues and close them; returns how many were closed */
async function clearAlerts(text){const open=await openAlerts();
 for(const i of open){await gh(`/issues/${i.number}/comments`,{method:'POST',body:{body:text}});
  await gh(`/issues/${i.number}`,{method:'PATCH',body:{state:'closed',state_reason:'completed'}})}
 return open.length}

/* Gemini often writes Chinese with Taiwan or mainland words: Matthew reads Hong Kong's */
const HK=[['輝達','英偉達'],['人工智慧','人工智能'],['智慧型手機','智能手機'],['通貨膨脹','通脹'],['通膨','通脹'],['計畫','計劃'],['升息','加息'],['降息','減息'],['網路','網絡'],['軟體','軟件'],['硬體','硬件'],['芯片','晶片'],['服務器','伺服器'],['資料中心','數據中心'],['川普','特朗普'],['聯準會','聯儲局'],['美聯儲','聯儲局'],['殖利率','孳息率'],['類股','板塊'],['超微半導體','AMD'],['博通公司','博通'],['比特幣礦工','比特幣礦企']];
const hk=s=>HK.reduce((a,[x,y])=>a.split(x).join(y),s).replace(/\d+(?:,\d+)+/g,x=>/^\d{1,3}(,\d{3})+$/.test(x)?x:(+x.replace(/,/g,'')).toLocaleString('en-US'));   /* and 47,9600 is 479,600 */
module.exports={hk,ny,hm,session,gh,runsOf,dispatchRun,ACTIVE,REPO,runUrl,openAlerts,alert,clearAlerts};
