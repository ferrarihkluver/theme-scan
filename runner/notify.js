/* Sends a short message to whichever channels are set up as repository secrets (the same ones the v8 signal uses):
   NTFY_TOPIC (ntfy phone push), GMAIL_ADDRESS + GMAIL_APP_PASSWORD (+ optional MAIL_TO), TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID.
   Returns the channels that took it, like "ntfy,gmail", or '' when none is set up or all failed. */
'use strict';
const fs=require('fs'),path=require('path'),os=require('os'),cp=require('child_process');

const hasChannel=()=>!!((process.env.TELEGRAM_BOT_TOKEN&&process.env.TELEGRAM_CHAT_ID)||process.env.NTFY_TOPIC||(process.env.GMAIL_ADDRESS&&process.env.GMAIL_APP_PASSWORD));
async function notify(title,text,{urgent=false,tag=''}={}){
 const via=[];if(!hasChannel())return '';
 const tg=process.env.TELEGRAM_BOT_TOKEN,chat=process.env.TELEGRAM_CHAT_ID;
 if(tg&&chat){try{const r=await fetch(`https://api.telegram.org/bot${tg}/sendMessage`,{method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({chat_id:chat,text:`${title}\n${text}`,disable_web_page_preview:true}),signal:AbortSignal.timeout(30e3)});
  if(r.ok)via.push('telegram');else console.log(`::warning::Telegram answered HTTP ${r.status}`)}catch(e){console.log('::warning::Telegram: '+e.message)}}
 const topic=process.env.NTFY_TOPIC;
 if(topic){try{const r=await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`,{method:'POST',body:text,signal:AbortSignal.timeout(30e3),
   headers:{Title:encodeURIComponent(title),Priority:urgent?'high':'default',Tags:tag||(urgent?'warning':'white_check_mark')}});
  if(r.ok)via.push('ntfy');else console.log(`::warning::ntfy answered HTTP ${r.status}`)}catch(e){console.log('::warning::ntfy: '+e.message)}}
 const user=process.env.GMAIL_ADDRESS,pass=process.env.GMAIL_APP_PASSWORD;
 if(user&&pass){try{const to=process.env.MAIL_TO||user;
   const subj=`=?UTF-8?B?${Buffer.from(title).toString('base64')}?=`;
   const mail=[`From: ${user}`,`To: ${to}`,`Subject: ${subj}`,'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64','',Buffer.from(text).toString('base64').replace(/.{76}/g,'$&\r\n')].join('\r\n');
   const f=path.join(os.tmpdir(),'theme-scan-mail.txt');fs.writeFileSync(f,mail,{mode:0o600});
   const r=cp.spawnSync('curl',['-sS','--ssl-reqd','--url','smtps://smtp.gmail.com:465','--user',`${user}:${pass}`,'--mail-from',user,'--mail-rcpt',to,'--upload-file',f],{encoding:'utf8',timeout:60e3});
   fs.rmSync(f,{force:true});
   if(r.status===0)via.push('gmail');else console.log('::warning::Gmail: '+(r.stderr||'').slice(0,200))}catch(e){console.log('::warning::Gmail: '+e.message)}}
 return via.join(',')}

module.exports={notify,hasChannel};
