import assert from 'node:assert/strict';
const base=new URL(process.env.BASE_URL||'https://lab-quotes-api.yekaterinakalyagina1937.workers.dev');
assert.equal(base.protocol,'https:');
assert.ok(base.hostname.endsWith('.workers.dev'));
const signal=AbortSignal.timeout(300000);
async function check(path,status,url){
    const options=url?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url})}:{};
    const response=await fetch(new URL(path,base),{...options,signal});
    const body=await response.json();
    console.log(response.status,body);
    assert.equal(response.status,status);
    return body;
}
await check('/jobs',400,'https://example.com/');
await check('/jobs/'+crypto.randomUUID(),404);
const job=await check('/jobs',202,'https://quotes.toscrape.com/page/11/');
assert.equal(job.status,'queued');
const path='/jobs/'+job.job_id;
await check(path+'/result',409);
for(;;){
    await new Promise(resolve=>setTimeout(resolve,3000));
    const state=await check(path,200);
    if(state.status==='failed'){
        assert.equal(state.error,'Цитаты не найдены');
        assert.equal((await check(path+'/result',409)).status,'failed');
        console.log('PASS failed');
        break;
    }
    assert.ok(['queued','running'].includes(state.status));
}
