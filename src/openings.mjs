// Confirmed manual and explicitly scheduled application rounds. Estimated dates never trigger notifications.
const YEAR = () => Number(new Intl.DateTimeFormat('en', {timeZone:'Asia/Yerevan',year:'numeric'}).format(new Date()));
const today = () => {const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Yerevan',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day};
const STATUS = new Set(['pending','open','extended','closed']);
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const MONTHS = ['Հունվար','Փետրվար','Մարտ','Ապրիլ','Մայիս','Հունիս','Հուլիս','Օգոստոս','Սեպտեմբեր','Հոկտեմբեր','Նոյեմբեր','Դեկտեմբեր'];
const DAY = 86400000;
const SCHEMA = [
`CREATE TABLE IF NOT EXISTS application_status (
 program_id TEXT NOT NULL, phase_id TEXT NOT NULL, cycle_year INTEGER NOT NULL,
 phase_label TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','open','extended','closed')),
 opened_on TEXT NOT NULL DEFAULT '', deadline_on TEXT NOT NULL DEFAULT '',
 details_url TEXT NOT NULL DEFAULT '', apply_url TEXT NOT NULL DEFAULT '',
 updated_at INTEGER NOT NULL, revision INTEGER NOT NULL, write_token TEXT NOT NULL,
 PRIMARY KEY(program_id,phase_id,cycle_year)
)`,
`CREATE TABLE IF NOT EXISTS application_notifications (
 id INTEGER PRIMARY KEY AUTOINCREMENT, dedup_key TEXT NOT NULL UNIQUE,
 program_id TEXT NOT NULL, phase_id TEXT NOT NULL, cycle_year INTEGER NOT NULL,
 phase_label TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('open','extended','closed')),
 opened_on TEXT NOT NULL, deadline_on TEXT NOT NULL, created_at INTEGER NOT NULL
)`,
`CREATE INDEX IF NOT EXISTS application_notifications_recent ON application_notifications(created_at,id)`,
`CREATE TABLE IF NOT EXISTS application_notification_reads (
 sub_id TEXT PRIMARY KEY REFERENCES subscriptions(id), last_read_id INTEGER NOT NULL DEFAULT 0
)`];
const ARCHIVE_SCHEMA=[
`CREATE TABLE IF NOT EXISTS application_call_history (
 call_id INTEGER PRIMARY KEY AUTOINCREMENT, call_key TEXT NOT NULL UNIQUE,
 program_id TEXT NOT NULL, program_name TEXT NOT NULL, phase_id TEXT NOT NULL, cycle_year INTEGER NOT NULL,
 phase_label TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('open','extended','closed')),
 opened_on TEXT NOT NULL DEFAULT '', deadline_on TEXT NOT NULL DEFAULT '', details_url TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER, archive_reason TEXT
)`,
`CREATE UNIQUE INDEX IF NOT EXISTS application_calls_current ON application_call_history(program_id,phase_id,cycle_year) WHERE archived_at IS NULL`,
`CREATE INDEX IF NOT EXISTS application_calls_archive_lookup ON application_call_history(program_id,phase_id,cycle_year,call_id)`,
`INSERT OR IGNORE INTO application_call_history(call_key,program_id,program_name,phase_id,cycle_year,phase_label,status,opened_on,deadline_on,details_url,created_at,updated_at,archived_at,archive_reason)
 SELECT 'legacy-'||s.write_token,s.program_id,'',s.phase_id,s.cycle_year,s.phase_label,s.status,s.opened_on,s.deadline_on,coalesce(nullif(s.details_url,''),s.apply_url,''),s.updated_at,s.updated_at,CASE WHEN s.status='closed' THEN s.updated_at END,CASE WHEN s.status='closed' THEN 'closed' END
 FROM application_status s WHERE s.status<>'pending' AND NOT EXISTS(SELECT 1 FROM application_call_history h WHERE h.program_id=s.program_id AND h.phase_id=s.phase_id AND h.cycle_year=s.cycle_year)`
];
const SCHEDULE_SCHEMA=[
`CREATE TABLE IF NOT EXISTS application_schedules (
 id TEXT PRIMARY KEY, program_id TEXT NOT NULL, program_name TEXT NOT NULL,
 phase_id TEXT NOT NULL, phase_label TEXT NOT NULL, cycle_year INTEGER NOT NULL,
 opened_on TEXT NOT NULL, deadline_on TEXT NOT NULL DEFAULT '', details_url TEXT NOT NULL DEFAULT '',
 notify INTEGER NOT NULL CHECK(notify IN (0,1)),
 state TEXT NOT NULL CHECK(state IN ('planned','published','cancelled','missed','review')) DEFAULT 'planned',
 revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 note TEXT NOT NULL DEFAULT ''
)`,
`CREATE INDEX IF NOT EXISTS application_schedules_due ON application_schedules(state,opened_on)`,
`CREATE INDEX IF NOT EXISTS application_schedules_program ON application_schedules(program_id,phase_id,cycle_year,state)`
];
const statement=(env,sql,...values)=>env.DB.prepare(sql).bind(...values);
const row=(env,sql,...args)=>statement(env,sql,...args).first();
const rows=async(env,sql,...args)=>(await statement(env,sql,...args).all()).results;
const run=(env,sql,...args)=>statement(env,sql,...args).run();
const idOK=s=>typeof s==='string'&&ID.test(s);
const text=(value,max=300)=>typeof value==='string'?value.trim().slice(0,max):'';
const title=p=>text(p.name)||text(p.original)||'Անվանում չնշված';
function safeURL(value){
 if(value===''||value==null)return '';
 if(typeof value!=='string'||value.length>2000)throw Error('Հղման չափը կամ ձևաչափը սխալ է։');
 let url;try{url=new URL(value.trim())}catch{throw Error('Հղումը պետք է լինի ամբողջական HTTP(S) հասցե։')}
 if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw Error('Հղման ձևաչափը թույլատրելի չէ։');
 return url.href;
}
function dateValue(value){
 if(value===''||value==null)return '';
 if(typeof value!=='string'||!/^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(value))throw Error('Ամսաթվի ձևաչափը սխալ է։');
 const d=new Date(value+'T00:00:00Z');
 if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==value)throw Error('Անվավեր ամսաթիվ։');
 return value;
}
async function ready(env){
 const r=await row(env,"SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('application_status','application_notifications','application_notification_reads','application_call_history','application_schedules')");
 return r?.n===5;
}
export async function setupOpenings(env){
 await env.DB.batch([...SCHEMA,...ARCHIVE_SCHEMA,...SCHEDULE_SCHEMA].map(s=>statement(env,s)));
}
async function getCatalog(env){
 const indexRow=await row(env,"SELECT body FROM calendar_files WHERE path='/data/index.json'");
 if(!indexRow)return {programs:new Map(),index:null};
 const index=JSON.parse(indexRow.body);
 const paths=(index.indexParts||[]).map(k=>index.parts?.[k]?.url).filter(p=>typeof p==='string').map(p=>'/'+p);
 const programs=new Map();
 // Read search records only, not full program/organizer files.
 for(let i=0;i<paths.length;i+=50){
  const part=paths.slice(i,i+50);
  const entries=await rows(env,'SELECT body FROM calendar_files WHERE path IN ('+part.map(()=>'?').join(',')+')',...part);
  for(const item of entries)for(const p of JSON.parse(item.body).records||[]){
   if(idOK(p.id)&&p.state==='published'&&!programs.has(p.id))programs.set(p.id,p);
  }
 }
 return {programs,index};
}
async function fullProgram(env,id,catalog){
 if(!idOK(id))return null;
 const c=catalog||await getCatalog(env),entry=c.programs.get(id);
 if(!entry)return null;
 const path=c.index.parts?.[entry.part]?.url;
 if(typeof path!=='string')return null;
 const part=await row(env,'SELECT body FROM calendar_files WHERE path=?','/'+path);
 return part?(JSON.parse(part.body).records||[]).find(p=>p.id===id&&p.state==='published')||null:null;
}
function phases(p){
 const raw=Array.isArray(p.rounds)?p.rounds:[];
 if(p.period==='monthly'||(p.period==='quarterly'&&!raw.some(r=>r.start?.length))){
  return (p.period==='monthly'?MONTHS.map((_,i)=>i+1):[1,4,7,10]).map(m=>({id:'month-'+String(m).padStart(2,'0'),label:MONTHS[m-1]}));
 }
 if(['continuous','irregular','unknown'].includes(p.period))return [{id:'general',label:'Ընդհանուր / հերթական ընդունում'}];
 const configured=['','once','oneoff'].includes(p.period||'')?raw.slice(0,1):raw;
 const result=configured.filter(r=>idOK(r.id)).map((r,i)=>({
  id:r.id,label:'Փուլ '+(i+1)+([...(r.start||[]).map(m=>MONTHS[m-1]).filter(Boolean),text(r.startNote,120)].filter(Boolean).length?' · '+[...(r.start||[]).map(m=>MONTHS[m-1]).filter(Boolean),text(r.startNote,120)].filter(Boolean).join(' / '):'')
 }));
 return result.length?result:[{id:'general',label:'Ընդհանուր փուլ'}];
}
function publicStatus(s,name){
 const isOpen=['open','extended'].includes(s.status)&&(!s.deadline_on||s.deadline_on>=today())&&(!s.opened_on||s.opened_on<=today());
 return {program_id:s.program_id,name,phase_id:s.phase_id,phase_label:s.phase_label,cycle_year:s.cycle_year,status:s.status,opened_on:s.opened_on,deadline_on:s.deadline_on,details_url:s.status==='pending'?'':(s.details_url||s.apply_url||''),updated_at:s.updated_at,is_open:isOpen,deadline_passed:['open','extended'].includes(s.status)&&!!s.deadline_on&&s.deadline_on<today()};
}
async function catalogPage(env,url){
 const c=await getCatalog(env),query=text(url.searchParams.get('q'),120).toLocaleLowerCase(),offset=Math.max(0,Math.min(100000,Math.trunc(Number(url.searchParams.get('offset'))||0)));
 const found=[...c.programs.values()].filter(p=>!query||[title(p),p.original,p.id,p.search].map(v=>text(v,2000).toLocaleLowerCase()).join(' ').includes(query)).sort((a,b)=>title(a).localeCompare(title(b),'hy'));
 return {programs:found.slice(offset,offset+40).map(p=>({id:p.id,name:title(p),oneoff:p.period==='oneoff'})),total:found.length,offset,next:offset+40<found.length};
}
async function programDetails(env,id){
 const p=await fullProgram(env,id);
 if(!p)return null;
 const entries=await rows(env,'SELECT program_id,phase_id,cycle_year,phase_label,status,opened_on,deadline_on,details_url,apply_url,updated_at,revision FROM application_status WHERE program_id=? ORDER BY cycle_year DESC,phase_id',id);
 const schedules=await rows(env,"SELECT * FROM application_schedules WHERE program_id=? AND state='planned' ORDER BY opened_on",id);
 return {id,name:title(p),oneoff:p.period==='oneoff',phases:phases(p),schedules,entries:entries.map(({apply_url,...x})=>({...x,details_url:x.details_url||apply_url||''})),year:YEAR()};
}
async function publish(env,body,helpers,plan=null){
 const {err,json,sha,random}=helpers;
 if(!idOK(body.program_id)||!idOK(body.phase_id)||!Number.isInteger(body.cycle_year)||body.cycle_year<YEAR()-5||body.cycle_year>YEAR()+5||!STATUS.has(body.status)||!Number.isInteger(body.revision)||body.revision<0||typeof body.notify!=='boolean'||(body.new_occurrence!==undefined&&typeof body.new_occurrence!=='boolean'))return err('Սխալ ծրագրի, փուլի կամ կարգավիճակի տվյալներ։');
 const p=plan?.program||await fullProgram(env,body.program_id);
 if(!p)return err('Ծրագիրը գործող հրապարակված բազայում չկա։',404);
 const phase=phases(p).find(x=>x.id===body.phase_id);
 if(!phase)return err('Ընտրված փուլը չի գտնվել։ Թարմացրեք էջը։',404);
 const key=[p.id,phase.id,body.cycle_year],state=body.status;
 let opened,deadline,details;
 try{opened=dateValue(body.opened_on);deadline=dateValue(body.deadline_on);details=safeURL(body.details_url);const legacy=safeURL(body.apply_url);if(!details)details=legacy}catch(e){return err(e.message)}
 if(opened&&deadline&&deadline<opened)return err('Վերջնաժամկետը չի կարող մեկնարկից առաջ լինել։');
 if(['open','extended'].includes(state)&&opened&&opened>today())return err('Բաց կարգավիճակը թույլատրելի է միայն իրական մեկնարկից հետո։');
 if(['open','extended'].includes(state)&&deadline&&deadline<today())return err('Նշված վերջնաժամկետն արդեն անցել է։ Ընտրեք ավարտված կարգավիճակը։');
 if(state==='extended'&&!deadline)return err('Երկարաձգված վերջնաժամկետը պարտադիր է։');
 if(body.notify&&state==='pending')return err('Սպասվող փուլը չի կարող հայտերի մեկնարկի ծանուցում ստեղծել։');
 if(p.period==='oneoff'&&['open','extended'].includes(state)){
  const other=await row(env,'SELECT * FROM application_call_history WHERE program_id=? AND (phase_id<>? OR cycle_year<>?) LIMIT 1',...key);
  if(other)return err('Մեկանգամյա ծրագրի նոր իրադարձության համար ստեղծեք առանձին ծրագիր։',409);
 }
 const previous=await row(env,'SELECT revision,status,deadline_on FROM application_status WHERE program_id=? AND phase_id=? AND cycle_year=?',...key);
 if((previous?.revision||0)!==body.revision)return err('Տվյալները փոփոխվել են։ Վերաբեռնեք ծրագիրը և փորձեք կրկին։',409);
 if(body.new_occurrence&&!['open','extended'].includes(state))return err('Նոր հայտափուլը պետք է բաց կամ երկարաձգված լինի։');
 if(state==='extended'&&!body.new_occurrence&&previous?.status!=='closed'&&previous?.deadline_on&&deadline<previous.deadline_on)return err('Նոր վերջնաժամկետը նախորդից շուտ է։');
 const ts=Date.now(),token=random(12),revision=body.revision+1;
 const operations=[statement(env,`INSERT INTO application_status(program_id,phase_id,cycle_year,phase_label,status,opened_on,deadline_on,details_url,apply_url,updated_at,revision,write_token)
 SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE 1=1${plan?' AND EXISTS(SELECT 1 FROM application_schedules WHERE id=? AND revision=? AND state=\'planned\')':''}
 ON CONFLICT(program_id,phase_id,cycle_year) DO UPDATE SET phase_label=excluded.phase_label,status=excluded.status,opened_on=excluded.opened_on,deadline_on=excluded.deadline_on,details_url=excluded.details_url,apply_url=excluded.apply_url,updated_at=excluded.updated_at,revision=excluded.revision,write_token=excluded.write_token
 WHERE application_status.revision=?`,...key,phase.label,state,opened,deadline,state==='pending'?'':details,'',ts,revision,token,...(plan?[plan.id,plan.revision]:[]),body.revision)];
 const prior=await row(env,'SELECT * FROM application_call_history WHERE program_id=? AND phase_id=? AND cycle_year=? ORDER BY call_id DESC LIMIT 1',...key);
 const activeCall=prior&&(prior.archived_at==null||state==='extended'&&prior.archive_reason==='deadline_passed'&&!body.new_occurrence)?prior:null;
 const expired=!!(activeCall?.deadline_on&&activeCall.deadline_on<today());
 const openState=['open','extended'].includes(state);
 const startsNew=openState&&(!activeCall||!!body.new_occurrence||(expired&&state==='open'));
 if(p.period==='oneoff'&&startsNew&&prior)return err('Մեկանգամյա ծրագրի ավարտված հայտափուլը չի կրկնվում։ Վերջնաժամկետի ուղղման համար ընտրեք երկարաձգում։',409);
 const guard='EXISTS(SELECT 1 FROM application_status WHERE program_id=? AND phase_id=? AND cycle_year=? AND write_token=?)';
 const args=[...key,token];
 if(activeCall&&(startsNew||state==='pending')){
  const reason=expired?'deadline_passed':startsNew?'superseded':'reset_pending';
  operations.push(statement(env,`UPDATE application_call_history SET archived_at=?,archive_reason=? WHERE call_id=? AND archived_at IS NULL AND `+guard,ts,reason,activeCall.call_id,...args));
 }
 let callKey='';
 if(state!=='pending'){
  const editCall=!startsNew&&(activeCall||state==='closed'&&prior&&(previous?.status==='closed'||prior.archive_reason==='deadline_passed'));
  if(editCall){
   callKey=editCall.call_key;
   operations.push(statement(env,`UPDATE application_call_history SET program_name=?,phase_label=?,status=?,opened_on=?,deadline_on=?,details_url=?,updated_at=?,archived_at=?,archive_reason=? WHERE call_id=? AND `+guard,title(p),phase.label,state,opened,deadline,details,ts,state==='closed'?(editCall.archived_at??ts):null,state==='closed'?'closed':null,editCall.call_id,...args));
  }else{
   callKey=random(12);
   operations.push(statement(env,`INSERT INTO application_call_history(call_key,program_id,program_name,phase_id,cycle_year,phase_label,status,opened_on,deadline_on,details_url,created_at,updated_at,archived_at,archive_reason)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE `+guard,callKey,p.id,title(p),phase.id,body.cycle_year,phase.label,state,opened,deadline,details,ts,ts,state==='closed'?ts:null,state==='closed'?'closed':null,...args));
  }
 }
 let notificationIndex=-1;
 if(body.notify){
  const dedup=await sha(JSON.stringify([callKey,...key,state,opened,deadline,details]));
  notificationIndex=operations.length;
  operations.push(statement(env,`INSERT OR IGNORE INTO application_notifications(dedup_key,program_id,phase_id,cycle_year,phase_label,status,opened_on,deadline_on,created_at)
   SELECT ?,program_id,phase_id,cycle_year,phase_label,status,opened_on,deadline_on,? FROM application_status WHERE program_id=? AND phase_id=? AND cycle_year=? AND write_token=?`,dedup,ts,...key,token));
 }
 if(plan)operations.push(statement(env,`UPDATE application_schedules SET state='published',updated_at=?,revision=revision+1,note='' WHERE id=? AND revision=? AND state='planned' AND `+guard,ts,plan.id,plan.revision,...args));
 const results=await env.DB.batch(operations);
 if(!results[0]?.meta?.changes)return err('Տվյալները փոփոխվել են։ Վերաբեռնեք ծրագիրը։',409);
 const notified=notificationIndex>=0&&!!results[notificationIndex]?.meta?.changes;
 return json({ok:true,revision,notified,duplicate:body.notify&&!notified,new_occurrence:startsNew});
}
async function schedulesPage(env,url){
 const q=text(url.searchParams.get('q'),120).toLocaleLowerCase(), offset=Math.max(0,Math.min(100000,Math.trunc(Number(url.searchParams.get('offset'))||0)));
 const entries=await rows(env,`SELECT * FROM application_schedules ORDER BY CASE WHEN state='planned' THEN 0 ELSE 1 END, CASE WHEN state='planned' THEN opened_on END ASC, updated_at DESC`);
 const matched=entries.filter(x=>!q||[x.program_name,x.phase_label,String(x.cycle_year),x.state].join(' ').toLocaleLowerCase().includes(q));
 return {entries:matched.slice(offset,offset+40),total:matched.length,offset,next:offset+40<matched.length};
}
async function saveSchedule(env,b,h){
 const {err,json,random}=h;
 if(!idOK(b.program_id)||!idOK(b.phase_id)||!Number.isInteger(b.cycle_year)||b.cycle_year<YEAR()-1||b.cycle_year>YEAR()+5||typeof b.notify!=='boolean'||b.confirmed!==true)return err('Պահանջվում են ծրագրի տվյալները և պաշտոնական մեկնարկի հաստատումը։');
 let opened,deadline,details;
 try{opened=dateValue(b.opened_on);deadline=dateValue(b.deadline_on);details=safeURL(b.details_url)}catch(e){return err(e.message)}
 if(!opened||opened<today()||Number(opened.slice(0,4))>YEAR()+5||deadline&&deadline<opened)return err('Ընտրեք այսօրվա կամ ապագա հաստատված մեկնարկը և վավեր վերջնաժամկետը։');
 const p=await fullProgram(env,b.program_id),phase=p?phases(p).find(x=>x.id===b.phase_id):null;
 if(!phase)return err('Ծրագիրը կամ փուլը չի գտնվել։',404);
 const existing=b.id?await row(env,'SELECT * FROM application_schedules WHERE id=?',String(b.id)):null;
 if(b.id&&(!existing||existing.state!=='planned'||existing.revision!==b.revision))return err('Պլանը փոխվել է կամ այլևս խմբագրելի չէ։ Թարմացրեք ցանկը։',409);
 const id=existing?.id||random(12),ts=Date.now(),key=[p.id,phase.id,b.cycle_year];
 const overlap=p.period==='oneoff'?`NOT EXISTS(SELECT 1 FROM application_schedules WHERE id<>? AND state='planned' AND program_id=?) AND NOT EXISTS(SELECT 1 FROM application_call_history WHERE program_id=?)`:`NOT EXISTS(SELECT 1 FROM application_schedules WHERE id<>? AND state='planned' AND program_id=? AND phase_id=? AND cycle_year=? AND opened_on<=? AND (deadline_on='' OR deadline_on>=?))`;
 const nonoverlap=p.period==='oneoff'?[id,p.id,p.id]:[id,...key,deadline||'9999-12-31',opened];
 let result;
 if(existing)result=await run(env,`UPDATE application_schedules SET program_id=?,program_name=?,phase_id=?,phase_label=?,cycle_year=?,opened_on=?,deadline_on=?,details_url=?,notify=?,revision=revision+1,updated_at=? WHERE id=? AND revision=? AND state='planned' AND `+overlap,p.id,title(p),phase.id,phase.label,b.cycle_year,opened,deadline,details,b.notify?1:0,ts,id,b.revision,...nonoverlap);
 else result=await run(env,`INSERT INTO application_schedules(id,program_id,program_name,phase_id,phase_label,cycle_year,opened_on,deadline_on,details_url,notify,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE `+overlap,id,p.id,title(p),phase.id,phase.label,b.cycle_year,opened,deadline,details,b.notify?1:0,ts,ts,...nonoverlap);
 if(!result.meta?.changes)return err('Այս փուլի համար կա հատվող պլան, կամ գրառումը փոփոխվել է։',409);
 return json({ok:true,id});
}
async function cancelSchedule(env,b,h){
 if(!idOK(b.id)||!Number.isInteger(b.revision))return h.err('Անվավեր պլան։');
 const r=await run(env,`UPDATE application_schedules SET state='cancelled',revision=revision+1,updated_at=? WHERE id=? AND revision=? AND state='planned'`,Date.now(),b.id,b.revision);
 return r.meta?.changes?h.json({ok:true}):h.err('Պլանը արդեն փոփոխվել է կամ ավարտվել։',409);
}
async function lastSchedulerRun(env){
 const r=await row(env,"SELECT value FROM settings WHERE key='opening_scheduler_last_run'");
 if(!r)return null;
 try{return JSON.parse(r.value)}catch{return null}
}
export async function runScheduledOpenings(env,h){
 if(!await ready(env))return;
 const date=today(),report={finished_at:0,day:date,status:'ok',checked:0,published:0,reviewed:0,missed:0,failed:0,deferred:0};
 try{
  // If the scheduler was unavailable throughout a completed round, never send a stale opening.
  const missed=await run(env,`UPDATE application_schedules SET state='missed',revision=revision+1,updated_at=?,note='deadline_passed' WHERE state='planned' AND deadline_on<>'' AND deadline_on<?`,Date.now(),date);
  report.missed=missed.meta?.changes||0;
  await run(env,`UPDATE application_call_history SET archived_at=?,archive_reason='deadline_passed' WHERE archived_at IS NULL AND deadline_on<>'' AND deadline_on<?`,Date.now(),date);
  // A batch call counts as one D1 query. Keep enough headroom for one-time program checks and a large catalog on Workers Free.
  const due=await rows(env,`SELECT * FROM application_schedules WHERE state='planned' AND opened_on<=? ORDER BY opened_on,created_at LIMIT 5`,date);
  const catalog=due.length?await getCatalog(env):null;
  for(const plan of due){
   report.checked++;
   try{
    const manual=await row(env,'SELECT * FROM application_status WHERE program_id=? AND phase_id=? AND cycle_year=?',plan.program_id,plan.phase_id,plan.cycle_year);
    const sameOrActive=manual&&manual.status!=='pending'&&((manual.status!=='closed'&&(!manual.deadline_on||manual.deadline_on>=date))||manual.opened_on&&manual.opened_on>=plan.opened_on||manual.updated_at>plan.created_at&&manual.deadline_on===plan.deadline_on);
    const program=await fullProgram(env,plan.program_id,catalog);
    const earlier=program?.period==='oneoff'&&await row(env,'SELECT 1 FROM application_call_history WHERE program_id=? LIMIT 1',plan.program_id);
    if(sameOrActive||earlier||!program){
     const result=await run(env,`UPDATE application_schedules SET state='review',note=?,revision=revision+1,updated_at=? WHERE id=? AND revision=? AND state='planned'`,program?'existing_status':'program_or_date',Date.now(),plan.id,plan.revision);
     report.reviewed+=result.meta?.changes||0;continue;
    }
    const result=await publish(env,{program_id:plan.program_id,phase_id:plan.phase_id,cycle_year:plan.cycle_year,status:'open',opened_on:plan.opened_on,deadline_on:plan.deadline_on,details_url:plan.details_url,notify:!!plan.notify,new_occurrence:true,revision:manual?.revision||0},h,{...plan,program});
    if(result.ok)report.published++;
    else if([400,404].includes(result.status)){
     const review=await run(env,`UPDATE application_schedules SET state='review',note='program_or_date',revision=revision+1,updated_at=? WHERE id=? AND revision=? AND state='planned'`,Date.now(),plan.id,plan.revision);
     report.reviewed+=review.meta?.changes||0;
    }else if(result.status===409)report.deferred++;
    else report.failed++;
   }catch(e){report.failed++;console.error('YO schedule failed',e?.name||'Error');}
  }
  if(report.failed)report.status='partial';
 }catch(e){report.failed++;report.status='error';throw e}
 finally{
  report.finished_at=Date.now();
  await run(env,"INSERT INTO settings(key,value) VALUES ('opening_scheduler_last_run',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",JSON.stringify(report));
 }
}
async function archivePage(env,url,admin){
 const q=text(url.searchParams.get('q'),120).toLocaleLowerCase(),offset=Math.max(0,Math.min(100000,Math.trunc(Number(url.searchParams.get('offset'))||0)));
 const date=today(),c=await getCatalog(env),kind=url.searchParams.get('kind');
 const found=await rows(env,`SELECT call_id,program_id,program_name,cycle_year FROM application_call_history
 WHERE archived_at IS NOT NULL OR (deadline_on<>'' AND deadline_on<?)
 ORDER BY coalesce(archived_at,updated_at) DESC,call_id DESC`,date);
 const visible=found.filter(x=>(kind!=='oneoff'||c.programs.get(x.program_id)?.period==='oneoff')&&(kind!=='annual'||c.programs.get(x.program_id)?.period!=='oneoff')&&(admin||c.programs.has(x.program_id))&&(!q||[x.program_name,c.programs.has(x.program_id)?title(c.programs.get(x.program_id)):'',x.program_id,String(x.cycle_year)].join(' ').toLocaleLowerCase().includes(q)));
 const ids=visible.slice(offset,offset+40).map(x=>x.call_id);
 const records=ids.length?await rows(env,'SELECT call_id,program_id,program_name,phase_id,phase_label,cycle_year,status,opened_on,deadline_on,details_url,updated_at,archived_at,archive_reason FROM application_call_history WHERE call_id IN ('+ids.map(()=>'?').join(',')+')',...ids):[];
 const map=new Map(records.map(x=>[x.call_id,x]));
 return {entries:ids.map(id=>{const h=map.get(id);return {...h,name:h.program_name||(c.programs.has(h.program_id)?title(c.programs.get(h.program_id)):'Ծրագիր · '+h.program_id),archive_reason:h.archive_reason||'deadline_passed',oneoff:c.programs.get(h.program_id)?.period==='oneoff',published:c.programs.has(h.program_id),is_open:false}}),total:visible.length,offset,next:offset+40<visible.length};
}
async function viewerFeed(req,env,h){
 const {mode,isAdmin,current,active,json,err}=h,m=await mode(env),admin=await isAdmin(req,env),s=await current(req,env),member=active(s)&&m!=='maintenance';
 if(!admin&&m!=='free'&&!member)return err('Հասանելիությունն ակտիվ չէ։',403);
 if(!await ready(env))return json({enabled:false,statuses:[],notifications:[],unread:0,can_mark_read:false,can_notify:admin||member});
 const canNotify=admin||member;
 const states=await rows(env,'SELECT program_id,phase_id,cycle_year,phase_label,status,opened_on,deadline_on,details_url,apply_url,updated_at FROM application_status WHERE cycle_year>=? AND cycle_year<=? ORDER BY cycle_year DESC,updated_at DESC',YEAR()-1,YEAR()+1);
 const min=Date.now()-90*DAY;
 const history=canNotify?await rows(env,'SELECT id,program_id,phase_id,cycle_year,phase_label,status,opened_on,deadline_on,created_at FROM application_notifications WHERE created_at>=? ORDER BY id DESC',min):[];
 const c=states.length||history.length?await getCatalog(env):{programs:new Map()};
 const statuses=states.filter(x=>c.programs.has(x.program_id)).map(x=>({...publicStatus(x,title(c.programs.get(x.program_id))),oneoff:c.programs.get(x.program_id)?.period==='oneoff'}));
 const last=member?(await row(env,'SELECT last_read_id FROM application_notification_reads WHERE sub_id=?',s.id))?.last_read_id||0:0;
 const events=history.filter(x=>c.programs.has(x.program_id)).map(x=>({...x,name:title(c.programs.get(x.program_id)),unread:member&&x.id>last}));
 return json({enabled:true,statuses,notifications:events.slice(0,50),unread:member?events.filter(x=>x.unread).length:0,can_mark_read:member,can_notify:canNotify,latest_id:events[0]?.id||0});
}
export async function handleOpenings(req,env,h){
 const url=new URL(req.url),p=url.pathname,method=req.method,{json,err,isAdmin,readBody,active,current,mode}=h;
 if(!p.startsWith('/api/openings')&&!p.startsWith('/api/admin/openings'))return null;
 if(p.startsWith('/api/admin/openings')){
  if(!await isAdmin(req,env))return err('Մուտքն անհրաժեշտ է։',401);
  if(p==='/api/admin/openings/setup'&&method==='POST'){await setupOpenings(env);return json({ok:true})}
  if(p==='/api/admin/openings/catalog'&&method==='GET')return json({enabled:await ready(env),...await catalogPage(env,url),year:YEAR(),scheduler:await lastSchedulerRun(env)});
  if(!await ready(env))return err('Նախ միացրեք հայտերի բացման մոդուլը։',409);
  if(p==='/api/admin/openings/schedules'&&method==='GET')return json(await schedulesPage(env,url));
  if(['/api/admin/openings/schedule','/api/admin/openings/schedule/cancel'].includes(p)&&method==='POST'){let b;try{b=await readBody(req)}catch{return err('Անվավեր հարցում։')}return p.endsWith('/cancel')?cancelSchedule(env,b,h):saveSchedule(env,b,h)}
  if(p==='/api/admin/openings/archive'&&method==='GET')return json(await archivePage(env,url,true));
  if(p==='/api/admin/openings/program'&&method==='GET'){const d=await programDetails(env,url.searchParams.get('id'));return d?json(d):err('Ծրագիրը չի գտնվել։',404)}
  if(p==='/api/admin/openings/publish'&&method==='POST'){let b;try{b=await readBody(req)}catch{return err('Անվավեր հարցում։')}return publish(env,b,h)}
  return err('Անհայտ գործողություն։',404);
 }
 if(p==='/api/openings'&&method==='GET')return viewerFeed(req,env,h);
 if(p==='/api/openings/archive'&&method==='GET'){
  const m=await mode(env),admin=await isAdmin(req,env);
  if(!admin&&m!=='free'&&!(m==='locked'&&active(await current(req,env))))return err('Հասանելիությունն ակտիվ չէ։',403);
  if(!await ready(env))return err('Մոդուլը դեռ միացված չէ։',409);
  return json(await archivePage(env,url,admin));
 }
 if(p==='/api/openings/read'&&method==='POST'){
  const s=await current(req,env);if(!active(s)||await mode(env)==='maintenance')return err('Ակտիվ բաժանորդագրությունն անհրաժեշտ է։',403);
  if(!await ready(env))return err('Մոդուլը դեռ միացված չէ։',409);
  let b;try{b=await readBody(req)}catch{return err('Անվավեր հարցում։')}
  if(!Number.isSafeInteger(b.through)||b.through<0)return err('Անվավեր ծանուցման համար։');
  const max=(await row(env,'SELECT max(id) AS n FROM application_notifications'))?.n||0;
  if(b.through>max)return err('Ծանուցումը չի գտնվել։');
  await run(env,`INSERT INTO application_notification_reads(sub_id,last_read_id) VALUES (?,?) ON CONFLICT(sub_id) DO UPDATE SET last_read_id=max(application_notification_reads.last_read_id,excluded.last_read_id)`,s.id,b.through);
  return json({ok:true});
 }
 return err('Անհայտ գործողություն։',404);
}
