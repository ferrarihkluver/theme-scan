/* Catalyst notes for the website, written in the cloud after each price update (no Claude, no Mac app).
   For every wave, new theme or failed signal that the scanner found on its own and that has no note yet, it collects
   Alpaca news headlines from around the theme's low and its signal, then:
   - with a GEMINI_API_KEY secret: Gemini writes the note (date, what happened, why it moved the stocks, the news link,
     a lesson) from those headlines and the price data only; the answer is checked (the link must be one of the
     headlines, the date must be real) before it is used;
   - without a key, or when Gemini fails: the note is built from the best-matching headline and the price data,
     and Gemini is tried again later.
   It also keeps a permanent record of every big wave that ended and every failed signal, which the page would
   otherwise lose once they slide out of the window it recomputes on each run.
   Writes data/auto/notes.json (tracked themes, failed signals, the record) and data/auto/story.json (new themes).
   Claude's researched notes that came with the page (scripts d-cur, d-fail, d-auto) are never replaced. */
'use strict';
const fs=require('fs'),path=require('path');

const ROOT=path.resolve(__dirname,'..');
const AUTO=path.join(ROOT,'data','auto');
const KEY=process.env.ALPACA_KEY_ID||'',SEC=process.env.ALPACA_SECRET_KEY||'';
const BASE=process.env.ALPACA_DATA_URL||'https://data.alpaca.markets';
const GKEY=process.env.GEMINI_API_KEY||'';
const GBASE=process.env.GEMINI_URL||'https://generativelanguage.googleapis.com/v1beta';
const GMODEL=(process.env.GEMINI_MODEL||'').trim()||'gemini-flash-latest';
const NOW=+process.env.LOOP_NOW||(process.env.FAKE_NOW?Date.parse(process.env.FAKE_NOW):Date.now());
const MAXJOBS=+process.env.NOTES_MAX||10;      /* notes written per run (each needs 2 or 3 Alpaca requests) */
const GMAX=+process.env.GEMINI_MAX||6;         /* Gemini calls per run, well inside the free plan */
const SYMOK=/^[A-Z][A-Z0-9.\-]{0,9}$/,DAY=/^\d{4}-\d\d-\d\d$/;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const log=m=>console.log('notes: '+m);

/* ---------- small helpers ---------- */
const MO=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const fmtD=d=>{if(!DAY.test(d||''))return '';const [y,m,dd]=d.split('-').map(Number);return `${MO[m-1]} ${dd}, ${y}`};
const dnum=d=>Date.parse(d+'T12:00:00Z');
const dayDiff=(a,b)=>Math.round((dnum(a)-dnum(b))/864e5);
const shift=(d,n)=>new Date(dnum(d)+n*864e5).toISOString().slice(0,10);
const nyDay=ms=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(ms)).map(x=>[x.type,x.value]));return `${p.year}-${p.month}-${p.day}`};
const TODAY=nyDay(NOW);
const host=u=>{try{return new URL(u).hostname.replace(/^www\./,'')}catch(e){return ''}};
const pct=v=>`${v>=0?'+':''}${v}%`;
const list=a=>a.length<2?a.join(''):a.slice(0,-1).join(', ')+' and '+a[a.length-1];
const clean=(s,n)=>String(s==null?'':s).replace(/[*_`#]+/g,'').replace(/\s+/g,' ').trim().slice(0,n);
const last=a=>a[a.length-1];
const months=(a,b)=>{const m=Math.max(0,(dnum(b)-dnum(a))/864e5/30.44);return m<1.5?`${Math.max(1,Math.round(m*4.35))} weeks`:`${Math.round(m)} months`};
/* the same "big wave" rule the page uses for Theme history: +140% and +100%/year for long waves, +100% for short bursts */
const big=w=>{const mo=(dnum(w[4])-dnum(w[1]))/864e5/30.44,g=w[11]||0;return mo>4?g>=140&&g/(mo/12)>=100:g>=100};

function readDoc(n){try{const j=JSON.parse(fs.readFileSync(path.join(AUTO,n+'.json'),'utf8'));return typeof j.d==='string'?JSON.parse(j.d):null}catch(e){return null}}
function writeDoc(n,o){fs.mkdirSync(AUTO,{recursive:true});fs.writeFileSync(path.join(AUTO,n+'.json'),JSON.stringify({v:1,at:NOW,d:JSON.stringify(o)}))}
/* the page's own data blocks: theme names, Claude's researched notes, the history waves */
function pageData(){const html=fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
 const get=id=>{const m=new RegExp(`<script[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</script>`).exec(html);try{return m?JSON.parse(m[1]):null}catch(e){return null}};
 const exp=get('d-exp')||{};
 return{meta:get('d-meta')||{},cur:get('d-cur')||{},fail:get('d-fail')||{w:[]},waves:get('d-waves')||[],auto:get('d-auto')||{},thm:get('d-thm')||{},asof:DAY.test(exp.asof||'')?exp.asof:'2026-12-08'}}

/* ---------- Alpaca ---------- */
let requests=0,useCurl=process.env.NOTES_CURL==='1',hdrFile='';
const why=e=>{const c=e&&e.cause;return `${e&&e.message||e}${c?` (${[c.code,c.message].filter(Boolean).join(': ')})`:''}`.slice(0,300)};
/* curl, as the page's own refresh uses: the fallback when Node's fetch cannot connect (keys in a private header file) */
function curlGet(url){return new Promise((res,rej)=>{
 if(!hdrFile){hdrFile=path.join(require('os').tmpdir(),`alpaca-h-${process.pid}.txt`);fs.writeFileSync(hdrFile,`APCA-API-KEY-ID: ${KEY}\nAPCA-API-SECRET-KEY: ${SEC}\n`,{mode:0o600})}
 require('child_process').execFile('curl',['-sS','--connect-timeout','10','--max-time','25','-H','@'+hdrFile,'-w','\n%{http_code}',url],{maxBuffer:64<<20},(err,out)=>{
  if(err)return rej(new Error(String(err.message||err).trim().split('\n').pop().slice(0,160)));const i=out.lastIndexOf('\n');res({status:+out.slice(i+1),text:out.slice(0,i)})})})}
process.on('exit',()=>{try{if(hdrFile)fs.rmSync(hdrFile,{force:true})}catch(e){}});
async function fetchText(url){
 if(!useCurl){try{const r=await fetch(url,{headers:{'APCA-API-KEY-ID':KEY,'APCA-API-SECRET-KEY':SEC},signal:AbortSignal.timeout(30e3)});return{status:r.status,text:await r.text()}}
  catch(e){const fe=why(e);try{const c=await curlGet(url);useCurl=true;log(`Node's fetch could not reach Alpaca (${fe}); curl could, so curl is used from here on.`);return c}
   catch(e2){const x=new Error(`Alpaca could not be reached: ${fe}; curl: ${e2.message}`);x.net=true;throw x}}}
 try{return await curlGet(url)}catch(e){const x=new Error('Alpaca could not be reached with curl: '+e.message);x.net=true;throw x}}
async function get(url){for(let i=0;;i++){requests++;let r;
 try{r=await fetchText(url)}catch(e){if(i<2){await sleep(3e3*(i+1));continue}throw e}
 if(r.status===200)return JSON.parse(r.text);
 if((r.status===429||r.status>=500)&&i<3){await sleep(10e3*(i+1));continue}
 throw new Error(`Alpaca answered HTTP ${r.status}`)}}
const toAp=s=>s.replace('-','.'),fromAp=s=>s.replace('.','-');
/* news for these stocks between two dates (inclusive), oldest first */
async function newsBetween(syms,from,to,cap=150){const out=[];let tok=null,pg=0;
 do{const j=await get(`${BASE}/v1beta1/news?symbols=${syms.map(s=>encodeURIComponent(toAp(s))).join(',')}&start=${from}&end=${shift(to,1)}&limit=50&sort=asc&include_content=false${tok?'&page_token='+encodeURIComponent(tok):''}`);
  for(const n of (j&&Array.isArray(j.news)?j.news:[])){const u=String(n.url||'');const t=Date.parse(n.created_at||'');if(!/^https:\/\//.test(u)||!isFinite(t))continue;
   out.push({h:clean(n.headline,220),s:clean(n.summary,500),t,d:nyDay(t),u,src:clean(n.source,40),sy:[...new Set((Array.isArray(n.symbols)?n.symbols:[]).map(fromAp))]})}
  tok=j&&j.next_page_token||null;pg++}while(tok&&out.length<cap&&pg<4);
 return out}
/* each stock's biggest up day in a window (the day its own news most likely hit) */
async function bigDays(syms,from,to){const o={};
 try{let tok=null,pg=0;const bars={};
  do{const j=await get(`${BASE}/v2/stocks/bars?symbols=${syms.map(s=>encodeURIComponent(toAp(s))).join(',')}&timeframe=1Day&start=${shift(from,-6)}&end=${shift(to,1)}&limit=10000&adjustment=split&feed=sip${tok?'&page_token='+encodeURIComponent(tok):''}`);
   for(const k in (j&&j.bars)||{})(bars[fromAp(k)]=bars[fromAp(k)]||[]).push(...j.bars[k]);tok=j&&j.next_page_token||null;pg++}while(tok&&pg<5);
  for(const s in bars){const b=bars[s].filter(x=>x&&typeof x.c==='number').sort((a,c)=>String(a.t).localeCompare(String(c.t)));let best=null;
   for(let i=1;i<b.length;i++){const d=String(b[i].t).slice(0,10);if(d<from||d>to)continue;const r=b[i].c/b[i-1].c-1;if(r>=0.05&&(!best||r>best.r))best={d,r:Math.round(r*100)}}
   if(best)o[s]=best}}catch(e){log('price check skipped: '+e.message)}
 return o}

/* ---------- picking the headlines that explain the move ---------- */
const NOISE=/(stocks? (moving|to watch)|movers|pre-?market session|after-?hours|mid-?day|midday|unusual options|options activity|whale|52-week|new (all-time )?highs? list|short interest|analyst ratings?|insider (buy|sell)|earnings preview|ahead of (its )?earnings|what to expect|dividend|top (gainers|losers)|trending|market (update|wrap)|is it time to buy|should you buy|better buy|zacks rank|technical analysis|price over earnings|p\/e ratio|here's how much|if you invested)/i;
const CAT=/(earnings|results|quarter|\bq[1-4]\b|revenue|sales|guidance|outlook|forecast|raises?|beats?|tops estimates|record|approv|\bfda\b|trial|phase [123]|data|contract|award|order|deal|agreement|partner|acquir|acquisition|merger|buyout|takeover|launch|unveil|\bipo\b|tariff|\bban\b|executive order|policy|subsid|stake|invest|upgrade|s&p 500|index|split|offering|backlog|demand)/i;
const EXPL=/(why .{0,60}(stock|shares)|what's going on|shares (are )?(trading|moving) (higher|lower)|soar|surge|jump|rall(y|ies)|spike|skyrocket|climb|\bpop)/i;
function rank(news,J,bd){const T=new Set(J.syms),ref=J.sig||J.tr;const seen=new Set(),out=[];
 for(const n of news){if(seen.has(n.u))continue;seen.add(n.u);const ts=n.sy.filter(s=>T.has(s));if(!ts.length)continue;let sc=Math.min(ts.length,4)*3;
  if(n.sy.length>8)sc-=6;if(NOISE.test(n.h))sc-=8;if(CAT.test(n.h))sc+=4;if(EXPL.test(n.h))sc+=3;if(n.s&&CAT.test(n.s))sc+=1;
  for(const s of ts)if(bd[s]&&Math.abs(dayDiff(n.d,bd[s].d))<=1){sc+=6;break}
  const dd=dayDiff(n.d,ref);sc+=dd>=-7&&dd<=1?3:dd<=3&&dd>=-14?1:0;
  out.push({...n,ts,sc})}
 return out.sort((a,b)=>b.sc-a.sc||a.t-b.t)}
const gnews=(J)=>{const names=J.syms.slice(0,3).map(s=>`"${s}"`).join(' OR ');const d=J.sig||J.tr;
 return `https://news.google.com/search?q=${encodeURIComponent(`(${names}) stock after:${shift(d,-6)} before:${shift(d,2)}`)}&hl=en-US&gl=US&ceid=US%3Aen`};

/* ---------- what the page knows about one wave ---------- */
function facts(J){const w=J.w,sx=Array.isArray(w[26])?w[26]:null,x=J.x||{};
 const L=((x.rw||[])[0]||[]).map(r=>({s:r[0],g:r[1],sh:r[2]})),O=((x.rw||[])[1]||[]).map(r=>({s:r[0],g:r[1],sh:r[2]}));
 const burst=sx?sx[2].slice().sort((a,b)=>b[1]-a[1]).map(b=>({s:b[0],r:b[1]})):[];
 return{tr:w[1],sig:w[2],core:w[3],pk:w[4],anc:w[5],ancB:w[6],b50:w[7],mxL:w[9],liq:w[10],g:w[11],gs:w[12],moved:w[13],dd:w[14],
  rs:sx?sx[1]:null,lead:sx?sx[3]:null,liqS:sx?sx[4]:null,ext:sx?sx[5]:null,spy:sx?sx[6]:null,burst,L,O,fx:w[27]&&typeof w[27]==='object'?w[27]:null}}
function dataText(J,F){const t=[];
 t.push(`Theme: ${J.name}${J.ind?` (industry: ${J.ind})`:''}. Stocks: ${J.members.join(', ')}.`);
 t.push(`Theme low ${fmtD(F.tr)}${F.sig?`, scanner signal ${fmtD(F.sig)}`:', no scanner signal yet'}${F.core?`, Rising from ${fmtD(F.core)}`:''}, peak ${J.type==='fail'?'after the signal':J.type==='arch'?'on':'so far'} ${fmtD(F.pk)}, basket ${pct(F.g)} from the low${F.sig&&F.gs!=null?` (${pct(F.gs)} from the signal)`:''}.`);
 if(F.burst.length)t.push(`Signal-day burst (3-day moves): ${F.burst.slice(0,6).map(b=>`${b.s} ${pct(b.r)}`).join(', ')}. Theme vs SPY over 20 days: ${pct(F.rs)}. Leading names at the signal: ${F.lead} of ${F.liqS}. SPY was ${F.spy?'above':'below'} its 50 EMA.`);
 if(F.L.length)t.push(`Leaders (gain from the low): ${F.L.map(l=>`${l.s} ${pct(l.g)}`).join(', ')}.`);
 if(F.O.length)t.push(`Other stocks: ${F.O.slice(0,10).map(l=>`${l.s} ${pct(l.g)}`).join(', ')}.`);
 if(J.type==='fail'&&F.fx)t.push(`It failed: the basket fell back under its 50 EMA and under the signal-day level on ${fmtD(F.b50)}, ${F.fx.days} trading days after the signal${F.fx.core?`, after only ${F.fx.core} days in Rising`:', without ever reaching Rising'}. SPY moved ${pct(F.fx.spyR)} over the same days.`);
 else if(F.ancB||F.b50)t.push(`It ended: ${F.anc} (top leader) closed below its 50 EMA${F.ancB?' on '+fmtD(F.ancB):''}${F.b50?`; the basket lost its 50 EMA on ${fmtD(F.b50)}`:''}. The basket is ${F.dd}% from its peak.`);
 else t.push(`Still running; stage now: ${J.stage||'n/a'}.`);
 if(J.earlier&&J.earlier.length)t.push(`Earlier waves of this theme: ${J.earlier.map(e=>`${e.tr.slice(0,4)} (${pct(e.g)} in ${months(e.tr,e.pk)}, low ${fmtD(e.tr)}, peak ${fmtD(e.pk)})`).join('; ')}.`);
 return t.join('\n')}

/* ---------- notes built from the headlines and the price data (no AI) ---------- */
const quote=n=>`${n.src?n.src.charAt(0).toUpperCase()+n.src.slice(1):host(n.u)} headline, ${fmtD(n.d)}: "${n.h.replace(/[.\s]+$/,'')}."`;
function firstSentence(s,h){if(!s)return '';const f=(s.match(/^.{20,300}?[.!?](\s|$)/)||[s.slice(0,240)])[0].trim();
 const a=f.toLowerCase().replace(/[^a-z0-9 ]/g,''),b=h.toLowerCase().replace(/[^a-z0-9 ]/g,'');return a.slice(0,40)===b.slice(0,40)?'':f}
function lessonTpl(J,F){const ld=F.L[0]?F.L[0].s:F.anc;const all=[...F.L,...F.O].sort((a,b)=>b.g-a.g);
 if(all.length>=3&&all[0].g>=30&&all[0].g>=2*Math.max(1,all[1].g))return `One stock is carrying it: ${all[0].s} is ${pct(all[0].g)} while the next best is ${pct(all[1].g)}. Treat it as a ${all[0].s} trade until 3 or more names are Leading.`;
 if((F.liq||0)<4)return `A thin theme: only ${F.liq} liquid names. Thin themes end fast, so watch ${ld}'s 50 EMA closely.`;
 if(J.stage==='crowded')return `Crowded: almost every name is Leading, so new buyers are late. Watch ${ld}, the top leader, for a close below its 50 EMA.`;
 if(F.spy===0)return `It fired while SPY was below its 50 EMA. Signals in a weak market fail more often unless the theme keeps beating SPY by 10% or more. Watch ${ld}'s 50 EMA.`;
 return `The wave ends when ${ld}, the top leader, closes below its 50 EMA or the basket loses its 50 EMA. Add on pullbacks only while 3 or more names stay Leading.`}
function hindsight(F){return `${F.sig?`The scanner fired on ${fmtD(F.sig)}, ${F.moved!=null?`${F.moved}% of the way up`:'early'}: buying then caught ${pct(F.gs)} of the ${pct(F.g)} move. `:''}The exit came when ${F.anc}, the top leader, closed below its 50 EMA${F.ancB?` on ${fmtD(F.ancB)}`:''}; the basket then fell to ${F.dd}% from its peak.`}
function nameTpl(J,R){const TH=[[/obesity|glp-?1|weight[- ]loss/i,'Obesity drugs'],[/alzheimer/i,"Alzheimer's drugs"],[/quantum/i,'Quantum computing'],[/nuclear|uranium|\bsmr\b|reactor/i,'Nuclear power'],[/drone/i,'Drones'],
  [/lithium/i,'Lithium'],[/rare earth/i,'Rare earths'],[/stablecoin|bitcoin|crypto|ethereum/i,'Crypto'],[/solar/i,'Solar'],[/satellite|rocket|space/i,'Space'],[/humanoid|robot/i,'Robotics'],[/data cent(er|re)/i,'Data centers'],
  [/cyber/i,'Cybersecurity'],[/gold|silver/i,'Precious metals'],[/\boil\b|crude|natural gas|\blng\b/i,'Oil and gas'],[/memory|dram|nand|\bhbm\b/i,'Memory chips'],[/optical|photonic|transceiver/i,'Optical networking'],
  [/semiconductor|\bchips?\b/i,'Chips'],[/cannabis|marijuana/i,'Cannabis'],[/restaurant/i,'Restaurants'],[/airline/i,'Airlines'],[/cruise/i,'Cruise lines'],[/casino|sports betting|igaming/i,'Betting'],
  [/electric vehicle|\bevs?\b/i,'EVs'],[/battery|batteries/i,'Batteries'],[/hydrogen|fuel cell/i,'Hydrogen'],[/steel/i,'Steel'],[/copper/i,'Copper'],[/tanker|shipping/i,'Shipping'],[/defen[cs]e|pentagon|missile/i,'Defense'],
  [/bank/i,'Banks'],[/insur/i,'Insurers'],[/homebuild|mortgage/i,'Homebuilders'],[/\bai\b|artificial intelligence/i,'AI']];
 for(const [re,lab] of TH){const by=new Set();for(const n of R.slice(0,40))if(re.test(n.h+' '+n.s))for(const s of n.ts)by.add(s);if(by.size>=2)return `${lab} (${J.syms.slice(0,2).join(', ')})`}
 return J.name}
function template(J,F,R){const key=R.find(n=>n.sc>=6)||R[0]||null;const syms=F.burst.length?F.burst.slice(0,3):F.L.slice(0,3).map(l=>({s:l.s,r:l.g}));
 const date=key?fmtD(key.d):fmtD(F.sig||F.tr);
 const what=key?`${quote(key)}${(t=>t?' '+t:'')(firstSentence(key.s,key.h))}`:`No news headline explains this move; the scanner found it from prices alone.`;
 let why='';
 if(J.type!=='fail'){
  why=F.sig?`${list(syms.map(b=>`${b.s} ${pct(b.r)}`))} moved in the 3 days to ${fmtD(F.sig)}, and the basket beat SPY by ${F.rs}% over 20 days${F.spy?'':' while SPY was below its 50 EMA'}. ${F.lead} of ${F.liqS} liquid names were Leading at the signal.`
   :`${list(F.L.map(l=>`${l.s} ${pct(l.g)}`))} led the move from the ${fmtD(F.tr)} low.`;
  const k2=key&&R.find(n=>n!==key&&n.sc>=6&&n.ts.some(s=>!key.ts.includes(s)));if(k2)why+=` Also in the news: ${quote(k2)}`}
 const url=key?key.u:gnews(J),src=key?`${host(key.u)} · note built from headlines`:'Google News search for that week';
 return{date,what,why,url,src,lesson:J.type==='fail'?'':lessonTpl(J,F),name:J.type==='auto'?nameTpl(J,R):'',compare:J.compare||'',by:'headlines'}}

/* ---------- Gemini ---------- */
let gCalls=0,gModel=GMODEL,gErr='',gOk=0,gStop=false;
async function gemini(prompt){
 const call=async m=>{gCalls++;const r=await fetch(`${GBASE}/models/${encodeURIComponent(m)}:generateContent`,{method:'POST',signal:AbortSignal.timeout(90e3),
   headers:{'content-type':'application/json','x-goog-api-key':GKEY},
   body:JSON.stringify({contents:[{role:'user',parts:[{text:prompt}]}],generationConfig:{temperature:0.3,responseMimeType:'application/json',maxOutputTokens:8192}})});
  const tx=await r.text();if(!r.ok){const e=new Error(`Gemini ${m} answered HTTP ${r.status}: ${tx.replace(/\s+/g,' ').slice(0,200)}`);e.status=r.status;throw e}
  const j=JSON.parse(tx);const c=j&&j.candidates&&j.candidates[0];const parts=c&&c.content&&c.content.parts||[];
  const text=parts.filter(p=>p&&typeof p.text==='string'&&!p.thought).map(p=>p.text).join('').trim();
  if(!text)throw new Error(`Gemini sent no text (${c&&c.finishReason||'no candidate'})`);
  return JSON.parse(text.replace(/^```(json)?\s*|\s*```$/g,''))};
 for(let i=0;i<3;i++){
  try{const o=await call(gModel);gOk++;return o}
  catch(e){if(!e.status&&!(e instanceof SyntaxError)&&e.cause)e.message=why(e);gErr=e.message;
   if(e.status===404||(e.status===400&&/model/i.test(e.message))){const alt=await pickModel();if(alt&&alt!==gModel){log(`model ${gModel} is not available, using ${alt}`);gModel=alt;continue}throw e}
   if(e.status===429&&(i>0||/quota|exhausted|per ?day/i.test(e.message))){gStop=true;throw e}
   if(e.status===429||e.status>=500||e instanceof SyntaxError){await sleep(e.status===429?20e3:5e3);continue}
   throw e}}
 throw new Error(gErr||'Gemini failed')}
/* when the configured model is retired: the newest "flash" text model this key can use */
async function pickModel(){try{const r=await fetch(`${GBASE}/models?pageSize=200`,{headers:{'x-goog-api-key':GKEY},signal:AbortSignal.timeout(30e3)});if(!r.ok)return null;
 const j=await r.json();const ok=(j.models||[]).filter(m=>m&&/(^|\/)gemini-[\w.-]*flash/.test(m.name)&&(m.supportedGenerationMethods||[]).includes('generateContent')&&!/(image|tts|audio|live|embed|vision|lite|preview|exp)/.test(m.name));
 const v=n=>{const m=/gemini-(\d+(?:\.\d+)?)/.exec(n);return m?+m[1]:0};ok.sort((a,b)=>v(b.name)-v(a.name));return ok.length?ok[0].name.replace(/^models\//,''):null}catch(e){return null}}
const STYLE=`Write plain English for a swing trader: short sentences, no hype, no markdown, no advice to buy or sell. Use only the facts in the data and the headlines; never invent numbers, dates or events. If the headlines do not explain the move, say that plainly and keep to what the price data shows.`;
function heads(R){return R.slice(0,24).map((n,i)=>`${i+1}. [${n.d}] ${n.ts.join(',')} | ${n.h}${n.src?` (${n.src})`:''}${n.s?`\n   ${n.s.slice(0,300)}`:''}\n   ${n.u}`).join('\n')}
function prompt(J,F,R){
 if(J.type==='fail')return `You write a short catalyst note for a failed signal in a swing-trading theme scanner. The scanner flagged a burst in this theme, but it broke down before becoming a real wave.
${dataText(J,F)}

Headlines from the days around the signal (the only news you may use):
${heads(R)||'none'}

Reply with only a JSON object:
{"date": "the date of the news that drove the burst, like \\"Aug 12, 2026\\", from the headlines (or the signal date if none fits)",
 "what": "1 or 2 sentences: what the news was around the signal, and how big the burst was",
 "url": "the link of the one headline that best supports it, copied exactly from the list, or \\"\\" if none fits"}
${STYLE}`;
 return `You write the catalyst note for one ${J.type==='auto'?'theme the scanner found by itself':'wave of a theme'} in a swing-trading theme scanner. A theme is a basket of related US stocks; a wave is its run from a low to a peak.
${dataText(J,F)}

Headlines from around the low and the signal (the only news you may use):
${heads(R)||'none'}

Reply with only a JSON object:
{${J.type==='auto'?`"name": "a short, narrow theme name of 2 to 5 words that says what ties these stocks together, like \\"Thyroid eye disease biotech\\" or \\"Cybersecurity platforms\\", not a broad industry",\n `:''}"date": "the date of the key catalyst, like \\"May 6, 2026\\", from the headlines",
 "what": "1 or 2 sentences on what happened",
 "why": "1 or 2 sentences on why that moved these stocks together",
 "url": "the link of the one headline that best supports this, copied exactly from the list, or \\"\\" if none fits",
 "compare": "${J.earlier&&J.earlier.length?'1 sentence comparing this wave with the earlier waves listed above (size, speed, what drove them)':'\"\"'}",
 "lesson": "1 sentence on what to watch next, such as which leader to watch for a close below its 50 EMA"}
${STYLE}`}
function hindsightPrompt(J,F,note){return `A wave of a theme in a swing-trading scanner has ended. Write its lesson in hindsight.
${dataText(J,F)}
Catalyst note written while it ran: ${note.what} ${note.why}

Reply with only a JSON object: {"lesson": "1 or 2 sentences: how it ended, which leader cracked first, and what a trader should take from it next time"}
${STYLE}`}
function checkDate(s,R,F){const m=/([A-Z][a-z]{2})[a-z]*\.? (\d{1,2}),? (\d{4})/.exec(String(s||''));if(!m)return null;const mo=MO.indexOf(m[1]);if(mo<0)return null;
 const d=`${m[3]}-${String(mo+1).padStart(2,'0')}-${String(+m[2]).padStart(2,'0')}`;if(!DAY.test(d)||isNaN(dnum(d))||d>TODAY||d<shift(F.tr,-60))return null;
 return R.length&&!R.some(n=>Math.abs(dayDiff(n.d,d))<=3)?null:fmtD(d)}
async function aiNote(J,F,R,T){if(!GKEY||gStop||gCalls>=GMAX)return null;
 J.aiTried=true;
 try{const o=await gemini(prompt(J,F,R));if(!o||typeof o!=='object')throw new Error('not a JSON object');
  const links=new Set(R.slice(0,24).map(n=>n.u));const u=typeof o.url==='string'&&links.has(o.url.trim())?o.url.trim():'';
  const what=clean(o.what,600),why=clean(o.why,600);if(what.length<20||(J.type!=='fail'&&why.length<20))throw new Error('answer too short');
  const key=u?R.find(n=>n.u===u):null;
  const note={date:checkDate(o.date,R,F)||(key?fmtD(key.d):T.date),what,why:J.type==='fail'?'':why,url:u||T.url,
   src:`${host(u||T.url)||'news'} · note by Gemini`,lesson:clean(o.lesson,400)||T.lesson,compare:clean(o.compare,400)||T.compare,by:'gemini',model:gModel};
  if(J.type==='auto'){const nm=clean(o.name,50);note.name=nm&&nm.split(' ').length<=7?`${nm} (${J.syms.slice(0,2).join(', ')})`:T.name}
  return note}
 catch(e){log(`Gemini could not write the note for ${J.label}: ${e.message}`);gErr=e.message;return null}}

/* ---------- the work list ---------- */
(async()=>{
 if(!KEY||!SEC){log('no Alpaca keys, nothing to do');return}
 const P=pageData(),cur=readDoc('cur')||{},packs=readDoc('packs')||{},alist=readDoc('list')||[];
 const N=readDoc('notes')||{};N.cur=N.cur||{};N.fail=N.fail||{};N.done=N.done||{};N.done.waves=N.done.waves||{};N.done.fails=N.done.fails||{};
 const story=readDoc('story')||{};
 const staticFail=new Set((P.fail.w||[]).map(r=>r[0]+'|'+r[2]));
 const staticCur=(P.cur&&P.cur.txt)||{};
 const staticStory=(P.auto&&P.auto.story)||{};const staticTr={},staticPrev={};
 for(const k in (P.auto&&P.auto.packs)||{}){const p=P.auto.packs[k];if(p&&p.ws&&p.ws.length){staticTr[k]=last(p.ws).w[1];if(p.ws.length>1)staticPrev[k]=p.ws[p.ws.length-2].w[1]}}
 /* Claude's notes for the first two radar themes travel with the page; keep them in the shared doc too */
 for(const k in staticStory)if(!story[k]){const s=staticStory[k];story[k]={...s,tr:staticTr[k]||null,by:'claude',prev:s.prev?{...s.prev,tr:staticPrev[k]||null}:null}}
 const metaName=k=>(P.meta[k]&&P.meta[k].name)||k;
 const earlier=k=>(P.waves||[]).filter(r=>r[0]===k&&!r[25]&&!r[29]).map(r=>({tr:r[1],pk:r[4],g:r[11]})).sort((a,b)=>a.tr.localeCompare(b.tr));
 const overlapsHistory=(k,w)=>(P.waves||[]).some(r=>r[0]===k&&!r[25]&&r[1]<=(w[6]||w[7]||w[4])&&(r[6]||r[7]||r[4])>=w[1]);
 const retry=n=>GKEY&&n&&n.by==='headlines'&&(n.tries||0)<3&&NOW-(n.tried||0)>3*3600e3;
 const jobs=[];
 const membersOf=(k,x)=>{const t=(P.thm[k]&&P.thm[k].t)||[];return t.length?t:[...((x.rw||[])[0]||[]),...((x.rw||[])[1]||[])].map(r=>r[0])};
 const symsOf=(F)=>[...new Set([...F.burst.slice(0,6).map(b=>b.s),...F.L.map(l=>l.s),...F.O.slice(0,2).map(l=>l.s)])].filter(s=>SYMOK.test(s)).slice(0,10);
 /* 1) running waves of tracked themes */
 for(const k in cur){const p=cur[k];if(!p||!Array.isArray(p.ws)||!p.ws.length)continue;const x=last(p.ws),w=x.w;
  if(!(p.run&&w[2]&&!w[6]&&!w[7]))continue;if(staticCur[k]&&staticCur[k].tr===w[1])continue;
  const n=N.cur[k];if(n&&n.tr===w[1]&&!retry(n))continue;
  jobs.push({type:'cur',k,w,x,stage:p.stage,name:metaName(k),members:membersOf(k,x),earlier:earlier(k),pri:0,label:`${metaName(k)} wave from ${w[1]}`})}
 /* 2) themes the radar added */
 for(const d of alist){if(!d||d.off)continue;const p=packs[d.k];if(!p||!Array.isArray(p.ws)||!p.ws.length)continue;const x=last(p.ws),w=x.w;const s=story[d.k];
  if(s&&s.tr===w[1]&&!retry(s))continue;
  jobs.push({type:'auto',k:d.k,w,x,stage:p.stage,name:d.name,ind:d.ind,members:d.t,earlier:p.ws.slice(0,-1).filter(e=>e&&e.w&&e.w[1]).map(e=>({tr:e.w[1],pk:e.w[4],g:e.w[11]})),pri:0,label:`new theme ${d.name}`})}
 /* 3) failed signals the page found after its last build, newest first */
 const fl=[];for(const k in cur)for(const f of (cur[k]&&cur[k].fails)||[]){const w=f&&f.w;if(!w||!DAY.test(w[2]||''))continue;const key=k+'|'+w[2];if(staticFail.has(key))continue;
  const n=N.fail[key];if(n&&!retry(n))continue;fl.push({type:'fail',k,w,x:f,key,name:metaName(k),members:membersOf(k,f),earlier:[],pri:1,label:`${metaName(k)} failed signal ${w[2]}`})}
 fl.sort((a,b)=>b.w[2].localeCompare(a.w[2]));jobs.push(...fl);
 /* 4) ended waves of tracked themes in the record without a note (a wave that started and ended between two runs) */
 for(const key of Object.keys(N.done.waves).sort().reverse()){const a=N.done.waves[key];if(!a||a.auto||!Array.isArray(a.w)||(a.cx&&!retry(a)))continue;
  jobs.push({type:'arch',key,k:a.k,w:a.w,x:a,stage:'',name:metaName(a.k),members:membersOf(a.k,a),earlier:earlier(a.k).filter(e=>e.tr<a.w[1]),pri:2,label:`${metaName(a.k)} ended wave from ${a.w[1]}`})}

 let done=0,errors=0,net=0;const wrote=[];
 for(const J of jobs){if(done>=MAXJOBS)break;if(net>=2){log('Alpaca news cannot be reached right now; the other notes wait for the next run.');break}done++;
  try{const F=facts(J);J.syms=symsOf(F);if(!J.syms.length)J.syms=J.members.slice(0,8);J.tr=F.tr;J.sig=F.sig;
   J.compare=J.earlier&&J.earlier.length?`Wave ${J.earlier.length+1} of this theme. Earlier: ${J.earlier.map(e=>`${e.tr.slice(0,4)} (${pct(e.g)} in ${months(e.tr,e.pk)})`).join(', ')}.`:'';
   const ref=F.sig||F.tr;let news=await newsBetween(J.syms,shift(ref,-7),shift(ref,2),120);
   if(F.sig&&dayDiff(F.sig,F.tr)>10)news=news.concat(await newsBetween(J.syms,shift(F.tr,-2),shift(F.tr,6),60));
   if(news.length<3)news=news.concat(await newsBetween(J.syms,shift(ref,-30),shift(ref,5),100));
   const bd=await bigDays(J.syms,F.tr,shift(ref,2));
   const R=rank(news,J,bd);const T=template(J,F,R);const A=await aiNote(J,F,R,T);const note=A||T;
   /* a note Gemini did not get to (its limit for this run) is tried again on the next run; one it failed on, 3 hours later, 3 times at most */
   const pn=(J.type==='fail'?N.fail[J.key]:J.type==='arch'?N.done.waves[J.key]:(o=>o&&o.tr===F.tr?o:null)(J.type==='cur'?N.cur[J.k]:story[J.k]))||{};
   const tries=A?0:(pn.tries||0)+(J.aiTried?1:0),tried=J.aiTried?NOW:(pn.tried||0);
   const cx=[note.date,note.what,note.why,note.url,note.compare||'',note.src];
   if(J.type==='cur')N.cur[J.k]={tr:F.tr,cx,lesson:note.lesson,by:note.by,at:NOW,tries,tried};
   else if(J.type==='fail')N.fail[J.key]={cat:note.what,cx:[note.date,note.what,'',note.url,'',note.src],by:note.by,at:NOW,tries,tried};
   else if(J.type==='arch')Object.assign(N.done.waves[J.key],{cx,by:note.by,tries,tried});
   else{const old=story[J.k];const prev=old&&old.tr&&old.tr!==F.tr&&old.cx?{cx:old.cx,end:old.end||'',lesson:old.lesson||'',tr:old.tr}:(old&&old.prev)||null;
    story[J.k]={name:note.name||J.name,cx:[note.date,note.what,note.why,note.url,note.src],lesson:note.lesson,at:NOW,tr:F.tr,by:note.by,tries,tried,prev}}
   wrote.push(`${J.label} (${note.by})`)}
  catch(e){errors++;if(e.net)net++;log(`could not write the note for ${J.label}: ${e.message}`);
   const mark=o=>o?{...o,tried:NOW}:o;if(J.type==='fail'&&N.fail[J.key])N.fail[J.key]=mark(N.fail[J.key])}}

 /* ---------- the permanent record ---------- */
 const D=N.done;let rec=0;
 const noteFor=(k,tr)=>{const s=staticCur[k];if(s&&s.tr===tr)return{cx:s.cx,lesson:s.lesson,by:'claude'};const n=N.cur[k];if(n&&n.tr===tr)return{cx:n.cx,lesson:n.lesson,by:n.by};return null};
 for(const k in cur){const p=cur[k];if(!p||!Array.isArray(p.ws))continue;
  for(const x of p.ws){const w=x&&x.w;if(!w||!w[2]||!(w[6]||w[7])||!big(w)||overlapsHistory(k,w))continue;const key=k+'|'+w[1];const old=D.waves[key];
   /* only waves that were still running after the page was built: older ones were left out of Theme history on purpose */
   if(!old&&[w[6],w[7]].filter(Boolean).sort()[0]<=P.asof)continue;
   const n=noteFor(k,w[1])||(old&&old.cx?{cx:old.cx,lesson:old.lesson,by:old.by}:null);
   D.waves[key]={...(old||{}),k,w,ch:x.ch,rw:x.rw,cx:n?n.cx:null,lesson:old&&old.hl?old.lesson:(n?n.lesson:''),hl:old&&old.hl||0,by:n?n.by:'',at:old?old.at:NOW};if(!old)rec++}
  /* a wave that came back to life is running again: it leaves the record */
  const x=last(p.ws||[]);if(x&&p.run)for(const key of Object.keys(D.waves))if(key===k+'|'+x.w[1])delete D.waves[key]}
 for(const d of alist){const p=d&&packs[d.k];if(!p||!Array.isArray(p.ws))continue;const s=story[d.k];
  for(const x of p.ws){const w=x&&x.w;if(!w||!w[2]||!(w[6]||w[7])||!big(w))continue;const key=d.k+'|'+w[1];const old=D.waves[key];
   const src=s&&s.tr===w[1]?{cx:s.cx,lesson:s.lesson,by:s.by}:s&&s.prev&&s.prev.cx&&(s.prev.tr?s.prev.tr===w[1]:s.tr!==w[1])?{cx:s.prev.cx,lesson:s.prev.lesson,by:s.by}:null;
   D.waves[key]={...(old||{}),k:d.k,auto:1,name:(s&&s.name)||d.name,w,ch:x.ch,rw:x.rw,cx:src?src.cx:(old&&old.cx)||null,lesson:old&&old.hl?old.lesson:(src?src.lesson:''),hl:old&&old.hl||0,by:src?src.by:(old&&old.by)||'',at:old?old.at:NOW};if(!old)rec++}}
 /* hindsight lessons for ended waves (Gemini when it can, otherwise from the numbers) */
 for(const key of Object.keys(D.waves)){const a=D.waves[key];if(a.hl===2||(a.hl===1&&!(GKEY&&(a.ht||0)<3&&NOW-(a.htt||0)>3*3600e3)))continue;const J={type:'done',k:a.k,w:a.w,x:a,name:a.name||metaName(a.k),members:[],earlier:a.auto?[]:earlier(a.k).filter(e=>e.tr<a.w[1]),label:`ended wave ${key}`};
  const F=facts(J);let l=null;
  if(GKEY&&!gStop&&gCalls<GMAX){a.ht=(a.ht||0)+1;a.htt=NOW;try{const o=await gemini(hindsightPrompt(J,F,{what:a.cx?a.cx[1]:'',why:a.cx?a.cx[2]:''}));l=clean(o&&o.lesson,500)}catch(e){log('Gemini could not write the hindsight lesson: '+e.message)}}
  if(l){a.lesson=l;a.hl=2}else if(!a.hl){a.lesson=hindsight(F);a.hl=1}}
 /* failed signals: keep every one; one that recovered (gone from the page's window) leaves the record */
 const live=new Set();
 for(const k in cur){const p=cur[k];for(const f of (p&&p.fails)||[]){const w=f&&f.w;if(!w||!DAY.test(w[2]||''))continue;const key=k+'|'+w[2];if(staticFail.has(key))continue;live.add(key);
   const n=N.fail[key];if(!D.fails[key])rec++;D.fails[key]={w,ch:f.ch,rw:f.rw,cat:n?n.cat:'',cx:n?n.cx:null,by:n?n.by:'',at:(D.fails[key]&&D.fails[key].at)||NOW}}}
 for(const key of Object.keys(D.fails)){const [k,d]=key.split('|');const p=cur[k];if(p&&p.fwin&&d>=p.fwin&&!live.has(key))delete D.fails[key];
  else if(!live.has(key)&&N.fail[key]&&!D.fails[key].cx){D.fails[key].cat=N.fail[key].cat;D.fails[key].cx=N.fail[key].cx}}
 for(const key of Object.keys(N.fail))if(!live.has(key)&&!D.fails[key])delete N.fail[key];

 /* status for the page and the daily health check */
 const waiting=[];
 for(const k in cur){const p=cur[k],x=p&&p.ws&&last(p.ws);if(!x)continue;const w=x.w;if(p.run&&w[2]&&!w[6]&&!w[7]&&!(staticCur[k]&&staticCur[k].tr===w[1])&&!(N.cur[k]&&N.cur[k].tr===w[1]))waiting.push({name:metaName(k),since:w[2]})}
 for(const d of alist){const p=d&&!d.off&&packs[d.k];if(!p||!p.ws||!p.ws.length)continue;const s=story[d.k];if(!(s&&s.tr===last(p.ws).w[1]))waiting.push({name:d.name,since:d.born})}
 N.status={at:NOW,by:GKEY?(gOk?'Gemini':gCalls?'headlines (Gemini failed)':'Gemini'):'headlines',model:GKEY?gModel:'',waiting,err:gErr?gErr.slice(0,200):'',
  counts:{cur:Object.keys(N.cur).length,fail:Object.keys(N.fail).length,waves:Object.keys(D.waves).length,fails:Object.keys(D.fails).length}};
 /* write only what changed, so a quiet run adds nothing to the next commit */
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);const bare=o=>o?{...o,status:{...(o.status||{}),at:0}}:o;
 if(!same(bare(readDoc('notes')),bare(N)))writeDoc('notes',N);
 if(Object.keys(story).length&&!same(readDoc('story'),story))writeDoc('story',story);
 log(`${wrote.length} note${wrote.length===1?'':'s'} written${wrote.length?': '+wrote.join('; '):''}. ${rec} new in the record. ${jobs.length-done>0?`${jobs.length-done} left for the next run. `:''}${requests} Alpaca requests, ${gCalls} Gemini calls${errors?`, ${errors} errors`:''}.`);
})().catch(e=>{console.log('::error::notes: '+String(e&&e.stack||e).slice(0,800));process.exitCode=1});
