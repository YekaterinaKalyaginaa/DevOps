import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import api,{valid} from '../src/api.mjs';
test('URL allowlist',()=>{
 for(const url of ['http://localhost','https://quotes.toscrape.com.evil.example/','https://quotes.toscrape.com/page/90/'])assert.equal(valid(url),false);
 assert.ok(valid('https://quotes.toscrape.com/scroll'));
 assert.ok(valid('https://quotes.toscrape.com/page/11/'));
 assert.equal(valid('https://quotes.toscrape.com/page/12/'),false);
});
test('job lifecycle and queue failure',async()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync('schema.sql','utf8'));
 let sent;
 const env={DB:{prepare:q=>({bind:(...args)=>({
  first:()=>db.prepare(q).get(...args),run:()=>({meta:db.prepare(q).run(...args)})
 })})},JOBS:{send:x=>{sent=x}}};
 const call=(path,url)=>api.fetch(new Request('https://example.org/jobs'+path,url?{method:'POST',body:JSON.stringify({url})}:{}),env);
 assert.equal((await call('','bad')).status,400);
 assert.equal((await call('/abc')).status,404);
 const url='https://quotes.toscrape.com/scroll';
 const post=await call('',url);
 assert.equal(post.status,202);
 assert.equal(sent.id,(await post.json()).job_id);
 const path='/'+sent.id;
 assert.equal((await (await call(path)).json()).status,'queued');
 assert.equal((await call(path+'/result')).status,409);
 assert.equal((await call('',url)).status,429);
 db.exec("UPDATE jobs SET status='done',result='[1]',created=0");
 assert.deepEqual(await (await call(path+'/result')).json(),[1]);
 env.JOBS.send=()=>{throw Error()};
 assert.equal((await call('',url)).status,503);
 assert.equal(db.prepare("SELECT count(*) n FROM jobs WHERE status='failed'").get().n,1);
 db.close();
});
