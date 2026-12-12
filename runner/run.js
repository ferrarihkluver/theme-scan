/* Cloud price refresh for the Theme scanner website.
   Opens the scanner page in headless Chrome and lets it run one update exactly as the Mac app does:
   Alpaca prices through curl, theme scoring, the new-theme radar and auto themes.
   What the Mac app saved in claude.ai's database is saved here as data/<path>.json files instead. */
const {chromium}=require(process.env.PW_MODULE||'playwright-core');
const fs=require('fs'),fsp=fs.promises,path=require('path'),os=require('os'),crypto=require('crypto'),{spawn}=require('child_process');

const ROOT=path.resolve(__dirname,'..');
const CACHE=path.resolve(process.env.SCANNER_CACHE||path.join(os.homedir(),'.cache','theme-scanner'));
const DATA=path.join(ROOT,'data'),STATE=path.join(ROOT,'state','ls.json');
const KEY=process.env.ALPACA_KEY_ID||'',SEC=process.env.ALPACA_SECRET_KEY||'';
const FORCE=process.env.FORCE_RUN==='true';
const ORIGIN='https://scanner.run';

function nyNow(){const f=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',weekday:'short',hour:'numeric',minute:'numeric',hourCycle:'h23'});
 const p=Object.fromEntries(f.formatToParts(new Date()).map(x=>[x.type,x.value]));return{wd:p.weekday,min:(+p.hour)*60+(+p.minute)}}
function out(k,v){if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,`${k}=${v}\n`)}
/* a stray error inside a page callback must not end the whole update */
process.on('unhandledRejection',e=>console.log('::warning::'+String(e&&e.message||e).slice(0,300)));
async function hashOf(f){try{return crypto.createHash('sha256').update(await fsp.readFile(f)).digest('hex')}catch(e){return''}}

(async()=>{
 const ny=nyNow(),open=!['Sat','Sun'].includes(ny.wd)&&ny.min>=565&&ny.min<=995; /* 9:25 AM to 4:35 PM New York */
 if(!open&&!FORCE){console.log('The US market is closed now, nothing to update.');out('ran','false');return}
 if(!KEY||!SEC){console.log('::error::Add the ALPACA_KEY_ID and ALPACA_SECRET_KEY secrets in the repository settings first.');process.exitCode=1;return}
 await fsp.mkdir(CACHE,{recursive:true});
 const cacheFiles=['main-cache.json','radar-cache.json'].map(f=>path.join(CACHE,'theme-scanner-prices',f));
 const before=await Promise.all(cacheFiles.map(hashOf));
 let ls={};try{ls=JSON.parse(await fsp.readFile(STATE,'utf8'))}catch(e){}

 let stopping=false,inflight=0,diagAt=0;const t0=Date.now();
 const track=async fn=>{inflight++;try{return await fn()}finally{inflight--}};
 const inCache=f=>{const r=path.resolve(String(f));if(r!==CACHE&&!r.startsWith(CACHE+path.sep))throw new Error('outside the cache folder: '+f);return r};
 const docFile=p=>{if(!/^(live|auto)\/[a-z]+$/.test(String(p)))throw new Error('bad document path');return path.join(DATA,p+'.json')};

 const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:process.env.CHROME_CHANNEL||'chrome'});
 const ctx=await browser.newContext();
 /* the page's own files; a file that is not there yet (data/live/pre.json before the first premarket run) is a 404,
    never a crash of the whole update */
 await ctx.route('**/*',async r=>{try{const u=new URL(r.request().url());
  if(u.origin!==ORIGIN)return await r.abort();
  const f=path.resolve(ROOT,'.'+decodeURIComponent(u.pathname));if(!f.startsWith(ROOT+path.sep))return await r.abort();
  const st=await fsp.stat(f).catch(()=>null);if(!st||!st.isFile())return await r.fulfill({status:404,contentType:'text/plain',body:'not found'});
  return await r.fulfill({path:f})}catch(e){try{await r.abort()}catch(_){}}});

 /* the page's shell commands: only its own curl downloads and the private Alpaca header file */
 await ctx.exposeBinding('__nodeExec',(_,cmd,input,timeout)=>track(()=>new Promise((res,rej)=>{
  if(stopping)return rej(new Error('stopped'));
  cmd=String(cmd);if(!/^curl -sS /.test(cmd)&&!/^umask 077; cat > '[^']+'$/.test(cmd))return rej(new Error('command not allowed'));
  if(cmd.startsWith('umask')){const f=inCache(cmd.match(/cat > '([^']+)'$/)[1]);return fsp.writeFile(f,String(input||''),{mode:0o600}).then(()=>res({stdout:'',stderr:'',code:0}),rej)}
  const ch=spawn('bash',['-c',cmd],{cwd:CACHE});let so='',se='';ch.stdout.on('data',d=>so+=d);ch.stderr.on('data',d=>se+=d);
  const tm=setTimeout(()=>ch.kill('SIGKILL'),Math.min(+timeout||300e3,600e3));
  ch.on('close',(code,signal)=>{clearTimeout(tm);res({stdout:so,stderr:se.slice(-2000),code,signal})})})));
 await ctx.exposeBinding('__nodeFs',(_,op,f,data)=>track(async()=>{
  if(stopping&&op!=='read'&&op!=='exists'&&op!=='stat')throw new Error('stopped');const p=inCache(f);
  if(op==='mkdir'){await fsp.mkdir(p,{recursive:true});return}
  if(op==='exists')return fs.existsSync(p);
  if(op==='read')return await fsp.readFile(p,'utf8');
  if(op==='write'){const tmp=p+'.part';await fsp.writeFile(tmp,String(data));await fsp.rename(tmp,p);return}
  if(op==='rm'){await fsp.rm(p,{force:true});return}
  if(op==='stat'){const s=await fsp.stat(p);return{mtimeMs:s.mtimeMs,size:s.size,isFile:s.isFile()}}
  throw new Error('unknown op')}));
 await ctx.exposeBinding('__nodeDb',(_,op,p,d)=>track(async()=>{const f=docFile(p);
  if(op==='get'){try{return JSON.parse(await fsp.readFile(f,'utf8'))}catch(e){return null}}
  if(op==='set'){if(stopping)return;await fsp.mkdir(path.dirname(f),{recursive:true});await fsp.writeFile(f,JSON.stringify(d));
   if(p==='live/diag')diagAt=Date.now();return}
  throw new Error('unknown op')}));

 await ctx.addInitScript(({key,sec,ls,cache})=>{
  try{localStorage.clear();for(const [k,v] of Object.entries(ls||{}))if(typeof v==='string'&&k!=='ts_alpaca')localStorage.setItem(k,v);localStorage.setItem('ts_alpaca',JSON.stringify({k:key,s:sec}))}catch(e){}
  const F=(op,f,d)=>window.__nodeFs(op,f,d);
  const desk={install:{state:async()=>'installed',request:async()=>'installed',open:async()=>'opened'},
   permissions:{state:async()=>'granted',request:async()=>({'full-access':'granted'}),manage:async()=>{}},
   os:{platform:async()=>'linux',tmpdir:async()=>cache,homedir:async()=>cache},app:{dock:{setIcon:async()=>({written:false})}},
   fs:{mkdir:p=>F('mkdir',p),exists:p=>F('exists',p),readFile:p=>F('read',p),writeFile:(p,d)=>F('write',p,String(d)),rm:p=>F('rm',p),stat:p=>F('stat',p)},
   childProcess:{exec:(cmd,o)=>window.__nodeExec(cmd,(o&&o.input)||'',(o&&o.timeout)||300e3)}};
  const db={doc:p=>({onSnapshot:cb=>{window.__nodeDb('get',p).then(d=>cb(d?{exists:true,data:()=>d}:{exists:false,data:()=>undefined}),()=>{});return()=>{}},
   get:async()=>{const d=await window.__nodeDb('get',p);return{exists:!!d,data:()=>d}},set:d=>window.__nodeDb('set',p,d)})};
  window.claude={use:async n=>n==='desktop'?desk:n==='db'?db:null};
  window.__CLOUD=true;   /* the page does the cloud-only steps (the radar's daily stock list) */
 },{key:KEY,sec:SEC,ls,cache:CACHE});

 const page=await ctx.newPage();
 page.on('pageerror',e=>console.log('page error:',String(e.message||e).slice(0,300)));
 page.on('console',m=>{const t=m.text();if(t.startsWith('[cloud] '))console.log(t.slice(8,400))});
 await page.goto(ORIGIN+'/index.html');
 const limit=Date.now()+(+process.env.RUN_MINUTES||16)*60e3;
 while(!diagAt&&Date.now()<limit)await new Promise(r=>setTimeout(r,1000));
 await new Promise(r=>setTimeout(r,1500));
 try{const keep=await page.evaluate(()=>{const o={};for(const k of ['ts_log','ts_iv']){const v=localStorage.getItem(k);if(v!=null)o[k]=v}return o});
  await fsp.mkdir(path.dirname(STATE),{recursive:true});await fsp.writeFile(STATE,JSON.stringify(keep))}catch(e){}
 stopping=true;
 while(inflight>0)await new Promise(r=>setTimeout(r,200));
 await browser.close();
 for(const f of ['alpaca-headers.txt','ap-test.json'])await fsp.rm(path.join(CACHE,'theme-scanner-prices',f),{force:true});

 let diag=null;try{diag=JSON.parse(JSON.parse(await fsp.readFile(path.join(DATA,'live','diag.json'),'utf8')).d)}catch(e){}
 const lastRun=diag&&diag.log&&diag.log[diag.log.length-1];
 if(!diagAt){console.log('::warning::The update did not finish in time.')}
 else if(lastRun&&!lastRun.ok){console.log('::warning::Update failed: '+(lastRun.m||'unknown error'))}
 else console.log(`Updated: ${lastRun?lastRun.n:'?'} Alpaca requests in ${lastRun?lastRun.s:'?'} s.`);
 const after=await Promise.all(cacheFiles.map(hashOf));
 out('ran','true');out('cache_changed',String(after.some((h,i)=>h&&h!==before[i])));
 console.log(`took ${Math.round((Date.now()-t0)/1000)} s`);
})().catch(e=>{console.log('::error::'+String(e&&e.stack||e).slice(0,800));process.exitCode=1});
