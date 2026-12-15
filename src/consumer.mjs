import {launch} from '@cloudflare/playwright';
import {collectQuotes} from './collect-quotes.js';
import {valid} from './api.mjs';

export default {
 async scheduled(_,env){
   await env.DB.prepare("UPDATE jobs SET status='failed',error='Истекло время обработки' WHERE status IN ('queued','running') AND created<?").bind(Date.now()-240000).run();
 },
 async queue(batch,env,ctx){
   for(const msg of batch.messages){
     const {id}=msg.body;
     const sql=(q,...args)=>env.DB.prepare(q).bind(...args);
     if(batch.queue==='lab-quotes-dlq'){
       await sql("UPDATE jobs SET status='failed',error='Попытки исчерпаны' WHERE id=? AND status IN ('queued','running')",id).run();
       msg.ack();continue;
     }
     const token=crypto.randomUUID(), now=Date.now();
     const job=await sql("UPDATE jobs SET status='running',attempt=?,lease=? WHERE id=? AND (status='queued' OR (status='running' AND lease<?)) RETURNING url",token,now+70000,id,now).first();
     if(!job){
       const row=await sql('SELECT status FROM jobs WHERE id=?',id).first();
       if(row?.status==='running')msg.retry({delaySeconds:75});else msg.ack();
       continue;
     }
     let timer,active,expired=false;
     try {
       if(!valid(job.url))throw Error('invalid');
       const work=collectQuotes(job.url,async()=>{
         const browser=await launch(env.BROWSER);
         if(expired){await browser.close();throw Error('late');}
         active=browser;
         return browser;
       },stage=>console.log(id,stage));
       const result=await Promise.race([work,new Promise((_,reject)=>{
         timer=setTimeout(()=>{expired=true;reject(Error('timeout'));},60000);
       })]);
       await sql("UPDATE jobs SET status='done',result=? WHERE id=? AND attempt=? AND status='running'",JSON.stringify(result),id,token).run();
       msg.ack();
     } catch(e){
       console.error(id,e.name,e.message.slice(0,100));
       if(expired && active)ctx.waitUntil(active.close().catch(()=>{}));
       if(['No quotes collected','invalid'].includes(e.message)||e.message.includes('429')){
          await sql("UPDATE jobs SET status='failed',error=? WHERE id=? AND attempt=? AND status='running'",e.message.includes('429')?'Лимит браузера исчерпан':'Цитаты не найдены',id,token).run();
          msg.ack();
       }else{
          await sql("UPDATE jobs SET lease=0 WHERE id=? AND attempt=?",id,token).run();
          msg.retry({delaySeconds:15});
       }
     } finally {clearTimeout(timer);}
   }
 }
};
