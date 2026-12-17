'use strict';
(function(){
 const host=document.getElementById('openings-admin');if(!host)return;
 const $=id=>document.getElementById(id),labels={pending:'Սպասվում է',open:'Հայտերը բաց են',extended:'Վերջնաժամկետը երկարաձգվել է',closed:'Հայտերի ընդունումն ավարտված է'};
 const planLabels={planned:'Պլանավորված',published:'Հրապարակված',cancelled:'Չեղարկված',missed:'Վերջնաժամկետն անցել է',review:'Ստուգման կարիք ունի'};
 const archiveLabels={closed:'Փակված',deadline_passed:'Վերջնաժամկետն անցել է',superseded:'Փոխարինվել է նոր հայտափուլով',reset_pending:'Վերադարձվել է սպասման'};
 const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Yerevan',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 let catalog=null,selected=null,offset=0,busy=false,recordMode='',recordOffset=0,editPlan=null;
 const msg=(m,bad=false)=>{$('oa-message').textContent=m;$('oa-message').classList.toggle('error',bad)};
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};
 async function request(path,body){const r=await fetch(path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'same-origin'});const d=await r.json();if(!r.ok)throw Error(d.error||'Հարցման սխալ');return d}
 async function work(fn,button){if(busy)return;busy=true;if(button)button.disabled=true;try{await fn()}catch(e){msg(e.message,true)}finally{busy=false;if(button)button.disabled=false}}
 function opt(value,label){const n=el('option',label);n.value=value;return n}
 function clearSelection(){selected=null;editPlan=null;$('oa-editor').hidden=true}
 async function loadCatalog(){
  clearSelection();catalog=await request('/api/admin/openings/catalog?q='+encodeURIComponent($('oa-search').value.trim())+'&offset='+offset);
  $('oa-setup').hidden=catalog.enabled;$('oa-catalog').hidden=!catalog.enabled;
  const health=$('oa-scheduler-status'),r=catalog.scheduler;
  health.hidden=!catalog.enabled;
  health.textContent=!r?'Ավտոմատ ստուգման գործարկումը դեռ չի գրանցվել։':'Վերջին ավտոմատ ստուգումը՝ '+new Date(r.finished_at).toLocaleString('hy-AM',{timeZone:'Asia/Yerevan'})+' · '+(r.status==='ok'?'Հաջող':'Ստուգման կարիք ունի')+' · Մշակված՝ '+r.checked+' · Հրապարակված՝ '+r.published+' · Խափանումներ՝ '+r.failed;

  if(!catalog.enabled){msg('Միացրեք կամ թարմացրեք մոդուլը՝ պահպանելով գործող տվյալները։');return}
  $('oa-program').replaceChildren(opt('','Ընտրեք հրապարակված ծրագիրը'),...catalog.programs.map(p=>opt(p.id,p.name+(p.oneoff?' · Մեկանգամյա':'')+' · '+p.id.slice(0,8))));
  $('oa-count').textContent=catalog.total?Math.min(offset+1,catalog.total)+'–'+Math.min(offset+catalog.programs.length,catalog.total)+' / '+catalog.total+' ծրագիր':'Ծրագրեր չեն գտնվել։';
  $('oa-prev').disabled=offset===0;$('oa-next').disabled=!catalog.next;msg('Ընտրեք ծրագիր, փուլ և տարի։');
 }
 async function loadProgram(id=$('oa-program').value){
  if(!id){clearSelection();return}
  selected=await request('/api/admin/openings/program?id='+encodeURIComponent(id));
  if(![...$('oa-program').options].some(n=>n.value===id))$('oa-program').append(opt(id,selected.name));
  $('oa-program').value=id;$('oa-name').textContent=selected.name+(selected.oneoff?' · Մեկանգամյա ծրագիր':'');$('oa-phase').replaceChildren(...selected.phases.map(p=>opt(p.id,p.label)));
  $('oa-year').min=selected.year-5;$('oa-year').max=selected.year+5;$('oa-year').value=selected.year;
  $('oa-editor').hidden=false;loadPhase();
 }
 function current(){return selected?.entries.find(x=>x.phase_id===$('oa-phase').value&&x.cycle_year===Number($('oa-year').value))}
 function clearDates(){for(const id of ['oa-opened','oa-deadline','oa-details'])$(id).value=''}
 function fields(){
  const state=$('oa-status').value,plan=state==='planned',canNew=!selected?.oneoff&&['open','extended'].includes(state);
  $('oa-plan-confirm').hidden=!plan;$('oa-confirmed').required=plan;$('oa-opened').required=plan;
  $('oa-new-line').hidden=plan;$('oa-new').disabled=!canNew;if(!canNew)$('oa-new').checked=false;
  $('oa-notify').disabled=state==='pending';$('oa-save').textContent=plan?(editPlan?'Թարմացնել պլանը':'Պլանավորել մեկնարկը'):'Հաստատել և պահպանել';
 }
 function loadPhase(){
  editPlan=null;const r=current();$('oa-status').value=r?.status||'pending';$('oa-opened').value=r?.opened_on||'';$('oa-deadline').value=r?.deadline_on||'';$('oa-details').value=r?.details_url||'';
  $('oa-new').checked=false;$('oa-confirmed').checked=false;$('oa-notify').checked=false;fields();
  $('oa-prior').textContent=r?'Վերջին հաստատված կարգավիճակ՝ '+labels[r.status]+(r.deadline_on&&r.deadline_on<today()?' · Ժամկետն անցել է':''):'Այս փուլի և տարվա համար դեռ հաստատված գրառում չկա։';
 }
 async function loadRecords(){
  if(!recordMode)return;
  const d=await request('/api/admin/openings/'+recordMode+'?q='+encodeURIComponent($('oa-records-search').value.trim())+'&offset='+recordOffset);
  $('oa-records').hidden=false;$('oa-records-title').textContent=recordMode==='schedules'?'Պլանավորված հայտափուլեր':'Հայտափուլերի արխիվ';
  const list=$('oa-records-list');list.replaceChildren();
  for(const r of d.entries){
   const card=el('div',undefined,'item');card.append(el('strong',r.name||r.program_name),el('p',r.phase_label+' · '+r.cycle_year+' · '+(planLabels[r.state]||archiveLabels[r.archive_reason]||'Արխիվացված'),'meta'),el('p',[r.opened_on?'Մեկնարկ՝ '+r.opened_on:'',r.deadline_on?'Վերջնաժամկետ՝ '+r.deadline_on:''].filter(Boolean).join(' · '),'meta'));
   if(r.details_url){try{const u=new URL(r.details_url);if(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password){const a=el('a','Այս հայտափուլի մանրամասների հղումը');a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';card.append(a)}}catch{}}
   if(recordMode==='schedules'&&r.state==='planned'){
    const actions=el('div',undefined,'actions'),edit=el('button','Խմբագրել'),cancel=el('button','Չեղարկել');edit.type=cancel.type='button';
    edit.onclick=()=>work(async()=>{await loadProgram(r.program_id);$('oa-phase').value=r.phase_id;$('oa-year').value=r.cycle_year;editPlan=r;$('oa-status').value='planned';$('oa-opened').value=r.opened_on;$('oa-deadline').value=r.deadline_on;$('oa-details').value=r.details_url;$('oa-notify').checked=!!r.notify;$('oa-confirmed').checked=false;fields();$('oa-editor').scrollIntoView({behavior:'smooth',block:'start'})});
    cancel.onclick=()=>work(async()=>{if(!confirm('Չեղարկե՞լ այս պլանավորված մեկնարկը։'))return;await request('/api/admin/openings/schedule/cancel',{id:r.id,revision:r.revision});if(editPlan?.id===r.id)loadPhase();await loadRecords();msg('Պլանը չեղարկվեց։')});
    actions.append(edit,cancel);card.append(actions);
   }
   if(r.state==='review')card.append(el('p','Ավտոմատ հրապարակումը չի կատարվել․ ստուգեք գործող ծրագիրը և կարգավիճակը։','meta'));
   list.append(card);
  }
  if(!d.entries.length)list.append(el('p','Գրառումներ չկան։'));
  $('oa-records-prev').disabled=recordOffset===0;$('oa-records-next').disabled=!d.next;$('oa-records-count').textContent=d.total?recordOffset+1+'–'+(recordOffset+d.entries.length)+' / '+d.total:'0';
 }
 function openRecords(mode){return work(async()=>{recordMode=mode;recordOffset=0;$('oa-records-search').value='';await loadRecords()})}
 $('oa-plans-btn').onclick=()=>openRecords('schedules');$('oa-archive-btn').onclick=()=>openRecords('archive');
 $('oa-records-query').onsubmit=e=>{e.preventDefault();work(()=>{recordOffset=0;return loadRecords()})};
 $('oa-records-prev').onclick=()=>work(()=>{recordOffset=Math.max(0,recordOffset-40);return loadRecords()});
 $('oa-records-next').onclick=()=>work(()=>{recordOffset+=40;return loadRecords()});
 $('oa-open').onclick=e=>work(()=>{offset=0;return loadCatalog()},e.currentTarget);
 $('oa-init').onclick=e=>work(async()=>{await request('/api/admin/openings/setup',{});await loadCatalog();msg('Մոդուլը թարմացվեց։')},e.currentTarget);
 $('oa-query').onsubmit=e=>{e.preventDefault();work(()=>{offset=0;return loadCatalog()})};
 $('oa-prev').onclick=()=>work(()=>{offset=Math.max(0,offset-40);return loadCatalog()});
 $('oa-next').onclick=()=>work(()=>{offset+=40;return loadCatalog()});
 $('oa-program').onchange=()=>work(()=>loadProgram());$('oa-phase').onchange=loadPhase;$('oa-year').onchange=loadPhase;
 $('oa-status').onchange=()=>{
  const state=$('oa-status').value,r=current();editPlan=null;$('oa-confirmed').checked=false;$('oa-notify').checked=state==='planned';$('oa-new').checked=false;
  if(state==='planned'){clearDates()}
  else if(state==='open'&&r&&(r.status==='closed'||r.deadline_on&&r.deadline_on<today())){$('oa-new').checked=true;clearDates()}
  else if(r){$('oa-opened').value=r.opened_on||'';$('oa-deadline').value=r.deadline_on||'';$('oa-details').value=r.details_url||''}
  fields();
 };
 $('oa-new').onchange=()=>{if($('oa-new').checked)clearDates()};
 $('oa-editor').onsubmit=e=>{e.preventDefault();work(async()=>{
  if(!selected)return;const state=$('oa-status').value,notify=$('oa-notify').checked;
  const body={program_id:selected.id,phase_id:$('oa-phase').value,cycle_year:Number($('oa-year').value),opened_on:$('oa-opened').value,deadline_on:$('oa-deadline').value,details_url:$('oa-details').value.trim(),notify};
  if(state==='planned'){
   if(!confirm('Պլանավորե՞լ հայտափուլի ավտոմատ բացումը '+body.opened_on+'-ին'+(notify?'՝ ծանուցմամբ։':'՝ առանց ծանուցման։')))return;
   await request('/api/admin/openings/schedule',{...body,confirmed:$('oa-confirmed').checked,...(editPlan?{id:editPlan.id,revision:editPlan.revision}:{})});
   await loadProgram(selected.id);recordMode='schedules';recordOffset=0;await loadRecords();msg('Հայտափուլի մեկնարկը պլանավորված է։');return;
  }
  if(!confirm(notify?'Հաստատե՞լ կարգավիճակը և ծանուցել բաժանորդներին։':'Պահպանե՞լ կարգավիճակը՝ առանց ծանուցման։'))return;
  const result=await request('/api/admin/openings/publish',{...body,status:state,new_occurrence:$('oa-new').checked,revision:current()?.revision||0});
  await loadProgram(selected.id);if(recordMode)await loadRecords();msg(result.notified?'Կարգավիճակը պահպանվեց, ծանուցումը հրապարակվեց։':result.duplicate?'Նույն ծանուցումն արդեն հրապարակված էր։':'Կարգավիճակը պահպանվեց՝ առանց ծանուցման։');
 },$('oa-save'))};
})();
