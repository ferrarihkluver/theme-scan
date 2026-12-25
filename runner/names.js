/* Company names and industries from Nasdaq's stock list, which the page's radar saves each day (runner/notes.js, runner/tidy.js).
     await loadNames(now)  fills NAMES {AAPL:'Apple'} and INDS {AAPL:'Computer Manufacturing'} and returns how many it read */
'use strict';
const fs=require('fs'),path=require('path');
const NASDAQ=(process.env.NASDAQ_URL||'https://api.nasdaq.com').replace(/\/+$/,'');
const CACHE=path.resolve(process.env.SCANNER_CACHE||path.join(require('os').homedir(),'.cache','theme-scanner'));
const SYMOK=/^[A-Z][A-Z0-9.\-]{0,9}$/;
const NAMES={},INDS={};
const LEGAL=/[\s,]+(inc|incorporated|corp|corporation|co|company|ltd|limited|plc|p\.l\.c|s\.?a|n\.?v|se|ag|asa|oyj|s\.?p\.?a|l\.?p|llc|l\.l\.c)\.?$/i;
const BRANDISH=/[\s,]+(holdings?|group|technologies|technology|international|enterprises|industries)\.?$/i;
function shortName(raw){let s=String(raw||'').replace(/\((the|new)\)/ig,' ').replace(/\s+/g,' ').trim();
 s=s.replace(/\s+(-\s+)?(Class [A-C]\b|Series [A-C]\b|Common Stock|Common Shares?|Ordinary Shares?|American Depositary|Depositary Shares?|Sponsored ADR|ADRs?\b|Subordinate Voting|Voting Shares|Units?\b|Warrants?\b).*$/i,'');
 for(let i=0;i<5;i++){let t=s.replace(LEGAL,'');if(t===s){t=s.replace(BRANDISH,'');if(t.replace(/[^A-Za-z0-9]/g,'').length<5)t=s}if(t===s||!t.trim())break;s=t}
 s=s.replace(/^the\s+/i,'').replace(/[,.\s]+$/,'').replace(/[‘’]/g,"'");
 return s.split(' ').slice(0,3).join(' ').slice(0,40)}
async function loadNames(NOW=Date.now()){const dir=path.join(CACHE,'theme-scanner-prices');let n=0;
 for(const ex of ['nasdaq','nyse']){let txt=null;
  try{const f=path.join(dir,`universe-${ex}.json`);if(NOW-fs.statSync(f).mtimeMs<30*864e5)txt=fs.readFileSync(f,'utf8')}catch(e){}
  if(!txt)try{const r=await fetch(`${NASDAQ}/api/screener/stocks?tableonly=true&limit=10000&download=true&exchange=${ex}`,{signal:AbortSignal.timeout(60e3),
    headers:{'user-agent':'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15','accept':'application/json, text/plain, */*','origin':'https://www.nasdaq.com','referer':'https://www.nasdaq.com/'}});
   if(r.ok)txt=await r.text()}catch(e){}
  try{for(const x of JSON.parse(txt).data.rows){const s=String(x.symbol||'').trim().replace('/','-');if(!SYMOK.test(s))continue;
    const nm=shortName(x.name);if(nm)NAMES[s]=nm;const ind=String(x.industry||'').split(':').pop().trim();if(ind)INDS[s]=ind.slice(0,60);n++}}catch(e){}}
 return n}
module.exports={NAMES,INDS,loadNames};
