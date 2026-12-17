'use strict';
(function(){
 const host=document.getElementById('openings-admin');
 if(!host)return;
 const $=id=>document.getElementById(id),labels={pending:'Սպասվում է',open:'Հայտերը բաց են',extended:'Վերջնաժամկետը երկարաձգվել է',closed:'Հայտերի ընդունումն ավարտված է'};
 let catalog=null,selected=null,offset=0,busy=false;
 const message=(msg,bad=false)=>{$('oa-message').textContent=msg;$('oa-message').classList.toggle('error',bad)};
 async function request(path,body){const r=await fetch(path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'same-origin'});const data=await r.json();if(!r.ok)throw Error(data.error||'Հարցման սխալ');return data}
 async function work(fn,button){if(busy)return;busy=true;if(button)button.disabled=true;try{await fn()}catch(e){message(e.message,true)}finally{busy=false;if(button)button.disabled=false}}
 function opt(value,label){const el=document.createElement('option');el.value=value;el.textContent=label;return el}
 function clearSelection(){selected=null;$('oa-editor').hidden=true}
 async function loadCatalog(){
  clearSelection();catalog=await request('/api/admin/openings/catalog?q='+encodeURIComponent($('oa-search').value.trim())+'&offset='+offset);
  $('oa-setup').hidden=catalog.enabled;$('oa-catalog').hidden=!catalog.enabled;
  if(!catalog.enabled){message('Մոդուլը դեռ միացված չէ։ Միացրեք այն մեկ անգամ՝ ստեղծելով միայն նոր աղյուսակները։');return}
  $('oa-program').replaceChildren(opt('','Ընտրեք հրապարակված ծրագիրը'),...catalog.programs.map(p=>opt(p.id,p.name+' · '+p.id.slice(0,8))));
  $('oa-count').textContent=catalog.total?Math.min(offset+1,catalog.total)+'–'+Math.min(offset+catalog.programs.length,catalog.total)+' / '+catalog.total+' ծրագիր':'Ծրագրեր չեն գտնվել։';
  $('oa-prev').disabled=offset===0;$('oa-next').disabled=!catalog.next;
  message('Ընտրեք ծրագիր, փուլ և տարի։ Օրացույցի կանխատեսվող ժամկետները չեն փոխվում։');
 }
 async function loadProgram(){
  const id=$('oa-program').value;if(!id){clearSelection();return}
  selected=await request('/api/admin/openings/program?id='+encodeURIComponent(id));
  $('oa-name').textContent=selected.name;$('oa-phase').replaceChildren(...selected.phases.map(p=>opt(p.id,p.label)));
  $('oa-year').min=selected.year-5;$('oa-year').max=selected.year+5;$('oa-year').value=selected.year;
  $('oa-editor').hidden=false;loadPhase();
 }
 function currentEntry(){return selected?.entries.find(x=>x.phase_id===$('oa-phase').value&&x.cycle_year===Number($('oa-year').value))}
 function loadPhase(){
  const entry=currentEntry();$('oa-status').value=entry?.status||'pending';$('oa-opened').value=entry?.opened_on||'';$('oa-deadline').value=entry?.deadline_on||'';
  $('oa-details').value=entry?.details_url??selected.details_url??'';$('oa-apply').value=entry?.apply_url??selected.apply_url??'';
  $('oa-notify').checked=false;$('oa-notify').disabled=$('oa-status').value==='pending';
  $('oa-prior').textContent=entry?'Վերջին հաստատված կարգավիճակ՝ '+labels[entry.status]+' · '+new Date(entry.updated_at).toLocaleString('hy-AM',{timeZone:'Asia/Yerevan'}):'Այս փուլի և տարվա համար դեռ հաստատված գրառում չկա։';
 }
 $('oa-open').onclick=e=>work(()=>{offset=0;return loadCatalog()},e.currentTarget);
 $('oa-init').onclick=e=>work(async()=>{await request('/api/admin/openings/setup',{});await loadCatalog();message('Հայտերի կարգավիճակների մոդուլը միացված է։')},e.currentTarget);
 $('oa-query').onsubmit=e=>{e.preventDefault();work(()=>{offset=0;return loadCatalog()},e.currentTarget.querySelector('button'))};
 $('oa-prev').onclick=()=>work(()=>{offset=Math.max(0,offset-40);return loadCatalog()});
 $('oa-next').onclick=()=>work(()=>{offset+=40;return loadCatalog()});
 $('oa-program').onchange=()=>work(loadProgram);
 $('oa-phase').onchange=loadPhase;$('oa-year').onchange=loadPhase;
 $('oa-status').onchange=()=>{const state=$('oa-status').value;$('oa-notify').disabled=state==='pending';$('oa-notify').checked=false};
 $('oa-editor').onsubmit=e=>{e.preventDefault();work(async()=>{
  if(!selected)return;const state=$('oa-status').value,notify=$('oa-notify').checked;
  const body={program_id:selected.id,phase_id:$('oa-phase').value,cycle_year:Number($('oa-year').value),status:state,opened_on:$('oa-opened').value,deadline_on:$('oa-deadline').value,details_url:$('oa-details').value.trim(),apply_url:$('oa-apply').value.trim(),notify,revision:currentEntry()?.revision||0};
  if(notify&&!confirm('Հրապարակե՞լ այս հաստատված կարգավիճակը և ծանուցել ակտիվ բաժանորդներին։'))return;
  if(!notify&&!confirm('Պահպանե՞լ կարգավիճակը՝ առանց ծանուցման։'))return;
  const result=await request('/api/admin/openings/publish',body);
  selected=await request('/api/admin/openings/program?id='+encodeURIComponent(selected.id));loadPhase();
  message(result.notified?'Կարգավիճակը պահպանվեց, ծանուցումը հրապարակվեց։':result.duplicate?'Կարգավիճակը պահպանվեց։ Նույն ծանուցումն արդեն հրապարակված էր։':'Կարգավիճակը պահպանվեց՝ առանց ծանուցման։');
 },e.currentTarget.querySelector('button[type=submit]'))};
})();
