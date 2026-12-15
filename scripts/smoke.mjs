import assert from 'node:assert/strict';
const base=new URL(process.env.BASE_URL||'https://lab-quotes-api.yekaterinakalyagina1937.workers.dev');
assert.equal(base.protocol,'https:');
assert.ok(base.hostname.endsWith('.workers.dev'));
const signal=AbortSignal.timeout(300000);
async function request(path,status,opts={}){
 const res=await fetch(new URL(path,base),{...opts,signal});
 const text=await res.text();
 assert.equal(res.status,status,text.slice(0,200));
 return JSON.parse(text);
}
const page=await fetch(base,{signal});
assert.ok(page.ok && (await page.text()).includes('Цитатник'));
const {job_id,status}=await request('/jobs',202,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:'https://quotes.toscrape.com/scroll'})});
assert.ok(job_id && status==='queued');
console.log(job_id,status);
const path='/jobs/'+job_id;
for(;;){
 await new Promise(resolve=>setTimeout(resolve,3000));
 const job=await request(path,200);
 console.log(job.status);
 assert.notEqual(job.status,'failed',job.error);
 if(job.status==='done')break;
}
const data=await request(path+'/result',200);
assert.ok(Array.isArray(data)&&data.length>0&&data.every(q=>q.text&&q.author&&Array.isArray(q.tags)));
console.log('PASS',data.length);
