/* Catalyst notes for the website, written in the cloud after each price update (no Claude, no Mac app).
   For every wave, new theme or failed signal that the scanner found on its own and that has no note yet, it collects
   news headlines from around the theme's low and its signal (a Google News search by company name, the main source,
   plus Alpaca's news, whose archive only starts in May 2026), then:
   - with a GEMINI_API_KEY secret: Gemini writes the note (date, what happened, why it moved the stocks, the news link,
     a lesson) from those headlines and the price data only; the answer is checked (the link must be one of the
     headlines, picked by its number, the date must be real) before it is used;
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
/* the free plan allows few Flash calls a day (20 in late 2026) but many more Flash-Lite calls: Lite takes over when Flash runs out */
const GLITE=(process.env.GEMINI_LITE_MODEL||'').trim()||'gemini-flash-lite-latest';
const GWAIT=(+process.env.GEMINI_TIMEOUT_S||60)*1e3;   /* a normal answer takes 20 to 40 s */
const NOW=+process.env.LOOP_NOW||(process.env.FAKE_NOW?Date.parse(process.env.FAKE_NOW):Date.now());
const MAXJOBS=+process.env.NOTES_MAX||10;      /* notes written per run (each needs 2 or 3 Alpaca requests) */
const GMAX=+process.env.GEMINI_MAX||6;         /* Gemini calls per run, well inside the free plan */
const BUDGET=(+process.env.NOTES_BUDGET_S||300)*1e3; /* no new note is started after 5 minutes: the next price update comes first */
const GN=(process.env.GNEWS_URL||'https://news.google.com').replace(/\/+$/,'');
const GN_ON=process.env.NOTES_GNEWS!=='0';
const NASDAQ=(process.env.NASDAQ_URL||'https://api.nasdaq.com').replace(/\/+$/,'');
const CACHE=path.resolve(process.env.SCANNER_CACHE||path.join(require('os').homedir(),'.cache','theme-scanner'));
const UA='Mozilla/5.0 (compatible; theme-scan notes)';
const T0=Date.now();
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
  apOk++;tok=j&&j.next_page_token||null;pg++}while(tok&&out.length<cap&&pg<4);
 return out}
let apOk=0,apDown=false;
async function apNews(syms,from,to,cap){if(apDown)return [];
 try{return await newsBetween(syms,from,to,cap)}
 catch(e){if(e.net){apDown=true;log(`${e.message}. Alpaca's news and prices are skipped for the rest of this run.`)}else log(`Alpaca news: ${e.message}`);return []}}
/* each stock's biggest up day in a window (the day its own news most likely hit) */
async function bigDays(syms,from,to){const o={};if(apDown)return o;
 try{let tok=null,pg=0;const bars={};
  do{const j=await get(`${BASE}/v2/stocks/bars?symbols=${syms.map(s=>encodeURIComponent(toAp(s))).join(',')}&timeframe=1Day&start=${shift(from,-6)}&end=${shift(to,1)}&limit=10000&adjustment=split&feed=sip${tok?'&page_token='+encodeURIComponent(tok):''}`);
   for(const k in (j&&j.bars)||{})(bars[fromAp(k)]=bars[fromAp(k)]||[]).push(...j.bars[k]);tok=j&&j.next_page_token||null;pg++}while(tok&&pg<5);
  for(const s in bars){const b=bars[s].filter(x=>x&&typeof x.c==='number').sort((a,c)=>String(a.t).localeCompare(String(c.t)));let best=null;
   for(let i=1;i<b.length;i++){const d=String(b[i].t).slice(0,10);if(d<from||d>to)continue;const r=b[i].c/b[i-1].c-1;if(r>=0.05&&(!best||r>best.r))best={d,r:Math.round(r*100)}}
   if(best)o[s]=best}}catch(e){if(e.net)apDown=true;log('price check skipped: '+e.message)}
 return o}

/* ---------- company names and industries: Nasdaq's stock list, which the page's radar saves each day ---------- */
const NAMES={},INDS={};
const LEGAL=/[\s,]+(inc|incorporated|corp|corporation|co|company|ltd|limited|plc|p\.l\.c|s\.?a|n\.?v|se|ag|asa|oyj|s\.?p\.?a|l\.?p|llc|l\.l\.c)\.?$/i;
const BRANDISH=/[\s,]+(holdings?|group|technologies|technology|international|enterprises|industries)\.?$/i;
function shortName(raw){let s=String(raw||'').replace(/\((the|new)\)/ig,' ').replace(/\s+/g,' ').trim();
 s=s.replace(/\s+(-\s+)?(Class [A-C]\b|Series [A-C]\b|Common Stock|Common Shares?|Ordinary Shares?|American Depositary|Depositary Shares?|Sponsored ADR|ADRs?\b|Subordinate Voting|Voting Shares|Units?\b|Warrants?\b).*$/i,'');
 for(let i=0;i<5;i++){let t=s.replace(LEGAL,'');if(t===s){t=s.replace(BRANDISH,'');if(t.replace(/[^A-Za-z0-9]/g,'').length<5)t=s}if(t===s||!t.trim())break;s=t}
 s=s.replace(/^the\s+/i,'').replace(/[,.\s]+$/,'').replace(/[‘’]/g,"'");
 return s.split(' ').slice(0,3).join(' ').slice(0,40)}
async function loadNames(){const dir=path.join(CACHE,'theme-scanner-prices');let n=0;
 for(const ex of ['nasdaq','nyse']){let txt=null;
  try{const f=path.join(dir,`universe-${ex}.json`);if(NOW-fs.statSync(f).mtimeMs<30*864e5)txt=fs.readFileSync(f,'utf8')}catch(e){}
  if(!txt)try{const r=await fetch(`${NASDAQ}/api/screener/stocks?tableonly=true&limit=10000&download=true&exchange=${ex}`,{signal:AbortSignal.timeout(60e3),
    headers:{'user-agent':'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15','accept':'application/json, text/plain, */*','origin':'https://www.nasdaq.com','referer':'https://www.nasdaq.com/'}});
   if(r.ok)txt=await r.text()}catch(e){}
  try{for(const x of JSON.parse(txt).data.rows){const s=String(x.symbol||'').trim().replace('/','-');if(!SYMOK.test(s))continue;
    const nm=shortName(x.name);if(nm)NAMES[s]=nm;const ind=String(x.industry||'').split(':').pop().trim();if(ind)INDS[s]=ind.slice(0,60);n++}}catch(e){}}
 return n}

/* ---------- Google News search by company name (the main news source: Alpaca's news archive only starts in May 2026) ---------- */
let gnReq=0,gnErr=0,gnOk=0,gnOff=!GN_ON,gnLate=false;
const rxq=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const COMMON=/^(international|american|general|united|national|global|first|advanced|applied|super|western|southern|northern|eastern|royal|digital|energy|health|capital|pacific|atlantic|central|power|data|bank|china|texas|south|north|west|east|new)$/i;
const term=s=>NAMES[s]?`"${NAMES[s]}"`:s.length>=3?`"${s}"`:'';
const terms=J=>[...new Set(J.syms.map(term).filter(Boolean))].slice(0,5);
/* which of the theme's stocks a headline names: the company name, its first word when that is distinctive, or the ticker */
function tagger(syms){const pats=syms.map(s=>{const n=NAMES[s],a=[];const W=x=>new RegExp(`(^|[^A-Za-z0-9])${rxq(x)}(?![A-Za-z0-9])`,'i');
  if(n){a.push(W(n));const w=n.split(' ')[0];if(n.includes(' ')&&w.replace(/[^A-Za-z]/g,'').length>=5&&!COMMON.test(w))a.push(W(w))}
  if(s.length>=3)a.push(new RegExp(`(^|[^A-Za-z0-9$])\\$?${rxq(s)}(?![A-Za-z0-9])`));a.push(new RegExp(`[(:]${rxq(s)}\\)`));return [s,a]});
 return h=>pats.filter(([,a])=>a.some(re=>re.test(h))).map(([s])=>s)}
const ent=s=>s.replace(/&#(\d+);/g,(m,d)=>String.fromCharCode(+d)).replace(/&#x([0-9a-f]+);/gi,(m,h)=>String.fromCharCode(parseInt(h,16)))
 .replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&');
function rssItems(xml){const out=[];
 for(const m of String(xml||'').matchAll(/<item>([\s\S]*?)<\/item>/g)){const it=m[1];
  const g=k=>{const x=new RegExp(`<${k}(?:\\s[^>]*)?>([\\s\\S]*?)</${k}>`).exec(it);return x?ent(x[1].replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g,'')).trim():''};
  let h=g('title').replace(/[‘’]/g,"'");const src=g('source');if(src&&h.endsWith(' - '+src))h=h.slice(0,-(src.length+3));
  const u=g('link').replace('://news.google.com/rss/articles/','://news.google.com/articles/'),t=Date.parse(g('pubDate'));
  if(!/^https:\/\//.test(u)||!isFinite(t)||h.length<12)continue;out.push({h:clean(h,220),s:'',t,d:nyDay(t),u,src:clean(src,40),sy:[],g:1})}
 return out}
async function gnewsBetween(J,from,to){if(gnOff)return [];const tm=terms(J);if(!tm.length)return [];
 const q=`(${tm.join(' OR ')}) stock after:${shift(from,-1)} before:${shift(to,1)}`;
 const url=`${GN}/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;let err='';
 for(let i=0;i<3;i++){gnReq++;
  try{const r=await fetch(url,{headers:{'user-agent':UA,'accept':'application/rss+xml, application/xml, text/xml'},signal:AbortSignal.timeout(30e3)});
   const tx=r.status===200?await r.text():'';
   if(r.status===200&&/<rss[\s>]|<channel>/.test(tx)){gnOk++;const tag=tagger(J.syms);const out=rssItems(tx).filter(n=>n.d>=shift(from,-1)&&n.d<=shift(to,1));for(const n of out)n.sy=tag(n.h);await sleep(1500);return out}
   err=r.status===200?'the answer was not a news feed':`HTTP ${r.status}`;if(r.status!==429&&r.status<500&&r.status!==200)break}
  catch(e){err=why(e)}
  await sleep(4e3*(i+1))}
 if(++gnErr>=2){gnOff=true;log(`Google News could not be reached (${err}); ${gnLate?"it has been out for over a day, so the other notes this run use Alpaca's news only":'the notes that need it wait for the next run'}.`)}
 return []}

/* ---------- picking the headlines that explain the move ---------- */
const NOISE=/(stocks? (moving|to watch)|movers|pre-?market session|after-?hours|mid-?day|midday|unusual options|options activity|whale|52-week|new (all-time )?highs? list|short interest|analyst ratings?|insider (buy|sell)|insiders? (been )?(buying|selling)|earnings preview|ahead of (its )?earnings|what to expect|dividend|top (gainers|losers)|trending|market (update|wrap)|is it time to buy|should you buy|better buy|buy (it )?(now|today|before)|is it a buy|zacks rank|technical analysis|price over earnings|p\/e ratio|here's how much|if you invested|price (prediction|forecast)|stock forecast|where will .{0,40} be in|worth (the wait|buying)|(great|top) (momentum|value|growth|dividend) stock|earnings estimates|undervalued|overvalued|law firm|\bllp\b|investigation notice|investigates (claims|securities|potential|possible)|on behalf of (investors|shareholders)|class action|shareholder (alert|rights|reminder|notice)|securities (claims?|fraud|litigation)|investors (who|with losses)|encourages .{0,40}investors|reminds .{0,40}investors|lead plaintiff|filing deadline|to (report|announce|release|host|present|participate|webcast)\b|(earnings|results) (date|call|conference)|conference call|fireside chat|investor (conference|day) (on|at)|at the .{0,40}conference)/i;
const CAT=/(earnings|results|quarter|\bq[1-4]\b|revenue|sales|guidance|outlook|forecast|raises?|beats?|tops estimates|record|approv|\bfda\b|trial|phase [123]|data|contract|award|order|deal|agreement|partner|acquir|acquisition|merger|buyout|takeover|launch|unveil|\bipo\b|tariff|\bban\b|executive order|policy|subsid|stake|invest|upgrade|s&p 500|index|split|offering|backlog|demand)/i;
const EXPL=/(why .{0,60}(stock|shares)|what's going on|shares (are )?(trading|moving) (higher|lower)|soar|surge|jump|rall(y|ies)|spike|skyrocket|climb|\bpop)/i;
/* Google News results always name one of the stocks (the search asks for them), even when the headline does not */
function rank(news,J,bd){const T=new Set(J.syms),ref=J.sig||J.tr;const seen=new Set(),out=[];
 for(const n of news){const hk=n.h.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();if(seen.has(n.u)||seen.has(hk))continue;seen.add(n.u);seen.add(hk);
  const ts=n.sy.filter(s=>T.has(s));if(!ts.length&&!n.g)continue;let sc=Math.min(ts.length,4)*3+(n.g?1:0);
  if(n.sy.length>8)sc-=6;if(NOISE.test(n.h))sc-=8;if(CAT.test(n.h))sc+=4;if(EXPL.test(n.h))sc+=3;if(n.s&&CAT.test(n.s))sc+=1;
  for(const s of ts)if(bd[s]&&Math.abs(dayDiff(n.d,bd[s].d))<=1){sc+=6;break}
  const dd=dayDiff(n.d,ref);sc+=dd>=-7&&dd<=1?3:dd<=3&&dd>=-14?1:0;
  out.push({...n,ts,sc})}
 return out.sort((a,b)=>b.sc-a.sc||a.t-b.t)}
const gnews=(J)=>{const names=(terms(J).length?terms(J):J.syms.map(s=>`"${s}"`)).slice(0,3).join(' OR ');const d=J.sig||J.tr;
 return `https://news.google.com/search?q=${encodeURIComponent(`(${names}) stock after:${shift(d,-6)} before:${shift(d,2)}`)}&hl=en-US&gl=US&ceid=US%3Aen`};
/* who published it: Google gives the paper's name; Alpaca's source is now an aggregator, so the link's site says more */
const srcName=n=>n.g&&n.src?n.src:host(n.u)||n.src||'news';

/* ---------- what the page knows about one wave ---------- */
function facts(J){const w=J.w,sx=Array.isArray(w[26])?w[26]:null,x=J.x||{};
 const L=((x.rw||[])[0]||[]).map(r=>({s:r[0],g:r[1],sh:r[2]})),O=((x.rw||[])[1]||[]).map(r=>({s:r[0],g:r[1],sh:r[2]}));
 const burst=sx?sx[2].slice().sort((a,b)=>b[1]-a[1]).map(b=>({s:b[0],r:b[1]})):[];
 return{tr:w[1],sig:w[2],core:w[3],pk:w[4],anc:w[5],ancB:w[6],b50:w[7],mxL:w[9],liq:w[10],g:w[11],gs:w[12],moved:w[13],dd:w[14],
  rs:sx?sx[1]:null,lead:sx?sx[3]:null,liqS:sx?sx[4]:null,ext:sx?sx[5]:null,spy:sx?sx[6]:null,burst,L,O,fx:w[27]&&typeof w[27]==='object'?w[27]:null}}
function dataText(J,F){const t=[];const who=s=>NAMES[s]?`${s} (${NAMES[s]}${J.type==='auto'&&INDS[s]?`; ${INDS[s]}`:''})`:s;
 t.push(`Theme: ${J.name}${J.ind?` (industry: ${J.ind})`:''}. Stocks: ${J.members.slice(0,16).map(who).join(', ')}.`);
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
const quote=n=>{const w=srcName(n);const h=n.h.replace(/[.\s]+$/,'');return `${w.charAt(0).toUpperCase()+w.slice(1)} headline, ${fmtD(n.d)}: "${h}${/[?!]$/.test(h)?'':'.'}"`};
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
function template(J,F,R){const ref=F.sig||F.tr,near=n=>{const a=dayDiff(n.d,ref),b=dayDiff(n.d,F.tr);return a>=-10&&a<=2||J.type!=='fail'&&b>=-3&&b<=7};
 const key=R.find(n=>n.sc>=6&&near(n))||R.find(n=>n.sc>=6)||R.find(near)||R[0]||null;const syms=F.burst.length?F.burst.slice(0,3):F.L.slice(0,3).map(l=>({s:l.s,r:l.g}));
 const date=key?fmtD(key.d):fmtD(F.sig||F.tr);
 const what=key?`${quote(key)}${(t=>t?' '+t:'')(firstSentence(key.s,key.h))}`:`No news headline explains this move; the scanner found it from prices alone.`;
 let why='';
 if(J.type!=='fail'){
  why=F.sig?`${list(syms.map(b=>`${b.s} ${pct(b.r)}`))} moved in the 3 days to ${fmtD(F.sig)}, and the basket beat SPY by ${F.rs}% over 20 days${F.spy?'':' while SPY was below its 50 EMA'}. ${F.lead} of ${F.liqS} liquid names were Leading at the signal.`
   :`${list(F.L.map(l=>`${l.s} ${pct(l.g)}`))} led the move from the ${fmtD(F.tr)} low.`;
  const k2=key&&R.find(n=>n!==key&&n.sc>=6&&n.ts.some(s=>!key.ts.includes(s)));if(k2)why+=` Also in the news: ${quote(k2)}`}
 const url=key?key.u:gnews(J),src=key?`${srcName(key)} · note built from headlines`:'Google News search for that week';
 return{date,what,why,url,src,lesson:J.type==='fail'?'':lessonTpl(J,F),name:J.type==='auto'?nameTpl(J,R):'',compare:J.compare||'',by:'headlines'}}

/* ---------- Gemini ---------- */
let gCalls=0,gModel=GMODEL,gErr='',gOk=0,gStop=false,gLite=0,gLiteTried=false,gStopAt=0,gBusy=false;
async function gemini(prompt){
 const call=async m=>{gCalls++;const r=await fetch(`${GBASE}/models/${encodeURIComponent(m)}:generateContent`,{method:'POST',signal:AbortSignal.timeout(GWAIT),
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
   const quota=e.status===429&&(i>0||/quota|exhausted|per ?day/i.test(e.message));
   if(quota&&gModel!==GLITE&&!gLiteTried){gLiteTried=true;log(`Gemini ${gModel} has used its free limit; ${GLITE} writes the notes for the next 3 hours.`);gModel=GLITE;gLite=NOW;i--;continue}
   if(quota){gStop=true;gStopAt=NOW;throw e}
   if(e.status===404||(e.status===400&&/model/i.test(e.message))){if(gModel===GLITE){gStop=true;throw e}
    const alt=await pickModel();if(alt&&alt!==gModel){log(`model ${gModel} is not available, using ${alt}`);gModel=alt;continue}throw e}
   /* Gemini is overloaded or doesn't answer (25 Dec 2026: Flash hung or sent HTTP 503 while Flash-Lite answered in seconds):
      Flash-Lite writes the notes for the rest of this run; when that is overloaded too, Gemini rests for an hour. This is
      Google's trouble, not the note's, so it doesn't use up one of the note's 3 tries (e.busy) */
   if(e.name==='TimeoutError'||e.status>=500||(!e.status&&e.cause)){
    if(gModel!==GLITE&&!gBusy){gBusy=true;log(`Gemini ${gModel} is overloaded (${e.message.slice(0,80)}); ${GLITE} writes the notes in this run.`);gModel=GLITE;i=-1;continue}
    if(i<2&&e.name!=='TimeoutError'){await sleep(i?15e3:5e3);continue}
    e.busy=true;gStop=true;gStopAt=NOW;log('Gemini is overloaded; the next try is in an hour.');throw e}
   if(e.status===429||e instanceof SyntaxError){await sleep(e.status===429?20e3:5e3);continue}
   throw e}}
 throw new Error(gErr||'Gemini failed')}
/* when the configured model is retired: the newest "flash" text model this key can use */
async function pickModel(){try{const r=await fetch(`${GBASE}/models?pageSize=200`,{headers:{'x-goog-api-key':GKEY},signal:AbortSignal.timeout(30e3)});if(!r.ok)return null;
 const j=await r.json();const ok=(j.models||[]).filter(m=>m&&/(^|\/)gemini-[\w.-]*flash/.test(m.name)&&(m.supportedGenerationMethods||[]).includes('generateContent')&&!/(image|tts|audio|live|embed|vision|lite|preview|exp)/.test(m.name));
 const v=n=>{const m=/gemini-(\d+(?:\.\d+)?)/.exec(n);return m?+m[1]:0};ok.sort((a,b)=>v(b.name)-v(a.name));return ok.length?ok[0].name.replace(/^models\//,''):null}catch(e){return null}}
const STYLE=`Write plain English for a swing trader: short sentences, no hype, no markdown, no advice to buy or sell. Use only the facts in the data and the headlines; never invent numbers, dates or events. If the headlines do not explain the move, say that plainly and keep to what the price data shows.`;
function heads(R){return R.slice(0,24).map((n,i)=>`${i+1}. [${n.d}] ${n.ts.length?n.ts.join(','):'-'} | ${n.h} (${srcName(n)})${n.s?`\n   ${n.s.slice(0,300)}`:''}`).join('\n')}
function prompt(J,F,R){
 if(J.type==='fail')return `You write a short catalyst note for a failed signal in a swing-trading theme scanner. The scanner flagged a burst in this theme, but it broke down before becoming a real wave.
${dataText(J,F)}

Headlines from the days around the signal (the only news you may use):
${heads(R)||'none'}

Reply with only a JSON object:
{"date": "the date of the news that drove the burst, like \\"Aug 12, 2026\\", from the headlines (or the signal date if none fits)",
 "what": "1 or 2 sentences: what the news was around the signal, and how big the burst was",
 "pick": the number of the one headline that best shows that news, or 0 if no headline explains the burst}
${STYLE}`;
 return `You write the catalyst note for one ${J.type==='auto'?'theme the scanner found by itself':'wave of a theme'} in a swing-trading theme scanner. A theme is a basket of related US stocks; a wave is its run from a low to a peak.
${dataText(J,F)}

Headlines from around the low and the signal (the only news you may use):
${heads(R)||'none'}

Reply with only a JSON object:
{${J.type==='auto'?`"name": "a short, narrow theme name of 2 to 5 words that says what ties most of these stocks together, like \\"Thyroid eye disease biotech\\" or \\"Cybersecurity platforms\\", not a broad industry; if the stocks are a mix, name the largest related group",\n "name_stocks": ["the 2 best-known tickers of that group"],\n `:''}"date": "the date of the key catalyst, like \\"May 6, 2026\\", from the headlines",
 "what": "1 or 2 sentences on what happened",
 "why": "1 or 2 sentences on why that moved these stocks together",
 "pick": the number of the one headline that best supports this, or 0 if no headline explains the move,
 "compare": ${J.earlier&&J.earlier.length?'"1 sentence comparing this wave with the earlier waves listed above (size, speed, what drove them)"':'""'},
 "lesson": "1 sentence on what to watch next, such as which leader to watch for a close below its 50 EMA"}
${STYLE}`}
function hindsightPrompt(J,F,note){return `A wave of a theme in a swing-trading scanner has ended. Write its lesson in hindsight.
${dataText(J,F)}
Catalyst note written while it ran: ${note.what} ${note.why}

Reply with only a JSON object: {"lesson": "1 or 2 sentences: how it ended, which leader cracked first, and what a trader should take from it next time"}
${STYLE}`}
/* Gemini's date, as YYYY-MM-DD, only if it is real and close to one of the headlines */
function checkDate(s,R,F){const m=/([A-Z][a-z]{2})[a-z]*\.? (\d{1,2}),? (\d{4})/.exec(String(s||''));if(!m)return null;const mo=MO.indexOf(m[1]);if(mo<0)return null;
 const d=`${m[3]}-${String(mo+1).padStart(2,'0')}-${String(+m[2]).padStart(2,'0')}`;if(!DAY.test(d)||isNaN(dnum(d))||d>TODAY||d<shift(F.tr,-60))return null;
 return R.length&&!R.some(n=>Math.abs(dayDiff(n.d,d))<=3)?null:d}
async function aiNote(J,F,R,T){if(!GKEY||gStop||gCalls>=GMAX)return null;
 J.aiTried=true;
 try{const o=await gemini(prompt(J,F,R));if(!o||typeof o!=='object')throw new Error('not a JSON object');
  const what=clean(o.what,600),why=clean(o.why,600);if(what.length<20||(J.type!=='fail'&&why.length<20))throw new Error('answer too short');
  /* the link is the headline Gemini picked by its number; none picked (no headline explains the move), or one more than
     10 days from the catalyst date, gives the Google News search for that week instead */
  const pk=Math.round(+o.pick);let key=pk>=1&&pk<=Math.min(24,R.length)?R[pk-1]:null;const d=checkDate(o.date,R,F)||(key?key.d:null);
  if(key&&d&&Math.abs(dayDiff(key.d,d))>10)key=null;
  const note={date:d?fmtD(d):T.date,what,why:J.type==='fail'?'':why,url:key?key.u:gnews(J),
   src:`${key?srcName(key):'Google News search for that week'} · note by Gemini`,lesson:clean(o.lesson,400)||T.lesson,compare:clean(o.compare,400)||T.compare,by:'gemini',model:gModel};
  if(J.type==='auto'){const nm=clean(o.name,50).replace(/\s*\([^)]*\)\s*$/,'');const ns=[...new Set((Array.isArray(o.name_stocks)?o.name_stocks:[]).map(x=>String(x).trim().toUpperCase()))].filter(x=>J.members.includes(x)).slice(0,2);
   const sfx=` (${(ns.length===2?ns:J.syms.slice(0,2)).join(', ')})`;let w=nm.split(' ');while(w.length>1&&(w.join(' ')+sfx).length>50)w.pop();while(w.length>1&&/^(and|of|the|&|for|with|in|or|to|-)$/i.test(w[w.length-1]))w.pop(); /* the page keeps 50 characters */
   note.name=nm&&nm.split(' ').length<=7&&(w.join(' ')+sfx).length<=50?w.join(' ')+sfx:T.name}
  return note}
 catch(e){log(`Gemini could not write the note for ${J.label}: ${e.message}`);gErr=e.message;if(e.status===429||e.busy)J.aiTried=false;return null}}

/* ---------- the work list ---------- */
(async()=>{
 if(!KEY||!SEC){log('no Alpaca keys, nothing to do');return}
 const P=pageData(),cur=readDoc('cur')||{},packs=readDoc('packs')||{},alist=readDoc('list')||[];
 const N=readDoc('notes')||{};N.cur=N.cur||{};N.fail=N.fail||{};N.done=N.done||{};N.done.waves=N.done.waves||{};N.done.fails=N.done.fails||{};
 const story=readDoc('story')||{};
 const gDown0=(N.status&&+N.status.gnDown)||0;   /* since when Google News has not answered */
 gnLate=!!(gDown0&&NOW-gDown0>864e5);
 /* Gemini's free limit: Lite for 3 hours after Flash ran out; no Gemini for an hour after Lite ran out too */
 const S0=N.status||{};if(GKEY){if(+S0.gLite&&NOW-S0.gLite<3*3600e3&&GMODEL!==GLITE){gModel=GLITE;gLite=+S0.gLite;gLiteTried=true}if(+S0.gStop&&NOW-S0.gStop<3600e3){gStop=true;gStopAt=+S0.gStop}}
 const staticFail=new Set((P.fail.w||[]).map(r=>r[0]+'|'+r[2]));
 const staticCur=(P.cur&&P.cur.txt)||{};
 const staticStory=(P.auto&&P.auto.story)||{};const staticTr={},staticPrev={};
 for(const k in (P.auto&&P.auto.packs)||{}){const p=P.auto.packs[k];if(p&&p.ws&&p.ws.length){staticTr[k]=last(p.ws).w[1];if(p.ws.length>1)staticPrev[k]=p.ws[p.ws.length-2].w[1]}}
 /* Claude's notes for the first two radar themes travel with the page; keep them in the shared doc too */
 for(const k in staticStory)if(!story[k]){const s=staticStory[k];story[k]={...s,tr:staticTr[k]||null,by:'claude',prev:s.prev?{...s.prev,tr:staticPrev[k]||null}:null}}
 const metaName=k=>(P.meta[k]&&P.meta[k].name)||k;
 const earlier=k=>(P.waves||[]).filter(r=>r[0]===k&&!r[25]&&!r[29]).map(r=>({tr:r[1],pk:r[4],g:r[11]})).sort((a,b)=>a.tr.localeCompare(b.tr));
 const overlapsHistory=(k,w)=>(P.waves||[]).some(r=>r[0]===k&&!r[25]&&r[1]<=(w[6]||w[7]||w[4])&&(r[6]||r[7]||r[4])>=w[1]);
 const retry=n=>GKEY&&!gStop&&n&&n.by==='headlines'&&(n.tries||0)<3&&NOW-(n.tried||0)>3*3600e3;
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

 const nn=jobs.length?await loadNames():0;if(jobs.length&&!nn)log('Nasdaq stock list not found: news is searched by ticker.');
 let done=0,errors=0,net=0;const wrote=[];
 for(const J of jobs){if(done>=MAXJOBS)break;if(net>=2){log('The news sources did not answer; the other notes wait for the next run.');break}
  if(Date.now()-T0>BUDGET){log('This run has used its time for notes; the rest wait for the next run.');break}done++;
  try{const F=facts(J);J.syms=symsOf(F);if(!J.syms.length)J.syms=J.members.slice(0,8);J.tr=F.tr;J.sig=F.sig;
   J.compare=J.earlier&&J.earlier.length?`Wave ${J.earlier.length+1} of this theme. Earlier: ${J.earlier.map(e=>`${e.tr.slice(0,4)} (${pct(e.g)} in ${months(e.tr,e.pk)})`).join(', ')}.`:'';
   /* headlines from the week before the signal (and around the low when the two are far apart): Google News first */
   const ref=F.sig||F.tr,far=F.sig&&dayDiff(F.sig,F.tr)>10,ok0=gnOk+apOk,g0=gnOk;
   let news=await gnewsBetween(J,shift(ref,-7),shift(ref,2));if(far)news=news.concat(await gnewsBetween(J,shift(F.tr,-2),shift(F.tr,6)));const gn=news.length;
   news=news.concat(await apNews(J.syms,shift(ref,-7),shift(ref,2),120));if(far)news=news.concat(await apNews(J.syms,shift(F.tr,-2),shift(F.tr,6),60));
   if(news.length<3)news=news.concat(await gnewsBetween(J,shift(ref,-30),shift(ref,5)),await apNews(J.syms,shift(ref,-30),shift(ref,5),100));
   if(gnOk+apOk===ok0){const x=new Error('no news source answered');x.net=true;throw x}
   /* Google News is the main source: while it is out (for up to a day), the note waits rather than being written from Alpaca alone */
   if(GN_ON&&gnOk===g0&&!gnLate){const x=new Error('Google News did not answer, so this note waits for the next run');x.net=true;throw x}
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
   log(`${J.label}: ${news.length} headlines (${gn} from Google News), note by ${note.by}${note.url&&!/news\.google\.com\/search/.test(note.url)?'':', no headline fits so it links a news search'}.`);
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
  if(GKEY&&!gStop&&gCalls<GMAX&&Date.now()-T0<BUDGET+60e3){a.ht=(a.ht||0)+1;a.htt=NOW;try{const o=await gemini(hindsightPrompt(J,F,{what:a.cx?a.cx[1]:'',why:a.cx?a.cx[2]:''}));l=clean(o&&o.lesson,500)}catch(e){if(e.status===429||e.busy)a.ht--;log('Gemini could not write the hindsight lesson: '+e.message)}}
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
  gnDown:!GN_ON||!gnReq?gDown0:gnOk?0:(gDown0||NOW),gLite:gLite||0,gStop:gStopAt||0,
  counts:{cur:Object.keys(N.cur).length,fail:Object.keys(N.fail).length,waves:Object.keys(D.waves).length,fails:Object.keys(D.fails).length}};
 /* write only what changed, so a quiet run adds nothing to the next commit */
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);const bare=o=>o?{...o,status:{...(o.status||{}),at:0}}:o;
 if(!same(bare(readDoc('notes')),bare(N)))writeDoc('notes',N);
 if(Object.keys(story).length&&!same(readDoc('story'),story))writeDoc('story',story);
 log(`${wrote.length} note${wrote.length===1?'':'s'} written${wrote.length?': '+wrote.join('; '):''}. ${rec} new in the record. ${jobs.length-done>0?`${jobs.length-done} left for the next run. `:''}${gnReq} Google News searches, ${requests} Alpaca requests, ${gCalls} Gemini calls${errors?`, ${errors} errors`:''}.`);
})().catch(e=>{console.log('::error::notes: '+String(e&&e.stack||e).slice(0,800));process.exitCode=1});
