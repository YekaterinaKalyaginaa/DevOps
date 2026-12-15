import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';

test('duplicate delivery, expired lease, retry, DLQ and stale jobs',async()=>{
 let runs=0;
 mock.module('@cloudflare/playwright',{namedExports:{launch:async()=>{}}});
 mock.module('../src/collect-quotes.js',{namedExports:{collectQuotes:async()=>{
  if(++runs>1)throw Error('network');
  return [{text:'ok'}];
 }}});
 const {default:worker}=await import('../src/consumer.mjs');
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync('schema.sql','utf8'));
 const env={DB:{prepare:q=>({bind:(...args)=>({
  first:()=>db.prepare(q).get(...args),run:()=>db.prepare(q).run(...args)
 })})}};
 const insert=id=>db.prepare("INSERT INTO jobs(id,url,status,created,lease) VALUES(?,'https://quotes.toscrape.com/scroll','running',1,1)").run(id);
 const row=id=>db.prepare('SELECT * FROM jobs WHERE id=?').get(id);
 let ack=0,retry=0;
 const send=(id,queue='lab-quotes-jobs')=>worker.queue({queue,messages:[{body:{id},ack(){ack++},retry(){retry++}}]},env,{});
 insert('old');
 await send('old');
 await send('old');
 assert.equal(ack,2);
 assert.equal(runs,1);
 assert.equal(row('old').status,'done');
 insert('broken');
 await send('broken');
 assert.equal(retry,1);
 await send('broken','lab-quotes-dlq');
 assert.equal(row('broken').status,'failed');
 insert('expired');
 await worker.scheduled(null,env);
 assert.equal(row('expired').status,'failed');
 assert.equal(row('old').status,'done');
 db.close();
});
