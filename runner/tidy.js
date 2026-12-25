/* Keeps the automatic themes clean: each new one (and each one that got new stocks) is checked once by Gemini.
     node runner/tidy.js      runs right after runner/run.js; changes data/auto/list.json
   The radar groups stocks by how they move, so a stranger can slip in, a group can be a tracked theme under another name,
   and the first name is only Nasdaq's industry label. For every theme the check decides:
     nm    a plain name                      "Enterprise networking gear"
     out   stocks that do another business   they leave the theme's numbers
     into  a tracked theme it belongs to     its stocks join that theme; no second theme on the board
     mix   fewer than 3 stocks share a business: "Mixed movers" on the page, not on the board, in the leaders or the emails
     chk   the stocks that were checked; when the radar adds one, the theme is checked again
   Gemini only sorts the stocks the radar found; it can't add any. Without Gemini a theme stays as the radar made it, with
   a plain label for its industry, and is asked about again later. */
'use strict';
const fs=require('fs'),path=require('path');
const {ROOT,readJson,readDoc}=require('./daily');
const {gemini}=require('./premail');
const {hk}=require('./market');
const {NAMES,INDS,loadNames}=require('./names');

const LIST=path.join(ROOT,'data','auto','list.json'),STATE=path.join(ROOT,'data','auto','tidy.json');
const NOW=+process.env.LOOP_NOW||(process.env.FAKE_NOW?Date.parse(process.env.FAKE_NOW):Date.now());
const log=m=>console.log('Tidy themes: '+m);
const hash=t=>{let h=5381;for(const c of t.slice().sort().join(','))h=((h*33)^c.charCodeAt(0))>>>0;return h.toString(36)};
/* Nasdaq's industry labels in plain words, until Gemini has named the theme */
const PLAIN={'Pharmaceutical Preparations':'Biotech & drugmakers','Biological Products (No Diagnostic Substances)':'Biotech','Prepackaged Software':'Software','Computer Software: Prepackaged Software':'Software','EDP Services':'IT services',
 'Medical/Dental Instruments':'Medical devices','Electromedical & Electrotherapeutic Apparatus':'Medical devices','Medical Specialities':'Medical diagnostics & services','Computer Communications Equipment':'Networking gear','Electronic Components':'Electronic parts & hardware',
 'Semiconductors':'Chips','Military/Government/Technical':'Defense & aerospace suppliers','Water Sewer Pipeline Comm & Power Line Construction':'Power & pipeline builders','Engineering & Construction':'Engineering & construction','Oil & Gas Production':'Oil & gas producers',
 'Natural Gas Distribution':'Natural gas','Metal Fabrications':'Metal parts makers','Industrial Machinery/Components':'Industrial machinery','Radio And Television Broadcasting And Communications Equipment':'Wireless & broadcast gear','Major Banks':'Banks','Investment Bankers/Brokers/Service':'Brokers & exchanges',
 'Property-Casualty Insurers':'Insurers','Real Estate Investment Trusts':'Real estate trusts','Hospital/Nursing Management':'Hospitals & care homes','Catalog/Specialty Distribution':'Online & specialty retail','Air Freight/Delivery Services':'Airlines & air freight','Precious Metals':'Precious metals','Computer Manufacturing':'Computers & storage'};
const plain=d=>{const p=PLAIN[d.ind];return p?`${p} (${d.t.slice(0,2).join(', ')})`:''};

function pageThemes(){const html=fs.readFileSync(path.join(ROOT,'index.html'),'utf8'),get=id=>{const m=new RegExp(`<script[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</script>`).exec(html);return m?JSON.parse(m[1]):{}};
 const meta=get('d-meta'),thm=get('d-thm'),h=/const HIDE=new Set\((\[[^\]]*\])\)/.exec(html),hide=new Set(h?JSON.parse(h[1].replace(/'/g,'"')):[]);
 return Object.fromEntries(Object.keys(thm).filter(k=>meta[k]&&!hide.has(k)).map(k=>[k,{n:meta[k].name,t:thm[k].t}]))}

/* one answer about one theme, checked: only its own stocks, a real tracked theme that shares 2 of them, a usable name */
function decide(d,a,T,taken){
 const fit=[...new Set((Array.isArray(a.fit)?a.fit:[]).map(s=>String(s).trim().toUpperCase()))].filter(s=>d.t.includes(s));
 if(!Array.isArray(a.fit))return null;
 const o={chk:hash(d.t),mix:false,into:'',out:[],nm:d.nm||'',zh:d.zh||''};
 if(fit.length<3)return{...o,mix:true};
 o.out=d.t.filter(s=>!fit.includes(s));
 if(T[a.same_as]&&fit.filter(s=>T[a.same_as].t.includes(s)).length>=2)return{...o,into:a.same_as};
 const nm=String(a.name||'').replace(/[*_`#"]+/g,'').replace(/\s*\([^)]*\)?\s*$/,'').replace(/\s+/g,' ').trim(),bad=nm.length<4||nm.length>42||/\b(mixed|surge|rally|stocks?|movers|momentum|various|diverse|theme|growth)\b/i.test(nm)||d.t.some(s=>s.length>2&&new RegExp(`\\b${s}\\b`).test(nm))||taken.has(nm.toLowerCase());
 const zh=hk(String(a.name_zh||'')).replace(/[*_`#"<>]+/g,'').replace(/\s*[（(][^）)]*[）)]?\s*$/,'').trim();
 if(!bad){o.nm=nm[0].toUpperCase()+nm.slice(1);o.zh=/[\u4e00-\u9fff]/.test(zh)&&zh.length<=20?zh:'';taken.add(nm.toLowerCase())}
 return o}

function ask(todo,T){return `You keep the themes of a swing trader's stock scanner clean. A program groups US stocks whose prices move together. Some groups are a real theme, some hold a stock that does not belong, and some are only chance.

The trader's own themes (id: name: stocks):
${Object.entries(T).map(([k,x])=>`${k}: ${x.n}: ${x.t.join(' ')}`).join('\n')}

Groups to check (stock = company, industry):
${todo.map(d=>`${d.k}${d.nm?` (now named "${d.nm}")`:''}: ${d.t.map(s=>`${s} = ${NAMES[s]||'?'}, ${INDS[s]||'?'}`).join('; ')}`).join('\n')}

Reply with only a JSON object: {"groups":[{"id":"the group's id","fit":["stocks"],"same_as":"","name":"","name_zh":""}]} with one entry for every group.
fit: the largest set of the group's stocks that do the same kind of business. Leave out a stock that does something else, even if it rose at the same time. If fewer than 3 stocks share a business, give an empty list.
same_as: the id of the trader's own theme when the fit stocks do the same business as that theme and it already holds at least 2 of them; otherwise empty.
name: 2 to 5 plain words that say what the fit stocks do, narrow enough to be useful, for example "Enterprise networking gear" or "Government IT services". No tickers, no company names, no words like stocks, growth or surge.
name_zh: the same name in Traditional Chinese as people write it in Hong Kong, 4 to 12 characters, for example "企業網絡設備" or "政府 IT 服務".`}

async function main(){
 const doc=readJson(LIST),list=readDoc('list');if(!Array.isArray(list)){log('no automatic themes.');return}
 const S=readJson(STATE)||{},todo=list.filter(d=>d&&d.k&&!d.off&&Array.isArray(d.t)&&d.chk!==hash(d.t));let ch=0;
 const save=()=>{fs.writeFileSync(LIST,JSON.stringify({...doc,at:NOW,d:JSON.stringify(list)}))};
 for(const d of todo)if(!d.nm&&plain(d)){d.nm=plain(d);ch++}
 if(!todo.length){log('every theme is checked.');return}
 const wait=S.tried?Math.min(6*3600e3,25*60e3*2**Math.max(0,(S.fails||1)-1)):0;
 if(!process.env.GEMINI_API_KEY||(S.fails&&NOW-S.tried<wait)){if(ch)save();log(`${todo.length} to check; Gemini is asked later.`);return}
 try{
  await loadNames(NOW);const T=pageThemes(),batch=todo.slice(0,16),{o,m}=await gemini(ask(batch,T)),A=new Map((Array.isArray(o&&o.groups)?o.groups:[]).filter(a=>a&&typeof a.id==='string').map(a=>[a.id.trim(),a]));
  const taken=new Set([...Object.values(T).map(x=>x.n),...list.filter(d=>!d.off&&!batch.includes(d)).map(d=>d.nm||d.name)].map(s=>s.toLowerCase())),said=[];
  for(const d of batch){const r=A.has(d.k)?decide(d,A.get(d.k),T,taken):null;if(!r)continue;Object.assign(d,r);ch++;
   said.push(`${d.k}: ${r.mix?'mixed movers':r.into?`part of ${T[r.into].n}`:r.nm}${r.out.length?`, without ${r.out.join(' ')}`:''}`)}
  if(!said.length)throw new Error('no usable answer');
  fs.writeFileSync(STATE,JSON.stringify({v:1,tried:NOW,fails:0,by:m}));log(said.join('; ')+'.')}
 catch(e){fs.writeFileSync(STATE,JSON.stringify({v:1,tried:NOW,fails:(S.fails||0)+1}));log(`Gemini could not check ${todo.length} theme${todo.length===1?'':'s'} (${String(e.message).slice(0,160)}).`)}
 if(ch)save()}
module.exports={decide,hash,pageThemes};
if(require.main===module)main().catch(e=>{console.log('::error::Tidy themes: '+String(e&&e.stack||e).slice(0,600));process.exitCode=1});
