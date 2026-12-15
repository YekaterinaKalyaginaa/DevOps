const $=s=>document.querySelector(s);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function get(path,options={}){
 const response=await fetch(path,{...options,signal:AbortSignal.timeout(10000)});
 const body=await response.json();
 if(!response.ok)throw Error(body.error||'Ошибка сервера');
 return body;
}
$('form').onsubmit=async e=>{
 e.preventDefault();
 const button=$('button'), state=$('#state'), results=$('#results');
 button.disabled=true;
 results.replaceChildren();
 $('#job').textContent='';
 state.textContent='Отправляем…';
 try{
  const {job_id}=await get('/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:$('#url').value.trim()})});
  $('#job').textContent='job_id · '+job_id;
  const path='/jobs/'+job_id;
  state.textContent='queued · В очереди';
  const until=Date.now()+300000;
  while(Date.now()<until){
   await pause(2500);
   const job=await get(path);
   if(job.status==='failed')throw Error('failed · '+job.error);
   if(job.status==='running')state.textContent='running · Собираем цитаты';
   if(job.status!=='done')continue;
   const quotes=await get(path+'/result');
   state.textContent='done · Цитат собрано: '+quotes.length;
   for(const q of quotes){
    const card=document.createElement('article'),quote=document.createElement('blockquote');
    quote.textContent=q.text;
    card.append(quote,document.createTextNode(q.author+' · '+q.tags.join(', ')));
    results.append(card);
   }
   button.textContent='Собрать ещё';
   return;
  }
  throw Error('Время ожидания истекло');
 }catch(error){
  state.textContent=error instanceof TypeError||error.name==='TimeoutError'||error instanceof SyntaxError?'Не удалось получить ответ. Проверьте соединение.':error.message;
  button.textContent='Повторить';
 }finally{button.disabled=false;}
};
