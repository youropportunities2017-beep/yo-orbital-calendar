// Confirmed application-opening updates. No estimated date triggers any notification.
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
 const r=await row(env,"SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('application_status','application_notifications','application_notification_reads')");
 return r?.n===3;
}
export async function setupOpenings(env){
 await env.DB.batch(SCHEMA.map(s=>statement(env,s)));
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
 const configured=['','once'].includes(p.period||'')?raw.slice(0,1):raw;
 const result=configured.filter(r=>idOK(r.id)).map((r,i)=>({
  id:r.id,label:'Փուլ '+(i+1)+([...(r.start||[]).map(m=>MONTHS[m-1]).filter(Boolean),text(r.startNote,120)].filter(Boolean).length?' · '+[...(r.start||[]).map(m=>MONTHS[m-1]).filter(Boolean),text(r.startNote,120)].filter(Boolean).join(' / '):'')
 }));
 return result.length?result:[{id:'general',label:'Ընդհանուր փուլ'}];
}
function publicStatus(s,name){
 const isOpen=['open','extended'].includes(s.status)&&(!s.deadline_on||s.deadline_on>=today())&&(!s.opened_on||s.opened_on<=today());
 return {program_id:s.program_id,name,phase_id:s.phase_id,phase_label:s.phase_label,cycle_year:s.cycle_year,status:s.status,opened_on:s.opened_on,deadline_on:s.deadline_on,details_url:s.details_url,apply_url:s.apply_url,updated_at:s.updated_at,is_open:isOpen,deadline_passed:['open','extended'].includes(s.status)&&!!s.deadline_on&&s.deadline_on<today()};
}
async function catalogPage(env,url){
 const c=await getCatalog(env),query=text(url.searchParams.get('q'),120).toLocaleLowerCase(),offset=Math.max(0,Math.min(100000,Math.trunc(Number(url.searchParams.get('offset'))||0)));
 const found=[...c.programs.values()].filter(p=>!query||[title(p),p.original,p.id,p.search].map(v=>text(v,2000).toLocaleLowerCase()).join(' ').includes(query)).sort((a,b)=>title(a).localeCompare(title(b),'hy'));
 return {programs:found.slice(offset,offset+40).map(p=>({id:p.id,name:title(p)})),total:found.length,offset,next:offset+40<found.length};
}
async function programDetails(env,id){
 const p=await fullProgram(env,id);
 if(!p)return null;
 let details='',apply='';try{details=safeURL(p.details)}catch{}try{apply=safeURL(p.apply)}catch{}
 const entries=await rows(env,'SELECT program_id,phase_id,cycle_year,phase_label,status,opened_on,deadline_on,details_url,apply_url,updated_at,revision FROM application_status WHERE program_id=? ORDER BY cycle_year DESC,phase_id',id);
 return {id,name:title(p),phases:phases(p),entries,details_url:details,apply_url:apply,year:YEAR()};
}
async function publish(env,body,helpers){
 const {err,json,sha,random}=helpers;
 if(!idOK(body.program_id)||!idOK(body.phase_id)||!Number.isInteger(body.cycle_year)||body.cycle_year<YEAR()-5||body.cycle_year>YEAR()+5||!STATUS.has(body.status)||!Number.isInteger(body.revision)||body.revision<0||typeof body.notify!=='boolean')return err('Սխալ ծրագրի, փուլի կամ կարգավիճակի տվյալներ։');
 const p=await fullProgram(env,body.program_id);
 if(!p)return err('Ծրագիրը գործող հրապարակված բազայում չկա։',404);
 const phase=phases(p).find(x=>x.id===body.phase_id);
 if(!phase)return err('Ընտրված փուլը չի գտնվել։ Թարմացրեք էջը։',404);
 const key=[p.id,phase.id,body.cycle_year],state=body.status;
 let opened,deadline,details,apply;
 try{opened=dateValue(body.opened_on);deadline=dateValue(body.deadline_on);details=safeURL(body.details_url);apply=safeURL(body.apply_url)}catch(e){return err(e.message)}
 if(opened&&deadline&&deadline<opened)return err('Վերջնաժամկետը չի կարող մեկնարկից առաջ լինել։');
 if(['open','extended'].includes(state)&&opened&&opened>today())return err('Բաց կարգավիճակը թույլատրելի է միայն իրական մեկնարկից հետո։');
 if(['open','extended'].includes(state)&&deadline&&deadline<today())return err('Նշված վերջնաժամկետն արդեն անցել է։ Ընտրեք ավարտված կարգավիճակը։');
 if(state==='extended'&&!deadline)return err('Երկարաձգված վերջնաժամկետը պարտադիր է։');
 if(body.notify&&state==='pending')return err('Սպասվող փուլը չի կարող հայտերի մեկնարկի ծանուցում ստեղծել։');
 const previous=await row(env,'SELECT revision,deadline_on FROM application_status WHERE program_id=? AND phase_id=? AND cycle_year=?',...key);
 if((previous?.revision||0)!==body.revision)return err('Տվյալները փոփոխվել են։ Վերաբեռնեք ծրագիրը և փորձեք կրկին։',409);
 if(state==='extended'&&previous?.deadline_on&&deadline<previous.deadline_on)return err('Նոր վերջնաժամկետը նախորդից շուտ է։');
 const ts=Date.now(),token=random(12),revision=body.revision+1;
 const operations=[statement(env,`INSERT INTO application_status(program_id,phase_id,cycle_year,phase_label,status,opened_on,deadline_on,details_url,apply_url,updated_at,revision,write_token)
 VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
 ON CONFLICT(program_id,phase_id,cycle_year) DO UPDATE SET phase_label=excluded.phase_label,status=excluded.status,opened_on=excluded.opened_on,deadline_on=excluded.deadline_on,details_url=excluded.details_url,apply_url=excluded.apply_url,updated_at=excluded.updated_at,revision=excluded.revision,write_token=excluded.write_token
 WHERE application_status.revision=?`,...key,phase.label,state,opened,deadline,details,apply,ts,revision,token,body.revision)];
 if(body.notify){
  const dedup=await sha(JSON.stringify([...key,state,opened,deadline,details,apply]));
  operations.push(statement(env,`INSERT OR IGNORE INTO application_notifications(dedup_key,program_id,phase_id,cycle_year,phase_label,status,opened_on,deadline_on,created_at)
   SELECT ?,program_id,phase_id,cycle_year,phase_label,status,opened_on,deadline_on,? FROM application_status WHERE program_id=? AND phase_id=? AND cycle_year=? AND write_token=?`,dedup,ts,...key,token));
 }
 const results=await env.DB.batch(operations);
 if(!results[0]?.meta?.changes)return err('Տվյալները փոփոխվել են։ Վերաբեռնեք ծրագիրը։',409);
 return json({ok:true,revision,notified:!!results[1]?.meta?.changes,duplicate:body.notify&&!results[1]?.meta?.changes});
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
 const statuses=states.filter(x=>c.programs.has(x.program_id)).map(x=>publicStatus(x,title(c.programs.get(x.program_id))));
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
  if(p==='/api/admin/openings/catalog'&&method==='GET')return json({enabled:await ready(env),...await catalogPage(env,url),year:YEAR()});
  if(!await ready(env))return err('Նախ միացրեք հայտերի բացման մոդուլը։',409);
  if(p==='/api/admin/openings/program'&&method==='GET'){const d=await programDetails(env,url.searchParams.get('id'));return d?json(d):err('Ծրագիրը չի գտնվել։',404)}
  if(p==='/api/admin/openings/publish'&&method==='POST'){let b;try{b=await readBody(req)}catch{return err('Անվավեր հարցում։')}return publish(env,b,h)}
  return err('Անհայտ գործողություն։',404);
 }
 if(p==='/api/openings'&&method==='GET')return viewerFeed(req,env,h);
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
