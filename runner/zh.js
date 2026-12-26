/* Traditional Chinese for the catalyst notes, sentence by sentence: the notes stored in the page, those Gemini writes
   (runner/notes.js) and the automatic themes' stories. i18n.js puts them on the page when the reader picks 中文.
     node runner/zh.js      after runner/notes.js; writes data/auto/zh.json {v,t:{"English sentence":"中文"},x:{sentence:tries}}
   Only sentences without a translation are sent, a few batches per update, with Gemini's Lite model first. Sentences no
   note uses any more are dropped. A translation is kept only if its tickers and percentages are all there; otherwise the
   page shows that sentence in English. */
'use strict';
const fs=require('fs'),path=require('path');
const {hk}=require('./market');
const {ROOT,readJson,readDoc}=require('./daily');
const {gemini}=require('./premail');

const OUT=path.join(ROOT,'data','auto','zh.json');
const LITE=(process.env.GEMINI_LITE_MODEL||'').trim()||'gemini-flash-lite-latest';
const CHARS=2600,LINES=22,TRIES=4;
const BATCHES=+process.env.ZH_BATCHES||(process.env.LOOP_MODE==='once'?60:5),LIMIT=(process.env.LOOP_MODE==='once'?8:2)*60e3,PACE=process.env.GEMINI_URL?0:4500;
const log=m=>console.log('Chinese notes: '+m);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

/* the same cut as sents() in i18n.js: change both together */
function sents(s){const out=[],re=/[.!?]["”)]? (?=[A-Z0-9$"“(])/g;let a=0,m;
 while((m=re.exec(s))){const e=m.index+m[0].length-1,w=s.slice(a,e);if(/(?:^|[^A-Za-z])(?:[A-Z]|Inc|Corp|Co|Ltd|vs|Dr|Mr|Ms|St|No|Jr|Sr)\.$/.test(w))continue;out.push(w);a=e+1}
 out.push(s.slice(a));return out}
/* sentences the page's own dictionary has with any number (i18n/scanner.json) */
const FIXED=[/^One stock carried the burst \(/,/^The basket was already up \d+% from its low when/,/^Only \d+ of \d+ names ever turned Leading/,/^It never reached Rising: at most/,/^It fired \d+ months? after this theme's last big wave/,/^It touched Rising for only/,/^The basket fell \d+%\.$/,/^The scanner fired on .+: buying then caught/,/^The exit came when [A-Z.]+, the top leader, closed below its/];
const prose=x=>/[a-z]{2,} [a-z]{2,} [a-z]{2,}/.test(x)&&!/^https?:/.test(x)&&!/note (by|built)|^Google News search/.test(x);
const NOT=new Set(['news','name','nm','zh','by','status','u','url']);

/* every sentence of every note, in the order of the notes, so that a batch reads as whole notes */
function wanted(){const S=new Set(),walk=x=>{
  if(typeof x==='string'){if(prose(x))for(const y of sents(x.replace(/\s+/g,' ').trim()))if(/[a-z]{2,} [a-z]{2,}/.test(y)&&!FIXED.some(r=>r.test(y)))S.add(y)}
  else if(Array.isArray(x))x.forEach(walk);else if(x&&typeof x==='object')for(const k in x)if(!NOT.has(k))walk(x[k])};
 const html=fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
 for(const n of ['notes','story'])walk(readDoc(n));                                     /* the newest first */
 for(const id of ['d-cur','d-waves','d-fail','d-auto']){const m=new RegExp(`<script[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</script>`).exec(html);if(m)try{walk(JSON.parse(m[1]))}catch(e){}}
 return[...S]}

const ask=L=>`Translate these sentences from a US stock scanner's notes into Traditional Chinese, the way people write about stocks in Hong Kong. Sentences next to each other are often from the same note: use the others to understand a sentence, but translate each one on its own.

Rules:
- Natural, short written Chinese (書面語), never spoken Cantonese (no 嘅, 喺, 咗, 係, 唔) and never Simplified characters. Add nothing and leave nothing out.
- Keep every ticker symbol, every percentage and every date's day and year. Write percentages with %, for example 21%.
- Company names: use the name common in Hong Kong when there is one (Nvidia 輝達 is NOT used: write Nvidia; Apple 蘋果, Tesla, Pfizer 輝瑞), otherwise keep the English name.
- Money in 億 or 萬. 1 billion is 10 億, so multiply billions by 10: "$1.3 billion" is 13 億美元, "$10 billion" is 100 億美元, "$500 billion" is 5,000 億美元, "$500 million" is 5 億美元, "$50M" is 5,000 萬美元, "$5K" is 5,000 美元.
- Never leave these labels in English: Leading 領先, Mediocre 一般, Lagging 落後, Rising 上升 ("core stage" is 上升階段).
- Words: signal 信號, burst 爆發, basket 組合, theme 主題, wave 升浪, rally 升勢, names 股票, stop 止蝕, earnings 業績, guidance 業績指引, upgrade 上調評級, downgrade 下調評級, price target 目標價, chip 晶片, software 軟件, data center 數據中心, server 伺服器, takeover 收購, short squeeze 挾淡倉, Fed 聯儲局, inflation 通脹, tariff 關稅, trial 臨床試驗, short sellers 沽空者, EMA stays EMA.

Reply with only a JSON object: {"zh":[{"i":1,"t":"..."}]} with one entry for every sentence.

${L.map((x,i)=>`${i+1}. ${x}`).join('\n')}`;

/* every amount of money must be the same amount in Chinese (Gemini sometimes writes $10 billion as 10 億), and every other number must be there */
const UNIT={t:1e12,b:1e9,m:1e6,'萬億':1e12,'兆':1e12,'億':1e8,'千萬':1e7,'百萬':1e6,'萬':1e4};
const MONEY=/(\$?)(\d+(?:\.\d+)?)[ -]?(trillion|billion|million|[TBMK]\b)/gi;
function numbers(en,zh){const e=en.replace(/(\d),(?=\d{3})/g,'$1'),z=zh.replace(/(\d),(?=\d{3})/g,'$1');
 const Z=[...z.matchAll(/(\d+(?:\.\d+)?)\s*(萬億|兆|億|千萬|百萬|萬)?/g)].map(m=>+m[1]*(UNIT[m[2]]||1));
 for(const m of e.matchAll(MONEY)){const u=m[3].toLowerCase();if(u==='k'||(u.length===1&&!m[1]))continue;const v=+m[2]*UNIT[u[0]];if(!Z.some(x=>Math.abs(x/v-1)<.006))return false}
 return(e.replace(MONEY,' ').replace(/\bQ[1-4]\b/g,' ').match(/\d+(?:\.\d+)?/g)||[]).every(x=>Z.some(y=>y===+x||(MONEY.lastIndex=0,MONEY.test(e))&&[1e6,1e9,1e12].some(u=>Math.abs(y/(x*u)-1)<.006))||new RegExp('(^|[^\\d.])'+x.replace('.','\\.')+'(?!\\d|\\.\\d)').test(z))}

/* and countries: Gemini once wrote Ukraine as 烏拉圭 (Uruguay) */
const PLACE=[[/\bUkrain/,/烏克蘭|俄烏/],[/\bRussia/,/俄/],[/\bIran/,/伊朗/],[/\bIraq/,/伊拉克/],[/\bIsrael/,/以色列|以軍|以伊/],[/\bVenezuela/,/委內瑞拉/],[/\bGreenland/,/格陵蘭/],[/\bTaiwan/,/台/],[/\bChina\b/,/中/],[/\bJapan/,/日/],[/\bKorea/,/韓|朝鮮/],[/\bEurope/,/歐/],[/\bIndia\b/,/印度/],[/\bAustralia/,/澳/],[/\bCanad/,/加拿大/],[/\bGerman/,/德/]];

/* mainland-only characters mean that the model slipped into Simplified Chinese */
const SIMP=/[们这随机术为国发说对时过还动产业务长门问间关东车见风马龙电网级经线红组给绝统继续维综编缘职联脑药虽补装订认让训议记讲许论设访证评识诉词试话该详语误请诸读课谁调谈谢贵费资赛赢轮软轻载较输边达迁运进远连迟选遗]/;
const TALK=/[喺嘅咗嘢唔啲冇佢哋嚟]|隨住/;   /* spoken Cantonese */
/* every character has to exist in Traditional Chinese text (the Big5 list, which Hong Kong and Taiwan use) */
const BIG5=(()=>{const u=[];for(let h=0x81;h<=0xfe;h++)for(let l=0x40;l<=0xfe;l++)if(l<0x7f||l>0xa0)u.push(h,l);return new Set(new TextDecoder('big5').decode(Uint8Array.from(u))+'着裏衞峯綫麪滙')})();
const TIDY=[[/([隨之以最今背其])后/g,'$1後'],[/(上升|領先|一般|落後)\s?[（(](?:Rising|Leading|Mediocre|Lagging)[)）]/g,'$1'],[/牠們/g,'它們'],[/(^|[^明])瞭(?![解望然如])/g,'$1了'],[/第 ?(\d) ?波/g,'第 $1 浪'],[/([單幾兩一二三四五六七八九十\d] ?)只(?=股|[^，。]{0,6}股票)/g,'$1隻'],[/板塊份/g,'板塊'],[/就職(數據|報告)/g,'就業$1'],[/好快/g,'很快'],[/空頭回補/g,'淡倉回補'],[/五角大廈/g,'五角大樓'],[/(?:積遜|傑克森)霍爾/g,'傑克遜霍爾'],[/ ?\bbitcoin\b ?/gi,'比特幣']];
function good(en,zh){if(typeof zh!=='string')return'';let t=hk(zh.replace(/[<>⟨⟩*_`]/g,'').replace(/\s+/g,' ').trim());for(const[a,b]of TIDY)t=t.replace(a,b);
 if(/\bMediocre\b/.test(en))t=t.replace(/平庸|中等|普通/g,'一般');
 if(!/[\u4e00-\u9fff]/.test(t)||SIMP.test(t)||TALK.test(t)||[...t].some(c=>c>='\u3400'&&c<='\u9fff'&&!BIG5.has(c))||/\b(?:Rising|Leading|Mediocre|Lagging)\b/.test(t)||t.length<en.length*.12||t.length>en.length*1.6)return'';
 const have=(re,f=x=>x)=>[...new Set(en.match(re)||[])].every(x=>t.includes(f(x)));
 if(!have(/\b[A-Z]{3,5}\b/g,x=>/^(CEO|CFO|EPS|THE|AND|IPO|FDA|USA|GDP|CPI|WHO|OPEC)$/.test(x)?'':x))return'';
 if(!numbers(en,t)||PLACE.some(([a,b])=>a.test(en)&&!b.test(t)))return'';
 if(/[.!?]["”)]?$/.test(en)&&!/[。！？」）]$/.test(t))t=t.replace(/[.．]$/,'')+'。';
 return t}

const SCHEMA={type:'OBJECT',properties:{zh:{type:'ARRAY',items:{type:'OBJECT',properties:{i:{type:'INTEGER'},t:{type:'STRING'}},required:['i','t']}}},required:['zh']};
/* an answer with a small mistake in its JSON, such as a quotation mark inside a sentence: take the sentences out one by one */
const fix=s=>{const zh=[...s.matchAll(/"?i"?\s*:\s*"?(\d+)"?\s*,\s*"?t"?\s*:\s*"((?:[^"\\]|\\.|"(?!\s*[,}]))*)"/g)].map(m=>({i:+m[1],t:m[2].replace(/\\"/g,'"').replace(/\\n/g,' ')}));return zh.length?{zh}:null};

async function main(){
 const old=readJson(OUT)||{},t={},x={},W=wanted();for(const s of W){const o=old.t&&good(s,old.t[s]);if(o)t[s]=o;else if(old.x&&old.x[s])x[s]=old.x[s]}
 const todo=W.filter(s=>!t[s]&&!(x[s]>=TRIES)),save=()=>{const j=JSON.stringify({v:1,t,x});if(j!==JSON.stringify(old)){fs.mkdirSync(path.dirname(OUT),{recursive:true});fs.writeFileSync(OUT,j)}};
 if(!todo.length||!process.env.GEMINI_API_KEY){save();log(todo.length?'no Gemini key.':`all ${W.length} sentences have Chinese${Object.keys(x).length?`, except ${Object.keys(x).length} kept in English`:''}.`);return}
 const t0=Date.now();let done=0,n=0,down=0;
 for(let i=0;i<todo.length&&n<BATCHES&&Date.now()-t0<LIMIT&&down<2;n++){
  const L=[];let c=0;while(i<todo.length&&L.length<LINES&&(c+=todo[i].length)<=CHARS+(L.length?0:1e4))L.push(todo[i++]);
  if(n)await sleep(PACE);
  let o;try{({o}=await gemini(ask(L),[LITE,LITE],{schema:SCHEMA,fix}))}catch(e){down++;log('Gemini: '+String(e.message).slice(0,120));continue}
  down=0;const A=new Map((Array.isArray(o)?o:Array.isArray(o&&o.zh)?o.zh:[]).filter(a=>a&&a.t).map(a=>[+a.i,a.t]));
  L.forEach((s,j)=>{const z=good(s,A.get(j+1));if(z){t[s]=z;delete x[s];done++}else x[s]=(x[s]||0)+1})}
 save();const left=W.filter(s=>!t[s]).length;
 log(`${done} sentences translated in ${n} batches, ${left} of ${W.length} still in English.`)}
module.exports={sents,good,wanted,fix,numbers};
if(require.main===module)main().catch(e=>{console.log('::error::Chinese notes: '+String(e&&e.stack||e).slice(0,600));process.exitCode=1});
