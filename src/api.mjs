const json = (body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export function valid(url) {
    return typeof url === 'string' && /^https:\/\/quotes\.toscrape\.com\/(scroll\/?|js\/?|page\/(?:[1-9]|10|11)\/?)?$/.test(url);
}
export default {
 async fetch(req,env) {
  try {
    const path=new URL(req.url).pathname;
    const sql=(q,...args)=>env.DB.prepare(q).bind(...args);
    if(path==='/jobs' && req.method==='POST'){
      const {url}=await req.json().catch(()=>({})) || {};
      if(!valid(url)) return json({error:'Введите адрес учебной страницы с цитатами.'},400);
      const id=crypto.randomUUID(), now=Date.now();
      const insert=await sql("INSERT INTO jobs(id,url,status,created) SELECT ?,?,'queued',? WHERE NOT EXISTS (SELECT 1 FROM jobs WHERE created>?) AND (SELECT count(*) FROM jobs WHERE created>?)<15",id,url,now,now-10000,now-86400000).run();
      if(!insert.meta.changes) return json({error:'Лимит заданий. Повторите позже.'},429);
      try { await env.JOBS.send({id}); }
      catch {await sql("UPDATE jobs SET status='failed',error='Очередь недоступна' WHERE id=? AND status='queued'",id).run();throw Error('queue');}
      return json({job_id:id,status:'queued'},202);
    }
    const match=path.match(/^\/jobs\/([a-f0-9-]+)(\/result)?$/);
    if(!match || req.method!=='GET') return json({error:'Маршрут не найден'},404);
    const row=await sql('SELECT id AS job_id,status,error'+(match[2]?',result':'')+' FROM jobs WHERE id=?',match[1]).first();
    if(!row)return json({error:'Задание не найдено'},404);
    if(!match[2])return json(row);
    return row.status==='done'?json(JSON.parse(row.result)):json({status:row.status,error:row.error||'Результат ещё не готов'},409);
  } catch {return json({error:'Сервис временно недоступен'},503);}
 }
};
