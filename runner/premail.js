/* The email before the US open: what is new and worth a look today.
     node runner/premail.js    runs after runner/premarket.js in the premarket job, from 8:00 AM New York until the open
   It reads this morning's premarket scan (data/live/pre.json), the scan of the last close (snap.json), the leader board
   (data/auto/lead.json) and the news since the last close, and writes data/mail/premarket.json. The Google Apps Script
   (google/v8-signal-gmail.gs) emails that text about half an hour before the open.
     Breaking news   headlines from Google News and Alpaca; Gemini picks up to 5 that matter most and says in one line what
                     happened and who it moves. The link is always one of the headlines (picked by its number). Without
                     Gemini the headlines are picked by source and subject and shown as they are.
     New trend       new signals, new themes and themes that moved up at the last close (runner/daily.js), and quiet
                     themes where most stocks jump this morning
     New leader      themes new in the month's top 5, sectors new in the top 3, against the trading day before
   The news is read at 8:00 and again after the 8:30 economic reports. */
'use strict';
const fs=require('fs'),path=require('path');
const {ny,hk}=require('./market');
const {ROOT,SITE,DAY,NAME,COLOR,LIVE,readJson,readDoc,dText,dLong,sg,esc,build,known,scan}=require('./daily');
const {within,when,time:timeOf}=require('./events');

const OUT=path.join(ROOT,'data','mail','premarket.json');
const KEY=process.env.ALPACA_KEY_ID||'',SEC=process.env.ALPACA_SECRET_KEY||'';
const BASE=process.env.ALPACA_DATA_URL||'https://data.alpaca.markets';
const GN=(process.env.GNEWS_URL||'https://news.google.com').replace(/\/+$/,'');
const GKEY=process.env.GEMINI_API_KEY||'';
const GBASE=process.env.GEMINI_URL||'https://generativelanguage.googleapis.com/v1beta';
const MODELS=[(process.env.GEMINI_MODEL||'').trim()||'gemini-flash-latest',(process.env.GEMINI_LITE_MODEL||'').trim()||'gemini-flash-lite-latest'];
const NOW=+process.env.LOOP_NOW||(process.env.FAKE_NOW?Date.parse(process.env.FAKE_NOW):Date.now());
const TEST=process.env.PREMAIL_TEST==='true';   /* a test run on a branch: any time of day, with the last saved scan */
const FROM=8*60,REPORTS=8*60+31,OPEN=570;
const SECT={XLK:'Technology',XLC:'Communication',XLY:'Consumer discretionary',XLF:'Financials',XLV:'Health care',XLI:'Industrials',XLE:'Energy',XLB:'Materials',XLU:'Utilities',XLP:'Consumer staples',XLRE:'Real estate'};
const log=m=>console.log('Email before the open: '+m);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const clean=(s,n)=>String(s==null?'':s).replace(/[*_`#]+/g,'').replace(/\s+/g,' ').trim().slice(0,n);
const nth=n=>'#'+n;

/* ---------- news ---------- */
const ent=s=>s.replace(/&#(\d+);/g,(m,d)=>String.fromCharCode(+d)).replace(/&#x([0-9a-f]+);/gi,(m,h)=>String.fromCharCode(parseInt(h,16)))
 .replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&');
function rss(xml){const out=[];
 for(const m of String(xml||'').matchAll(/<item>([\s\S]*?)<\/item>/g)){
  const g=k=>{const x=new RegExp(`<${k}(?:\\s[^>]*)?>([\\s\\S]*?)</${k}>`).exec(m[1]);return x?ent(x[1].replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g,'')).trim():''};
  let h=g('title').replace(/[‘’]/g,"'");const src=g('source');if(src&&h.endsWith(' - '+src))h=h.slice(0,-(src.length+3));
  const u=g('link').replace('://news.google.com/rss/articles/','://news.google.com/articles/'),t=Date.parse(g('pubDate'));
  if(/^https:\/\//.test(u)&&isFinite(t)&&h.length>=15)out.push({h:clean(h,200),t,u,src:clean(src,40)||'Google News',sy:[]})}
 return out}
async function google(p){for(let i=0;i<2;i++){
 try{const r=await fetch(`${GN}/rss/${p}${p.includes('?')?'&':'?'}hl=en-US&gl=US&ceid=US:en`,{headers:{'user-agent':'Mozilla/5.0 (compatible; theme-scan notes)','accept':'application/rss+xml, application/xml, text/xml'},signal:AbortSignal.timeout(25e3)});
  const tx=await r.text();if(r.ok&&/<rss[\s>]|<channel>/.test(tx))return rss(tx);throw new Error(r.ok?'not a news feed':`HTTP ${r.status}`)}
 catch(e){if(i){log(`Google News (${p.slice(0,40)}): ${e.message}`);return []}await sleep(4e3)}}}
async function alpaca(syms,since){if(!KEY||!SEC||!syms.length)return [];
 try{const r=await fetch(`${BASE}/v1beta1/news?symbols=${syms.map(s=>encodeURIComponent(s.replace('-','.'))).join(',')}&start=${encodeURIComponent(new Date(since).toISOString())}&limit=50&sort=desc`,{headers:{'APCA-API-KEY-ID':KEY,'APCA-API-SECRET-KEY':SEC},signal:AbortSignal.timeout(25e3)});
  if(!r.ok)throw new Error(`HTTP ${r.status}`);const j=await r.json();
  return((j&&j.news)||[]).filter(n=>/^https:\/\//.test(n.url||'')&&isFinite(Date.parse(n.created_at))).map(n=>({h:clean(ent(String(n.headline||'')),200),t:Date.parse(n.created_at),u:n.url,
   src:(()=>{try{return new URL(n.url).hostname.replace(/^www\./,'')}catch(e){return'news'}})(),sy:(n.symbols||[]).map(s=>String(s).replace('.','-')).slice(0,6)}))}
 catch(e){log('Alpaca news: '+e.message);return []}}
const NOISE=/(stocks? to (watch|buy)|movers|unusual options|options activity|52-week|short interest|insider (buy|sell)|earnings preview|what to expect|is it time to buy|should you (buy|sell)|better buy|is it a buy|zacks|technical analysis|price (prediction|forecast)|stock forecast|if you invested|law firm|\bllp\b|investigat(es|ion) (claims|notice)|class action|shareholder (alert|rights|reminder)|investors (who|with losses)|lead plaintiff|deadline|horoscope|lottery|crossword|mortgage rates today|gold price today|best (cd|savings|credit)|how to watch|to (host|present|participate|webcast)\b|conference call|social security (payment|check)|share buy-?back transaction|transactions? in own shares|voting rights|\bopinion\b|dear (penny|abby)|motley fool|here's (how|why) (you|i)\b|\bstocks?\b.{0,30}\b(to (buy|own|hold)|upside)|this (\w+ ){0,3}stock\b|read this before|could (surge|soar|jump|double|triple)|analysts think|better stock|millionaire|^(prediction|meet)\b|should investors|(top|best) .{0,20}stocks|dividend stock|^\d+ .{0,60}stocks?\b|\bstocks? to\b|load up|bargain|just (told|said|did)\b|here's what|what (it|this) means)/i;
const BIG=/(federal reserve|\bfed\b|powell|rate (cut|hike)s?|interest rates?|inflation|\bcpi\b|\bpce\b|\bppi\b|payrolls|jobs report|jobless|unemployment|\bgdp\b|retail sales|tariffs?|trade (war|deal)|sanction|export (control|ban|curb)|shutdown|treasury yields?|bond yields?|white house|president|executive order|supreme court|war\b|strikes?\b|missile|ceasefire|\bopec\b|oil prices?|china|taiwan|\bfda\b|approv|antitrust|bankrupt|default|recession|nvidia|openai|artificial intelligence|\bai\b|chips?\b|semiconductor|acquir|merger|takeover|guidance|futures|sell-?off|plunge|soar|surge|tumble|record high)/i;
const GOOD=/(reuters|bloomberg|cnbc|wall street journal|wsj|associated press|ap news|financial times|marketwatch|barron|axios|new york times|washington post|bbc|politico|investing\.com|yahoo finance|fortune|the information|techcrunch|fox business|cnn|npr|nikkei|business insider|investor's business daily|the hill)/i;
const words=h=>new Set(h.toLowerCase().replace(/[^a-z0-9 ]+/g,' ').split(' ').filter(w=>w.length>3));
const same=(a,b)=>{let k=0;for(const w of a)if(b.has(w))k++;return k>=4||k/Math.max(1,Math.min(a.size,b.size))>=.6};
/* every headline since the last close, best first, the same story once (how many papers carry it counts) */
async function headlines(since,syms){
 const d=Math.min(5,Math.max(1,Math.ceil((NOW-since)/864e5))),q=s=>`search?q=${encodeURIComponent(`${s} when:${d}d`)}`,all=[];
 for(const p of ['headlines/section/topic/BUSINESS',q('stock futures OR "wall street" OR "stock market"'),q('"Federal Reserve" OR inflation OR "jobs report" OR tariffs OR "Treasury yields"'),
  q('(Nvidia OR OpenAI OR semiconductor OR "artificial intelligence") stocks'),q('"White House" OR "executive order" OR sanctions OR ceasefire stocks')]){all.push(...await google(p));await sleep(GN.includes('google.com')?1200:0)}
 all.push(...await alpaca(['SPY','QQQ','NVDA','AAPL','MSFT'],since),...await alpaca(syms.slice(0,40),since));
 const mine=new Set(syms),seen=new Set(),out=[];
 for(const n of all.sort((a,b)=>b.t-a.t)){if(n.t<since||n.t>NOW+6e4||seen.has(n.u)||NOISE.test(n.h))continue;seen.add(n.u);
  n.w=words(n.h);n.sc=(GOOD.test(n.src)?4:0)+(BIG.test(n.h)?3:0)+(n.sy.some(s=>mine.has(s))?2:0)+Math.max(0,2-(NOW-n.t)/864e5*2);n.c=1;
  const o=out.find(x=>same(x.w,n.w));if(o){o.c++;if(n.sc>o.sc)Object.assign(o,{h:n.h,u:n.u,src:n.src,t:n.t,sc:n.sc,sy:[...new Set([...o.sy,...n.sy])]});continue}
  out.push(n)}
 return out.map(n=>({...n,sc:n.sc+Math.min(4,n.c-1)})).sort((a,b)=>b.sc-a.sc)}

/* ---------- Gemini ---------- */
/* opt.schema = the form of the answer; opt.fix(text) reads an answer that is not valid JSON */
async function gemini(prompt,models=MODELS,opt={}){let err=null,last='';
 if(GKEY)for(const m of models){
  if(m===last)await sleep(process.env.GEMINI_URL?0:25e3);last=m;   /* the same model again: it was busy a moment ago */
  try{const r=await fetch(`${GBASE}/models/${encodeURIComponent(m)}:generateContent`,{method:'POST',signal:AbortSignal.timeout((+process.env.GEMINI_TIMEOUT_S||60)*1e3),headers:{'content-type':'application/json','x-goog-api-key':GKEY},
    body:JSON.stringify({contents:[{role:'user',parts:[{text:prompt}]}],generationConfig:{temperature:0.2,responseMimeType:'application/json',maxOutputTokens:8192,...(opt.schema?{responseSchema:opt.schema}:{})}})});
   const tx=await r.text();if(!r.ok)throw new Error(`HTTP ${r.status}: ${tx.replace(/\s+/g,' ').slice(0,120)}`);
   const c=(JSON.parse(tx).candidates||[])[0],text=((c&&c.content&&c.content.parts)||[]).filter(p=>p&&typeof p.text==='string'&&!p.thought).map(p=>p.text).join('').trim();
   const js=text.replace(/^```(json)?\s*|\s*```$/g,'');let o;try{o=JSON.parse(js)}catch(e){o=opt.fix&&opt.fix(js);if(!o)throw e}
   return{o,m}}
  catch(e){err=e;log(`Gemini ${m}: ${e.message}`)}}
 throw err||new Error('no Gemini key')}
const at=t=>new Date(t).toLocaleString('en-US',{timeZone:'America/New_York',weekday:'short',hour:'numeric',minute:'2-digit'});
/* opt (runner/today.js): lite = the Lite model first, twice when it is busy, and the bigger one only after that; when = when it is read, if not just before the open */
const NEWS_V=2;   /* raise it when the way news is written changes: the site then reads the news again at its next update */
async function news(since,follow,syms,opt={}){
 const H=(await headlines(since,syms)).slice(0,70);log(`${H.length} headlines since ${at(since)} New York.`);
 if(!H.length)return null;
 const item=(n,what,hits,x)=>({h:n.h,u:n.u,src:n.src,t:n.t,what:what||'',hits:hits||'',...(x&&HAN.test(x.what_zh)?{wz:hk(clean(x.what_zh,160))}:{}),...(x&&hits&&HAN.test(x.hits_zh)?{hz:hk(clean(x.hits_zh,90))}:{})}),HAN=/[\u4e00-\u9fff]/;
 try{
  const {o,m}=await gemini(`You choose the breaking news for a swing trader's short ${opt.when?`summary, ${opt.when}. The headlines below came out since the close of the trading day before.`:'email, sent just before the US stock market opens. The headlines below came out since the last close.'}
The trader follows these themes (baskets of US stocks): ${follow}.

Headlines (number, New York time, source, tickers if known):
${H.map((n,i)=>`${i+1}. [${at(n.t)}] ${n.src}${n.sy.length?` (${n.sy.join(',')})`:''}: ${n.h}${n.c>1?` [${n.c} papers]`:''}`).join('\n')}

Reply with only a JSON object: {"news":[{"pick": the number of the headline, "what": "1 short sentence: what happened", "hits": "at most 12 words: which sectors, themes or stocks this moves, and whether it helps or hurts them", "what_zh": "the sentence of what in Traditional Chinese with Hong Kong words (英偉達, 人工智能, 晶片, 通脹, 加息, 特朗普, 聯儲局)", "hits_zh": "hits in Traditional Chinese"}]}
Choose at most 5, the most important first: news that moves the whole market (the Fed, inflation, jobs, tariffs, war, big policy), then news that moves a whole sector or one of the themes, then big single-company news. Leave out opinion, previews, lists of stocks, old stories and anything minor. Never pick two headlines about the same story. Give 3 to 5; fewer only when fewer than 3 headlines are real news.
Write plain English: short sentences, no hype, no markdown, no advice to buy or sell. Use only what the headlines say; never invent numbers, names or events, and never add a source ("officials say") that the headline does not name. Keep the time right: "to sign" means it has not happened yet, so write "will sign", never "signs" or "signed". Leave "hits" empty if the headline does not make it clear.`,opt.lite?[MODELS[1],MODELS[1],MODELS[0]]:[...MODELS,MODELS[1]]);
  const COMING=/^(?:\S+\s+){1,4}(?:to|will|may|could)\s+[a-z]/;
  const used=new Set(),items=[];for(const x of Array.isArray(o)?o:Array.isArray(o&&o.news)?o.news:[]){   /* Lite sometimes sends the list without the object around it */
   const i=Math.round(+(x&&x.pick))-1,n=H[i],w=clean(x&&x.what,260);if(!n||used.has(i)||w.length<15)continue;used.add(i);
   const early=COMING.test(n.h)&&!/\b(to|will|may|might|could|would|set|plans?|planned|planning|expected|about)\b/i.test(w);   /* "Trump to sign bill" told as "Trump signs bill": keep the headline's own words */
   items.push(early?item(n,n.h,clean(x.hits,140)):item(n,w,clean(x.hits,140),x));if(items.length===5)break}
  if(!items.length)throw new Error(`it picked no headline: ${JSON.stringify(o).slice(0,160)}`);
  return{at:NOW,v:NEWS_V,by:m,items}}
 catch(e){log(`the news is picked without Gemini (${e.message}).`);
  return{at:NOW,v:NEWS_V,by:'headlines',items:H.filter(n=>!/yahoo|fool/i.test(n.src)&&(GOOD.test(n.src)&&BIG.test(n.h)||n.c>2&&(BIG.test(n.h)||n.sy.length))).slice(0,5).map(n=>item(n))}}}

/* ---------- themes and leaders ---------- */
const MONTH=m=>new Date(m+'-15T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'long'});
function leaders(L,prev,name){const x=L&&Array.isArray(L.mo)&&L.mo[L.mo.length-1];if(!x)return null;
 const last=L.mo[L.mo.length-2],top=x.top.map(r=>r[0]),sec=x.sec.slice(0,3).map(r=>r[0]);
 const was=prev&&prev.top?prev:last?{top:last.top.map(r=>r[0]),sec:last.sec.slice(0,3).map(r=>r[0]),month:last.m}:null,when=was?(was.month?`since ${MONTH(was.month)}`:`since ${dText(was.day)}`):'';
 const rows=[];
 if(was){x.top.forEach((r,i)=>{if(!was.top.includes(r[0])&&name(r[0]))rows.push({n:name(r[0]),k:r[0],d:{k:r[0],n:name(r[0]),m:x.m,rk:i+1,ret:r[2],ld:r[5],lq:r[6]},x:`new in ${MONTH(x.m)}'s top 5 themes ${when}, now ${nth(i+1)}. ${sg(r[2])} this month, ${r[5]} of ${r[6]} Leading`})});
  x.sec.slice(0,3).forEach((r,i)=>{if(!was.sec.includes(r[0]))rows.push({n:`${SECT[r[0]]||r[0]} sector (${r[0]})`,d:{sec:r[0],n:SECT[r[0]]||r[0],m:x.m,rk:i+1,ret:r[1],rs3:r[2]},x:`new in the top 3 sectors ${when}, now ${nth(i+1)}. ${sg(r[1])} this month, ${sg(r[2])} vs SPY in 3 months`})})}
 return{rows,now:x.sec.slice(0,3).map((r,i)=>`${i+1}. ${SECT[r[0]]||r[0]}`).join(', '),top:x.top.map((r,i)=>[r[0],i+1]),led:{day:L.asof,top,sec}}}

function compose(D){const {pre,R,lead,name,nw,now=NOW}=D,spy=pre.idx.SPY??0,by={};for(const t of R.T)by[t.k]=t;
 const rankOf=Object.fromEntries((lead?lead.top:[]).map(([k,i])=>[k,i]));
 const why={};for(const t of R.sigs)why[t.k]=`new signal at the last close${t.g?`, grade ${t.g}`:''}`;for(const t of R.fresh)why[t.k]=`new theme found by the radar${t.g?`, grade ${t.g}`:''}`;for(const x of R.ups)why[x.t.k]=`${x.why} at the last close${x.t.g&&x.t.stage==='core'?`, grade ${x.t.g}`:''}`;
 const stocks=t=>t.m.slice(0,3).map(m=>`${m[0]} ${sg(m[1])}`).join(', '),wide=t=>`${t.up} of ${t.traded} stocks up 1% or more`;
 const move=t=>`${sg(t.avg)} this morning, ${wide(t)}: ${stocks(t)}`;
 const P=pre.themes.map(t=>({...t,name:name(t.k)||t.name})),ok=t=>t.traded>=3&&t.dv>=1e6;
 /* most stocks of the theme moving, not one big jump: the middle stock must move too */
 const strong=P.filter(t=>ok(t)&&LIVE.has(t.stage)&&t.avg>=1&&t.avg-spy>=.5&&t.med>=.5&&t.up*2>=t.traded).slice(0,5);
 const wake=P.filter(t=>ok(t)&&!LIVE.has(t.stage)&&t.traded>=4&&t.avg>=1.5&&t.avg-spy>=1&&t.med>=1&&t.up>=.7*t.traded).slice(0,3);
 const weak=P.filter(t=>ok(t)&&LIVE.has(t.stage)&&t.avg<=-1.5&&t.avg-spy<=-1&&t.med<=-.5).sort((a,b)=>a.avg-b.avg).slice(0,3);
 const pm=Object.fromEntries(P.map(t=>[t.k,t]));
 const trend=[...R.sigs,...R.fresh,...R.ups.map(x=>x.t)].filter((t,i,a)=>a.indexOf(t)===i).slice(0,5).map(t=>({n:t.n,st:t.stage,x:`${why[t.k]}. ${sg(t.rs20)} vs SPY in 20 days, ${t.lead} of ${t.liq} Leading${pm[t.k]&&pm[t.k].traded?`. Premarket ${sg(pm[t.k].avg)}`:''}${t.top.length?`. Leaders: ${t.top.join(', ')}`:''}`}))
  .concat(wake.filter(t=>!why[t.k]).map(t=>({n:t.name,st:t.stage,x:`waking up: ${move(t)}`})));
 const S=[];
 S.push(['Breaking news',nw&&nw.items.length?nw.items.map(n=>({n:n.what||n.h,u:n.u,src:n.src,x:n.hits,news:1})):[],nw?'No big market news since the last close.':'The news could not be read this morning.']);
 /* Fed, inflation and jobs dates: today's first, then the next 7 days */
 const dates=within(pre.day,7).map(e=>({n:e.n,today:e.d===pre.day,x:e.d===pre.day?`today, ${timeOf(e.at)}${e.at<=now?'. It is already out':''}`:when(e.at)}));
 if(dates.length)S.push(['Big market dates',dates]);
 S.push(['New trends',trend,'Nothing new since the last close.']);
 S.push(['New leaders',lead?lead.rows.slice(0,5).map(r=>({n:r.n,st:r.k&&by[r.k]?by[r.k].stage:'',x:r.x})):[],'No new leader theme or sector.',lead?`Leading sectors this month: ${lead.now}.`:'']);
 S.push(['Strong themes moving up this morning',strong.map(t=>({n:t.name,st:t.stage,x:`${move(t)}${rankOf[t.k]?`. ${nth(rankOf[t.k])} theme this month`:''}`})),'None is moving much.']);
 if(weak.length)S.push(['Running themes under pressure',weak.map(t=>({n:t.name,st:t.stage,x:`${sg(t.avg)} this morning, ${t.dn} of ${t.traded} stocks down 1% or more: ${t.m.slice(-3).reverse().map(m=>`${m[0]} ${sg(m[1])}`).join(', ')}`}))]);
 const mv=r=>({n:`${r.s} ${sg(r.g)}`,u:r.news.u,src:'',x:`${r.news.h}${r.th.length&&name(r.th[0])?` (${name(r.th[0])})`:''}`}),got=a=>a.filter(r=>r.news&&!NOISE.test(r.news.h)&&
  !(/\b(up|down)grades?\b|price target/i.test(r.news.h)&&/bank|broker|invest/i.test(r.ind))&&   /* a bank's rating of someone else */
  (r.dv>=3e6||r.th.length));
 const mov=[...got(pre.up).slice(0,5),...got(pre.dn).slice(0,3)].map(mv);if(mov.length)S.push(['Big stock moves with news',mov]);
 const sec=Object.entries(pre.sec||{}).filter(([s,g])=>SECT[s]&&g!=null).sort((a,b)=>b[1]-a[1]);
 const idx=['SPY','QQQ','IWM'].filter(s=>pre.idx[s]!=null).map(s=>`${s} ${sg(pre.idx[s])}`).join(', ');
 const market=`${idx?`Before the open: ${idx}.`:'No index trades yet this morning.'}${sec.length>=6?` Strongest sector: ${SECT[sec[0][0]]} ${sg(sec[0][1])}. Weakest: ${SECT[sec[sec.length-1][0]]} ${sg(sec[sec.length-1][1])}.`:''}`;
 const time=pre.upto?`Prices up to ${new Date(pre.upto).toLocaleTimeString('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'})} New York (${new Date(pre.upto).toLocaleTimeString('en-US',{timeZone:'Asia/Hong_Kong',hour:'numeric',minute:'2-digit'})} Hong Kong)`:'';
 const focus=trend[0]&&R.sigs.length?`new signal in ${R.sigs[0].n}${R.sigs[0].g?` (grade ${R.sigs[0].g})`:''}`:wake[0]?`${wake[0].name} waking up ${sg(wake[0].avg)}`:lead&&lead.rows[0]?`new leader ${lead.rows[0].n}`:R.fresh[0]?`new theme ${R.fresh[0].n}`:strong[0]?`${strong[0].name} ${sg(strong[0].avg)}`:'nothing new';
 const big=dates.find(e=>e.today);
 const subject=`Before the open ${dText(pre.day)}: ${big?`${big.n.replace(/ for \w+$/,'')} today, `:''}${focus}${pre.idx.SPY!=null?`, SPY ${sg(pre.idx.SPY)}`:''}`;
 const Up=s=>s?s[0].toUpperCase()+s.slice(1):'';
 const text=[dLong(pre.day),market,time?time+'.':'',...S.map(([h,rows,none,foot])=>`\n${h.toUpperCase()}\n`+(rows.length?rows.map((r,i)=>`${r.news?`${i+1}.`:'-'} ${r.n}${r.st?` [${NAME[r.st]}]`:''}${r.x?`${r.news?`\n   Moves: `:': '}${r.x}`:''}${r.news?`\n   ${r.src}: ${r.u}`:''}`).join('\n'):none)+(foot?`\n${foot}`:'')),
  `\nOpen the scanner: ${SITE}`,nw&&/gemini/i.test(nw.by)?'News chosen and shortened by Gemini from the linked headlines. Not financial advice.':'Not financial advice.'].filter(Boolean).join('\n');
 const tag=s=>s?` <span style="display:inline-block;background:${COLOR[s]};color:#fff;border-radius:4px;padding:1px 6px;font-size:11px;font-weight:700;white-space:nowrap">${NAME[s]}</span>`:'';
 const link=(r,t)=>r.u?`<a href="${esc(r.u)}" style="color:inherit">${t}</a>`:t;
 const html=`<div style="font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;line-height:1.45;max-width:560px"><div style="font-size:13px;color:#777">${esc(dLong(pre.day))}</div><p style="margin:6px 0 0">${esc(market)}</p>${time?`<div style="font-size:13px;color:#777">${esc(time)}</div>`:''}`+
  S.map(([h,rows,none,foot])=>`<h3 style="font-size:15px;margin:20px 0 4px">${esc(h)}</h3>`+(rows.length?rows.map((r,i)=>`<div style="padding:7px 0;border-top:1px solid #ddd"><b>${r.news?`${i+1}. `:''}${link(r,esc(r.n))}</b>${tag(r.st)}${r.x?`<div style="font-size:13px">${r.news?'Moves: ':''}${esc(r.news?r.x:Up(r.x))}</div>`:''}${r.news?`<div style="font-size:12px;color:#777">${esc(r.src)}</div>`:''}</div>`).join(''):`<div style="font-size:13px">${esc(none)}</div>`)+(foot?`<div style="font-size:13px;color:#777;padding-top:4px">${esc(foot)}</div>`:'')).join('')+
  `<p style="margin:20px 0 0"><a href="${SITE}">Open the scanner</a></p><p style="font-size:12px;color:#777;margin:8px 0 0">${nw&&/gemini/i.test(nw.by)?'News chosen and shortened by Gemini from the linked headlines. ':''}Not financial advice.</p></div>`;
 return{subject,text,html}}

/* the themes and stocks whose news matters most: the running themes and this morning's biggest movers */
function watch(R,pre){const top=R.T.filter(x=>LIVE.has(x.stage)).sort((a,b)=>(b.rs20??-99)-(a.rs20??-99)).slice(0,14),mv=(a,n)=>(a||[]).slice(0,n).map(r=>r.s);
 return{follow:top.map(x=>`${x.n}${x.top.length?` [${x.top.join(', ')}]`:''}`).join('; '),syms:[...new Set([...mv(pre&&pre.up,12),...mv(pre&&pre.dn,6),...top.flatMap(x=>x.top)])]}}

async function main(){
 const t=ny(NOW),pre=readJson(path.join(ROOT,'data','live','pre.json')),{exp}=scan();
 if(!TEST&&(t.min<FROM||t.min>=OPEN)){log('it is written from 8:00 AM until the open.');return}
 if(!pre||!DAY.test(pre.day||'')||(!TEST&&pre.day!==t.day)){log('there is no premarket scan of today yet.');return}
 if(!exp||!DAY.test(exp.asof||'')||!exp.th){log('no scan of the last close.');return}
 const old=readJson(OUT)||{},K=known(),mail=readJson(path.join(ROOT,'data','mail','daily.json'))||{};
 /* what changed at the last close, as the morning email has it */
 const R=build(exp,mail.day===exp.asof?mail.prev:null,K);
 const L=readDoc('lead'),was=old.led&&L&&old.led.day<L.asof?old.led:old.prevLed||null,lead=leaders(L,was,K.name);
 const {follow,syms}=watch(R,pre);
 const d0=pre.prevDay&&!TEST?pre.prevDay:exp.asof,since=[20,21].map(h=>Date.parse(`${d0}T${h}:00:00Z`)).find(x=>ny(x).min===960);   /* 4 PM New York */
 let nw=old.day===pre.day&&old.news&&Array.isArray(old.news.items)?old.news:null;
 /* read again after the 8:30 reports, and when Gemini was down the last time */
 if(!nw||TEST||(ny(nw.at).min<REPORTS&&t.min>=REPORTS)||(GKEY&&nw.by==='headlines'))nw=await news(since,follow,syms)||nw;
 const out={v:1,day:pre.day,at:NOW,...compose({pre,R,lead,name:K.name,nw}),news:nw,led:lead&&lead.led,prevLed:was};
 fs.mkdirSync(path.dirname(OUT),{recursive:true});fs.writeFileSync(OUT,JSON.stringify(out));
 log(`written: ${out.subject} (${nw?`${nw.items.length} news items by ${nw.by}`:'no news'})`);
 if(TEST)console.log(out.text)}
module.exports={NEWS_V,compose,leaders,headlines,news,watch,gemini};   /* runner/today.js uses leaders, news and watch; runner/tidy.js uses gemini */
if(require.main===module)main().catch(e=>{console.log('::error::Email before the open: '+String(e&&e.stack||e).slice(0,600));process.exitCode=1});
