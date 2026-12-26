/* The morning email of the Theme scanner: after the US close it turns the closing data into a short summary.
     node runner/daily.js      reads data/live/snap.json and data/auto/*.json, writes data/mail/daily.json
   The Google Apps Script (google/v8-signal-gmail.gs) reads that file at about 7 AM Hong Kong time and emails it through
   the owner's own Gmail, so nothing here needs an email password.
   What is new is worked out against the stages of the trading day before, kept in the same file ("prev").
     new signal     a 3-day burst with the theme beating SPY by 5%+, in a theme that was not already Early or Rising and
                    had no burst in the last two weeks (unless that one failed)
     moved up       quiet > Early > Rising > Established
     weaker         a theme turned Fading, fell back to quiet, or its signal failed
   Before the close nothing is written: a stage can still change while the day's bar is forming. */
'use strict';
const fs=require('fs'),path=require('path');
const {ny,session}=require('./market');

const ROOT=process.env.SITE_ROOT?path.resolve(process.env.SITE_ROOT):path.resolve(__dirname,'..');
const OUT=path.join(ROOT,'data','mail','daily.json');
const SITE='https://ferrarihkluver.github.io/theme-scan/';
const DAY=/^\d{4}-\d\d-\d\d$/;
const readJson=f=>{try{return JSON.parse(fs.readFileSync(f,'utf8'))}catch(e){return null}};
const readDoc=n=>{const j=readJson(path.join(ROOT,'data','auto',n+'.json'));try{return j&&typeof j.d==='string'?JSON.parse(j.d):null}catch(e){return null}};

const NAME={early:'Early',core:'Rising',crowded:'Established',fading:'Fading',quiet:'Quiet',na:'Too thin'};
const COLOR={early:'#2e9e5b',core:'#14713c',crowded:'#0f5132',fading:'#c77700',quiet:'#7a828a',na:'#7a828a'};
const LEVEL={na:0,quiet:0,fading:0,early:1,core:2,crowded:3};
const LIVE=new Set(['early','core','crowded']);
const dText=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric'});
const dLong=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'long',month:'long',day:'numeric',year:'numeric'});
const days=(a,b)=>(Date.parse(b)-Date.parse(a))/864e5;
const sg=v=>v==null?'n/a':`${v>0?'+':''}${v}%`;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* theme names and the themes the board hides, from the page itself */
function pageInfo(){const html=fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
 const m=/<script[^>]*id="d-meta"[^>]*>([\s\S]*?)<\/script>/.exec(html),h=/const HIDE=new Set\((\[[^\]]*\])\)/.exec(html);
 return{meta:m?JSON.parse(m[1]):{},hide:new Set(h?JSON.parse(h[1].replace(/'/g,'"')):[])}}

/* the page's default leader ranking ("Balanced"): stocks trading $50M+ a day, by strength, tightness and ATR above the low */
function rank(arr,f){const v=arr.map(f),s=v.map((x,i)=>[x,i]).sort((a,b)=>a[0]-b[0]),r=new Array(v.length);s.forEach(([,i],j)=>r[i]=v.length>1?j/(v.length-1):.5);return r}
function leaders(mem){const l=mem.filter(m=>m[2]>=50);if(!l.length)return[];
 const a=rank(l,m=>m[5]),b=rank(l,m=>m[6]),c=rank(l,m=>-(m[9]/m[7])),d=rank(l,m=>-Math.abs(m[10])),e=rank(l,m=>m[8]);
 return l.map((m,i)=>({s:m[0],sc:a[i]+b[i]+c[i]+.5*d[i]+.5*e[i]})).sort((x,y)=>y.sc-x.sc).map(m=>m.s)}

/* a signal's grade: 4 checks on the day it fires. All 4 = A, 3 = B, fewer = C. In the test on 775 burst signals since 2015
   A beat SPY after 20 days 69% of the time, B 54% and C 49% (the table is on the page's "How it works" tab, whose
   gradeOf() has the same rule). a is the theme's row in the scan; null = the scan doesn't have the numbers */
function grade(a){const [hi,rs60,liq,swing]=[a[10],a[8],a[3],a[16]];if(swing==null||hi==null||rs60==null||!(liq>0))return null;
 const n=[hi>=-10,a[1]/liq>=1/3,rs60>0,swing<2].filter(Boolean).length;return n===4?'A':n===3?'B':'C'}

/* everything the email says, from today's scan and the day before (prev may be null: then there is no "what changed") */
function build(exp,prev,D){
 const {name,cur,list,packs}=D,T=[];
 for(const k in exp.th){const a=exp.th[k],n=name(k);if(!n||!Array.isArray(a)||!NAME[a[0]])continue;
  T.push({k,n,stage:a[0],lead:a[1],liq:a[3],burst:a[6],rs20:a[7],g:grade(a),top:leaders(a[15]||[]).slice(0,3),
   up:(a[15]||[]).filter(m=>m[2]>=50&&(m[14]&1)).sort((x,y)=>(y[4]||0)-(x[4]||0)).slice(0,3).map(m=>`${m[0]} ${sg(m[4])}`)})}
 const sigs=[],ups=[],downs=[],fresh=[];
 if(prev&&prev.st)for(const t of T){const since=d=>DAY.test(d||'')&&d>prev.day&&d<=exp.asof;const [was,lb]=prev.st[t.k]||[];
  const born=(list.find(d=>d.k===t.k)||{}).born;
  if(!was){if(since(born))fresh.push(t);continue}
  const P=cur[t.k]||packs[t.k],w=P&&P.ws&&P.ws.length?P.ws[P.ws.length-1].w:null;
  const F=((P&&P.fails)||[]).map(f=>f&&f.w).filter(f=>f&&DAY.test(f[7]||'')),fail=F.find(f=>since(f[7]));
  const seen=lb&&days(lb,exp.asof)<=14&&!F.some(f=>f[7]>lb);   /* the same burst is still going */
  if(since(t.burst)&&((!LIVE.has(was)&&!seen)||(w&&P.run&&since(w[2])))&&!fail&&t.stage!=='na')sigs.push(t);
  else if(fail)downs.push({t,was,fail:fail[2],why:`the ${dText(fail[2])} signal failed`});
  else if(LEVEL[t.stage]>LEVEL[was])ups.push({t,was,why:`${NAME[was]} to ${NAME[t.stage]}`});
  else if(LIVE.has(was)&&!LIVE.has(t.stage))downs.push({t,was,why:`${NAME[was]} to ${NAME[t.stage]}`})}
 const by=(f)=>(a,b)=>(f(b).rs20??-99)-(f(a).rs20??-99);
 /* new signals: the best grade first */
 const GR={A:0,B:1,C:2},gr=t=>GR[t.g]??3;
 sigs.sort((a,b)=>gr(a)-gr(b)||by(t=>t)(a,b));fresh.sort((a,b)=>gr(a)-gr(b)||by(t=>t)(a,b));ups.sort((a,b)=>LEVEL[b.t.stage]-LEVEL[a.t.stage]||by(x=>x.t)(a,b));downs.sort(by(x=>x.t));
 const top=T.filter(t=>t.stage==='core'||t.stage==='crowded').sort(by(t=>t)).slice(0,5);
 /* Early themes still worth a look: not the ones whose signal has failed since their last burst */
 const broke=t=>{const P=cur[t.k]||packs[t.k];return((P&&P.fails)||[]).some(f=>f&&f.w&&f.w[7]>=(t.burst||''))};
 const early=T.filter(t=>t.stage==='early'&&t.rs20>=5&&!broke(t)&&!sigs.includes(t)&&!fresh.includes(t)).sort(by(t=>t)).slice(0,3);
 return{T,sigs,ups,downs,fresh,top,early}}

function write(exp,prev,R){
 const s=exp.spy,weak=!s.above50||s.r20<0;
 const market=`${weak?'Weak market: look for themes that hold up.':'Healthy market: press the leading themes.'} SPY is ${s.above50?'above':'below'} its 50 EMA, ${sg(s.r20)} over 20 days.`;
 const since=prev?`since ${dText(prev.day)}`:'';
 const info=t=>`${sg(t.rs20)} vs SPY in 20 days, ${t.lead} of ${t.liq} Leading`;
 const NEW=new Set(['New signals','New themes found by the radar','Moved up']),gradeT=(t,h)=>t.g&&NEW.has(h)&&(h!=='Moved up'||t.stage==='core')?`Grade ${t.g}`:'';
 const S=[],lead=t=>[t,`${info(t)}${t.top.length?`. Leaders: ${t.top.join(', ')}`:''}`];
 if(prev){
  if(R.sigs.length)S.push(['New signals',R.sigs.map(t=>[t,`${info(t)}${t.up.length?`. Moving: ${t.up.join(', ')} in 5 days`:''}`])]);
  if(R.fresh.length)S.push(['New themes found by the radar',R.fresh.map(lead)]);
  if(R.ups.length)S.push(['Moved up',R.ups.map(x=>[x.t,`${x.why}. ${info(x.t)}`])]);
  if(R.downs.length)S.push(['Weaker',R.downs.map(x=>[x.t,x.why])])}
 const quiet=prev&&!S.length?`No new signals and no stage changes ${since}.`:'';
 S.push(['Top themes',R.top.map(lead),1]);
 if(R.early.length)S.push(['Early themes to watch',R.early.map(lead)]);
 /* Fed, inflation and jobs dates of the 7 days after this close */
 const {within,when}=require('./events'),dates=within(exp.asof,7).filter(e=>e.d>exp.asof);
 if(dates.length)S.push(['Big market dates',dates.map(e=>[{n:e.n},when(e.at)])]);
 const n=(k,a,b)=>`${k} ${k===1?a:b}`;
 const head=[R.sigs.length?(R.sigs.length===1?`new signal in ${R.sigs[0].n}${R.sigs[0].g?` (grade ${R.sigs[0].g})`:''}`:n(R.sigs.length,'new signal','new signals')):prev?'no new signals':'',R.top[0]?`top theme ${R.top[0].n} ${sg(R.top[0].rs20)}`:''].filter(Boolean).join(', ');
 const subject=`Theme scanner ${dText(exp.asof)}: ${head}`;
 const note=[R.sigs,R.fresh,R.ups.map(x=>x.t).filter(t=>t.stage==='core')].flat().some(t=>t.g)?'Grade A signals beat SPY after 20 days about 7 times in 10 in the test since 2015; B and C were close to a coin flip.':'';
 const text=[`Close of ${dLong(exp.asof)}`,market,quiet,...S.map(([h,rows,num])=>`\n${h.toUpperCase()}\n`+(rows.length?rows.map(([t,x],i)=>`${num?`${i+1}.`:'-'} ${t.n}${h==='Moved up'||h==='Weaker'||!t.stage?'':` [${NAME[t.stage]}]`}${gradeT(t,h)?` [${gradeT(t,h)}]`:''}: ${x}`).join('\n'):'None right now.')),
  note&&`\n${note}`,`\nOpen the scanner: ${SITE}`,'Not financial advice.'].filter(Boolean).join('\n');
 const tag=t=>!t.stage?'':`<span style="display:inline-block;background:${COLOR[t.stage]};color:#fff;border-radius:4px;padding:1px 6px;font-size:11px;font-weight:700;white-space:nowrap">${NAME[t.stage]}</span>`;
 const gtag=(t,h)=>gradeT(t,h)?` <span style="display:inline-block;border:1px solid ${t.g==='A'?'#ffd84a':'#999'};background:${t.g==='A'?'#ffd84a':'transparent'};color:${t.g==='A'?'#101418':'inherit'};border-radius:4px;padding:1px 6px;font-size:11px;font-weight:700;white-space:nowrap">${gradeT(t,h)}</span>`:'';
 const html=`<div style="font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;line-height:1.45;max-width:560px">`+
  `<div style="font-size:13px;color:#777">Close of ${esc(dLong(exp.asof))}</div><p style="margin:6px 0 0">${esc(market)}</p>${quiet?`<p style="margin:10px 0 0">${esc(quiet)}</p>`:''}`+
  S.map(([h,rows,num])=>`<h3 style="font-size:15px;margin:20px 0 4px">${esc(h)}</h3>`+(rows.length?rows.map(([t,x],i)=>`<div style="padding:7px 0;border-top:1px solid #ddd"><b>${num?`${i+1}. `:''}${esc(t.n)}</b> ${tag(t)}${gtag(t,h)}<div style="font-size:13px">${esc(x[0].toUpperCase()+x.slice(1))}</div></div>`).join(''):'<div style="font-size:13px">None right now.</div>')).join('')+
  `${note?`<p style="font-size:13px;margin:16px 0 0">${esc(note)}</p>`:''}<p style="margin:20px 0 0"><a href="${SITE}">Open the scanner</a></p><p style="font-size:12px;color:#777;margin:8px 0 0">Not financial advice.</p></div>`;
 return{subject,text,html}}

/* names and saved records of every theme, as the page shows them (no name = not a theme on the board: hidden, mixed
   movers, or merged into a tracked theme; runner/tidy.js) */
function known(){const {meta,hide}=pageInfo(),list=(readDoc('list')||[]).filter(d=>d&&d.k&&!d.off&&!d.mix&&!d.into),story=readDoc('story')||{};
 const name=k=>{if(hide.has(k))return'';const d=list.find(x=>x.k===k);if(!d)return meta[k]?meta[k].name:'';
  /* a long industry name can be cut off inside its brackets */
  const n=d.nm||(story[k]&&story[k].name)||d.name;return /\([^)]*$/.test(n)?`${n.replace(/\s*\([^)]*$/,'')} (${(d.t||[]).slice(0,2).join(', ')})`:n};
 return{name,list,cur:readDoc('cur')||{},packs:readDoc('packs')||{}}}
const scan=()=>{const snap=readJson(path.join(ROOT,'data','live','snap.json'));try{return{snap,exp:JSON.parse(snap.exp)}}catch(e){return{snap,exp:null}}};

async function main(){
 const {snap,exp}=scan();
 if(!exp||!DAY.test(exp.asof||'')||!exp.th||!exp.spy){console.log('Morning email: no scan to report.');return}
 const at=ny(+snap.at),s=await session(exp.asof,process.env.ALPACA_KEY_ID||'',process.env.ALPACA_SECRET_KEY||'');
 if(at.day===exp.asof&&at.min<(s?s.close:960)){console.log('Morning email: waits for the close.');return}
 const old=readJson(OUT)||{};
 if(DAY.test(old.day||'')&&old.day>exp.asof){console.log('Morning email: a later day is already written.');return}
 const prev=old.day===exp.asof?old.prev||null:DAY.test(old.day||'')&&old.st?{day:old.day,st:old.st}:null;
 const R=build(exp,prev,known());
 const out={v:1,day:exp.asof,...write(exp,prev,R),st:Object.fromEntries(R.T.map(t=>[t.k,[t.stage,t.burst||'']])),prev};
 if(JSON.stringify(out)===JSON.stringify(old)){console.log('Morning email: no change.');return}
 fs.mkdirSync(path.dirname(OUT),{recursive:true});fs.writeFileSync(OUT,JSON.stringify(out));
 console.log(`Morning email written: ${out.subject}`)}
module.exports={ROOT,SITE,DAY,NAME,COLOR,LIVE,readJson,readDoc,dText,dLong,sg,esc,build,known,scan};   /* runner/premail.js and runner/today.js use these */
if(require.main===module)main().catch(e=>{console.log('::error::Morning email: '+String(e&&e.stack||e).slice(0,600));process.exitCode=1});
