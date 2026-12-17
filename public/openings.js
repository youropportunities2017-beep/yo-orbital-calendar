'use strict';
(function(){
 const app=document.getElementById('app');if(!app)return;
 const labels={pending:'Սպասվում է',open:'Հայտերը բաց են',extended:'Վերջնաժամկետը երկարաձգվել է',closed:'Հայտերի ընդունումն ավարտված է'};
 let state=null,loading=false,updates=new Map(),scheduled=false;
 const style=document.createElement('style');style.textContent=`
 #yo-openings-ui{max-width:1120px;margin:10px auto;padding:0 12px}
 #yo-openings-ui .yo-opening-grid{display:flex;gap:8px;flex-wrap:wrap}
 #yo-openings-ui .yo-opening-grid>button{flex:1 1 170px}
 #yo-openings-ui .yo-opening-list{display:grid;gap:8px;margin-top:10px}
 #yo-openings-ui .yo-opening-entry,.yo-confirmed-status{border:1px solid var(--line,#dce5ef);border-left:4px solid #247a58;border-radius:10px;padding:10px;margin:8px 0;background:var(--card,#fff);color:inherit;overflow-wrap:anywhere}
 #yo-openings-ui .yo-opening-entry.is-unread{border-left-color:#d08b20}
 #yo-openings-ui .yo-opening-entry h4{margin:0 0 5px;font-size:14px}
 #yo-openings-ui .yo-opening-entry p,.yo-confirmed-status p{margin:4px 0;font-size:13px}
 #yo-openings-ui .yo-opening-entry a,.yo-confirmed-status a{display:inline-block;margin:4px 10px 2px 0;text-decoration:underline;font-weight:650;font-size:13px;overflow-wrap:anywhere}
 .yo-confirmed-status{background:var(--soft,#f1f8f5)}
 .yo-confirmed-status[data-open="false"]{border-left-color:#7890aa;background:var(--card,#fff)}
 #yo-openings-ui [hidden]{display:none!important}
 #yo-openings-ui .yo-opening-heading{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap}
 #yo-openings-ui .yo-count{font-size:12px;font-weight:700}
 @media print{#yo-openings-ui{display:none}}
 `;document.head.append(style);
 function el(tag,t,cls){const n=document.createElement(tag);if(t!==undefined)n.textContent=t;if(cls)n.className=cls;return n}
 const root=el('section');root.id='yo-openings-ui';root.hidden=true;
 const panel=el('div',undefined,'panel'),tools=el('div',undefined,'yo-opening-grid'),openBtn=el('button','🟢 Հայտերը բաց են'),newsBtn=el('button','🔔 Ծանուցումներ'),archiveBtn=el('button','📁 Հայտափուլերի արխիվ'),oneoffBtn=el('button','Մեկանգամյա ծրագրեր'),refreshBtn=el('button','Թարմացնել');
 [openBtn,newsBtn,oneoffBtn,archiveBtn,refreshBtn].forEach(b=>{b.type='button';tools.append(b)});
 const statusMsg=el('small','');statusMsg.setAttribute('role','status');
 const openPanel=el('div'),newsPanel=el('div'),archivePanel=el('div'),oneoffPanel=el('div');
 const panels={open:openPanel,news:newsPanel,archive:archivePanel,oneoff:oneoffPanel},buttons={open:openBtn,news:newsBtn,archive:archiveBtn,oneoff:oneoffBtn};
 Object.values(panels).forEach(p=>p.hidden=true);
 panel.append(tools,statusMsg,openPanel,newsPanel,oneoffPanel,archivePanel);root.append(panel);app.before(root);
 function select(kind){
  const active=!panels[kind].hidden;
  for(const [k,p] of Object.entries(panels)){p.hidden=k!==kind||active;buttons[k].setAttribute('aria-expanded',String(!p.hidden))}
  if(!active&&kind==='archive')loadArchive(archivePanel,'annual');
  if(!active&&kind==='oneoff')renderOneoff();
 }
 for(const [kind,b] of Object.entries(buttons)){b.onclick=()=>select(kind);b.setAttribute('aria-expanded','false')}
 refreshBtn.onclick=()=>refresh();
 function internalLink(id){const a=el('a','Բացել ծրագրի քարտը ↗');a.href='/?program='+encodeURIComponent(id)+'#'+encodeURIComponent(JSON.stringify({program:id}));return a}
 function externalLink(url,label){
  if(!url)return null;
  try{const u=new URL(url);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return null;const a=el('a',label);a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';return a}catch{return null}
 }
 function formatDate(d){return d||''}
 function statusText(s){return s.deadline_passed?'Պաշտոնական վերջնաժամկետն անցել է':labels[s.status]||'Հաստատված կարգավիճակ'}
 function formatPhase(s){return s.phase_label+' · '+s.cycle_year}
 function dates(s){return [s.opened_on?'Մեկնարկ՝ '+formatDate(s.opened_on):'',s.deadline_on?'Վերջնաժամկետ՝ '+formatDate(s.deadline_on):''].filter(Boolean).join(' · ')}
 function addLinks(node,s,includeProgram){
  for(const a of [includeProgram?internalLink(s.program_id):null,externalLink(s.details_url,'Այս հայտափուլի մանրամասների հղումը ↗')])if(a)node.append(a);
 }
 const archiveReasons={closed:'Փակված',deadline_passed:'Վերջնաժամկետն անցել է',superseded:'Հաջորդ հայտափուլ',reset_pending:'Հայտափուլը փակվել է'};
 function loadArchive(parent,kind){
  const title=el('h3',kind==='oneoff'?'Մեկանգամյա ծրագրերի արխիվ':'Հայտափուլերի արխիվ'),search=el('input'),list=el('div',undefined,'yo-opening-list'),bar=el('div',undefined,'yo-opening-grid'),prev=el('button','Նախորդ'),next=el('button','Հաջորդ'),info=el('small');
  search.type='search';search.placeholder='Որոնել ծրագիր կամ տարի';search.setAttribute('aria-label','Որոնել արխիվում');const go=el('button','Որոնել');go.type=prev.type=next.type='button';bar.append(search,go);parent.replaceChildren(title,bar,list,prev,info,next);
  let offset=0,serial=0;
  async function page(){
   const id=++serial;list.replaceChildren(el('p','Բեռնվում է…'));prev.disabled=next.disabled=true;
   try{
    const r=await fetch('/api/openings/archive?kind='+kind+'&q='+encodeURIComponent(search.value.trim())+'&offset='+offset,{credentials:'same-origin',cache:'no-store'});
    if(!r.ok)throw Error('Արխիվը չհաջողվեց բացել։');const d=await r.json();if(id!==serial)return;list.replaceChildren();
    for(const x of d.entries){const n=el('div',undefined,'yo-opening-entry');n.dataset.open='false';n.append(el('h4',x.name),el('strong','Արխիվացված · '+(archiveReasons[x.archive_reason]||'Ավարտված')),el('p',formatPhase(x)));if(dates(x))n.append(el('p',dates(x)));addLinks(n,x,true);list.append(n)}
    if(!d.entries.length)list.append(el('p','Արխիվում գրառումներ չկան։'));
    prev.disabled=offset===0;next.disabled=!d.next;info.textContent=d.total?' '+(offset+1)+'–'+(offset+d.entries.length)+' / '+d.total+' ':' 0 ';
   }catch(e){if(id===serial)list.replaceChildren(el('p',e.message))}
  }
  go.onclick=()=>{offset=0;page()};search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();offset=0;page()}};prev.onclick=()=>{offset=Math.max(0,offset-40);page()};next.onclick=()=>{offset+=40;page()};page();
 }
 function renderOneoff(){
  const list=el('div',undefined,'yo-opening-list'),archive=el('div'),toggle=el('button','Մեկանգամյա ծրագրերի արխիվ');
  toggle.type='button';archive.hidden=true;toggle.onclick=()=>{archive.hidden=!archive.hidden;if(!archive.hidden)loadArchive(archive,'oneoff')};
  const active=effectiveStatuses(state?.statuses||[]).filter(x=>x.oneoff&&x.is_open);
  oneoffPanel.replaceChildren(el('h3','Մեկանգամյա ծրագրեր · բաց հայտեր'),list,toggle,archive);
  for(const x of [...active].sort((a,b)=>(a.deadline_on||'9999').localeCompare(b.deadline_on||'9999')))list.append(statusCard(x,true));
  oneoffPanel.dataset.signature=JSON.stringify(active);
  if(!active.length)list.append(el('p','Բաց մեկանգամյա ծրագրեր դեռ չկան։'));
 }
 function effectiveStatuses(list){
  // Keep one relevant year's latest manual status per phase. Future pending years do not eclipse this year's result.
  const currentYear=Number(new Intl.DateTimeFormat('en',{timeZone:'Asia/Yerevan',year:'numeric'}).format(new Date()));
  const found=new Map();
  for(const x of list){
   if(x.cycle_year>currentYear&&!x.is_open)continue;
   const key=JSON.stringify([x.program_id,x.phase_id]),old=found.get(key);
   if(!old||x.cycle_year>old.cycle_year||x.cycle_year===old.cycle_year&&x.updated_at>old.updated_at)found.set(key,x);
  }
  return [...found.values()];
 }
 function statusCard(s,standalone){
  const n=el('div',undefined,standalone?'yo-opening-entry':'yo-confirmed-status');
  n.dataset.open=String(s.is_open);
  if(standalone)n.append(el('h4',s.name));
  n.append(el('strong',statusText(s)),el('p',formatPhase(s)));
  if(dates(s))n.append(el('p',dates(s)));
  addLinks(n,s,standalone);
  return n;
 }
 function decorate(){
  if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{
   scheduled=false;
   for(const item of app.querySelectorAll('article.item[id^="program-"]')){
    const id=item.id.slice(8),list=updates.get(id)||[],signature=JSON.stringify(list);
    if(item.dataset.yoOpeningSignature===signature)continue;item.dataset.yoOpeningSignature=signature;
    item.querySelectorAll(':scope > .yo-confirmed-status').forEach(n=>n.remove());
    if(list.length){const frag=document.createDocumentFragment();list.forEach(s=>frag.append(statusCard(s,false)));const title=item.querySelector('h3');if(title)title.after(frag);else item.prepend(frag)}
   }
  });
 }
 new MutationObserver(decorate).observe(app,{subtree:true,childList:true});
 function render(){
  if(!state?.enabled){root.hidden=true;updates=new Map();decorate();return}
  root.hidden=false;updates=new Map();
  const effective=effectiveStatuses(state.statuses||[]);
  for(const s of effective){if(!updates.has(s.program_id))updates.set(s.program_id,[]);updates.get(s.program_id).push(s)}
  const open=effective.filter(s=>s.is_open&&!s.oneoff),programCount=new Set(open.map(s=>s.program_id)).size;
  openBtn.textContent='🟢 Հայտերը բաց են · '+programCount;newsBtn.textContent='🔔 Ծանուցումներ'+(state.unread?' · '+state.unread:'');
  newsBtn.hidden=!state.can_notify;if(newsBtn.hidden)newsPanel.hidden=true;
  openPanel.replaceChildren(el('h3','Հաստատված բաց հայտեր'),el('p','Ցանկը ներառում է հաստատված և նախապես պլանավորված բաց հայտերը։','muted'));
  const list=el('div',undefined,'yo-opening-list');
  open.sort((a,b)=>(a.deadline_on||'9999').localeCompare(b.deadline_on||'9999')||a.name.localeCompare(b.name,'hy')).forEach(s=>list.append(statusCard(s,true)));
  if(!open.length)list.append(el('p','Հաստատված բաց հայտեր դեռ չկան։'));
  openPanel.append(list);newsPanel.replaceChildren();
  if(state.can_notify){
   const head=el('div',undefined,'yo-opening-heading');head.append(el('h3','Ծանուցումների կենտրոն'));
   if(state.can_mark_read){const b=el('button','Նշել բոլորը կարդացված');b.type='button';b.disabled=!state.unread;b.onclick=async()=>{b.disabled=true;try{const r=await fetch('/api/openings/read',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({through:state.latest_id}),credentials:'same-origin'});if(!r.ok)throw Error('Չհաջողվեց նշել։');await refresh()}catch(e){statusMsg.textContent=e.message;b.disabled=false}};head.append(b)}
   newsPanel.append(head,el('p',state.can_mark_read?'Վերջին 90 օրվա մինչև 50 վերջին ծանուցումները։':'Ադմինի նախադիտում։','muted'));
   const items=el('div',undefined,'yo-opening-list');
   for(const n of state.notifications||[]){
    const card=el('div',undefined,'yo-opening-entry'+(n.unread?' is-unread':''));
    card.append(el('h4',(n.unread?'● ':'')+n.name),el('strong',labels[n.status]||n.status),el('p',formatPhase(n)));
    if(dates(n))card.append(el('p',dates(n)));
    card.append(el('p',new Date(n.created_at).toLocaleString('hy-AM',{timeZone:'Asia/Yerevan'}),'muted'),internalLink(n.program_id));items.append(card);
   }
   if(!state.notifications?.length)items.append(el('p','Ծանուցումներ դեռ չկան։'));
   newsPanel.append(items);
  }
  oneoffBtn.textContent='Մեկանգամյա ծրագրեր · '+new Set(effective.filter(x=>x.oneoff&&x.is_open).map(x=>x.program_id)).size; if(!oneoffPanel.hidden&&oneoffPanel.dataset.signature!==JSON.stringify(effective.filter(x=>x.oneoff&&x.is_open)))renderOneoff();
  statusMsg.textContent='Թարմացվում է օրացույցը բացելիս և յուրաքանչյուր 5 րոպեն մեկ։';decorate();
 }
 async function refresh(){
  if(loading)return;loading=true;refreshBtn.disabled=true;
  try{const r=await fetch('/api/openings',{credentials:'same-origin',cache:'no-store'});if(r.status===403){state=null;render();return}if(!r.ok)throw Error('Ծանուցումները չհաջողվեց թարմացնել։');state=await r.json();render()}catch(e){if(state?.enabled){statusMsg.textContent=e.message}else root.hidden=true}finally{loading=false;refreshBtn.disabled=false}
 }
 refresh();setInterval(()=>{if(!document.hidden)refresh()},300000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
})();
