import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../src/worker.mjs';
const sqlite=new DatabaseSync(':memory:');
sqlite.exec(readFileSync(new URL('../migrations/0001_access.sql',import.meta.url),'utf8'));
sqlite.exec(readFileSync(new URL('../migrations/0002_public_demo.sql',import.meta.url),'utf8'));
class Statement{
 constructor(sql,values=[]){this.sql=sql;this.values=values}
 bind(...values){return new Statement(this.sql,values)}
 async first(){return sqlite.prepare(this.sql).get(...this.values)||null}
 async all(){return {results:sqlite.prepare(this.sql).all(...this.values)}}
 async run(){const r=sqlite.prepare(this.sql).run(...this.values);return {meta:{changes:Number(r.changes)}}}
}
const DB={prepare:s=>new Statement(s),batch:async sts=>{sqlite.exec('BEGIN');try{const res=[];for(const st of sts)res.push(await st.run());sqlite.exec('COMMIT');return res}catch(e){sqlite.exec('ROLLBACK');throw e}}};
const env={DB,CODE_SECRET:'test-only-code-secret-32-characters-long',ADMIN_PASSWORD:'test-only-admin-password-not-real',ASSETS:{fetch:async r=>{const p=new URL(r.url).pathname;if(p==='/assets/yo-author.webp')return new Response(new Uint8Array([255,0,128,82]),{headers:{'Content-Type':'image/webp'}});return new Response(p==='/index.html'?'<html><body><nav id="nav"></nav><p>CALENDAR</p></body></html>':'TEST UI',{headers:{'Content-Type':'text/html'}})}}};
const base='https://test.example',day=86400000;
const call=async(path,body=null,c='',other={})=>{
 const headers={Cookie:c,'User-Agent':'Mozilla/5.0 Chrome/123 Android','CF-Connecting-IP':'192.0.2.10',...other};
 if(body!==null){headers.Origin=other.Origin??base;headers['Content-Type']='application/json'}
 const res=await worker.fetch(new Request(base+path,{method:body===null?'GET':'POST',headers,body:body===null?undefined:JSON.stringify(body)}),env);
 const raw=await res.text();let data;try{data=JSON.parse(raw)}catch{data=raw}
 return {status:res.status,data,cookie:res.headers.get('Set-Cookie')?.split(';')[0]||'',headers:res.headers};
};
const admin=(path,body=null)=>call(path,body,adminCookie);
assert.equal((await call('/')).status,303);
assert.equal((await call('/data/index.json')).status,403);
assert.equal((await call('/data/releases/v-3bb0a788-d046-4685-9548-2be5952ba554/programs-001.json')).status,403);
assert.equal((await call('/demo.html')).status,404);
assert.equal((await call('/assets/yo-logo.svg')).status,200);
assert.equal((await call('/assets/yo-globe.svg')).headers.get('Content-Type'),'image/svg+xml');
assert.equal((await call('/assets/yo-plane.svg')).status,200);
assert.equal((await call('/assets/private.json')).status,404);
const picture=await worker.fetch(new Request(base+'/assets/yo-author.webp'),env);
assert.equal(picture.status,200);
assert.equal(picture.headers.get('Content-Type'),'image/webp');
assert.deepEqual([...new Uint8Array(await picture.arrayBuffer())],[255,0,128,82]);

assert.equal((await call('/api/admin/list')).status,401);
assert.equal((await call('/api/admin/create',{kind:'paid',days:30})).status,401);
assert.equal((await call('/api/admin/login',{password:'wrong'})).status,401);
assert.equal((await call('/api/admin/login',{password:env.ADMIN_PASSWORD},'',{Origin:'https://attacker.example'})).status,403);
const login=await call('/api/admin/login',{password:env.ADMIN_PASSWORD});assert.equal(login.status,200);const adminCookie=login.cookie;
const created=await admin('/api/admin/create',{kind:'paid',days:30,max_sessions:3});assert.equal(created.status,201);
const {id,code}=created.data;assert.notEqual(sqlite.prepare('SELECT code_hash FROM subscriptions WHERE id=?').get(id).code_hash,code);
let a=await call('/api/activate',{code});assert.equal(a.status,200);
let b=await call('/api/activate',{code});let c=await call('/api/activate',{code});assert.equal(b.status,200);assert.equal(c.status,200);
assert.notEqual(a.cookie,b.cookie);
assert.equal((await call('/api/activate',{code})).status,409);
assert.equal((await call('/api/activate',{code},a.cookie)).status,200);
const stat=await call('/api/status',null,a.cookie);assert.equal(stat.data.subscription.sessions.length,3);const oldExpires=stat.data.subscription.expires;
assert.equal((await call('/',null,a.cookie)).status,200);assert.match((await call('/',null,a.cookie)).data,/Իմ հասանելիությունը/);
assert.equal((await call('/data/index.json',null,a.cookie)).status,200);
const re=await call('/api/session/revoke',{session_id:stat.data.subscription.sessions.find(s=>!s.current).id},a.cookie);assert.equal(re.status,200);
assert.equal((await call('/data/index.json',null,b.cookie)).status,403);
const d=await call('/api/activate',{code});assert.equal(d.status,200);
assert.equal((await admin('/api/admin/manage',{id,action:'extend',days:30})).status,200);
assert.equal((await call('/api/status',null,a.cookie)).data.subscription.expires,oldExpires+30*day);
assert.equal((await admin('/api/admin/manage',{id,action:'session_limit',max_sessions:1})).status,409);
sqlite.prepare('UPDATE subscriptions SET expires=? WHERE id=?').run(Date.now()-10,id);
assert.equal((await call('/data/index.json',null,a.cookie)).status,403);
assert.equal((await admin('/api/admin/manage',{id,action:'extend',days:30})).status,200);
assert.equal((await call('/data/index.json',null,a.cookie)).status,200);
const r=await admin('/api/admin/manage',{id,action:'rotate'});assert.equal(r.status,200);assert.equal((await call('/api/status',null,a.cookie)).data.active,false);
assert.equal((await call('/api/activate',{code})).status,403);
a=await call('/api/activate',{code:r.data.code});assert.equal(a.status,200);
const p=await admin('/api/admin/promo',{code:'YO2027',days:7,max_uses:1});assert.equal(p.status,201);
const promo=await call('/api/activate',{code:'YO2027'});assert.equal(promo.status,200);assert.ok(promo.data.issued_code);
assert.equal((await call('/api/activate',{code:'YO2027'})).status,403);
assert.equal((await call('/api/activate',{code:promo.data.issued_code})).status,200);
// Opening module: isolated, explicit setup, manual notification, stable phase IDs.
assert.equal((await call('/api/openings')).status,403);
assert.equal((await call('/openings.js')).status,403);
assert.equal((await call('/api/admin/openings/catalog')).status,401);
assert.equal((await call('/api/admin/openings/setup',{})).status,401);
assert.equal((await call('/api/openings',null,a.cookie)).data.enabled,false);
assert.equal((await admin('/api/admin/openings/setup',{})).status,200);
assert.equal((await admin('/api/admin/openings/setup',{})).status,200);
assert.match((await call('/',null,a.cookie)).data,/openings\.js/);
assert.equal((await call('/openings.js',null,a.cookie)).status,200);
assert.equal((await call('/openings-admin.js')).status,200);
const oc=await admin('/api/admin/openings/catalog?q=Yenching');
assert.equal(oc.data.total,1);
const op=await admin('/api/admin/openings/program?id='+oc.data.programs[0].id);
assert.equal(op.status,200);
assert.equal(op.data.entries.length,0);
const phase=op.data.phases[0],year=op.data.year;
const ymd=(t)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Yerevan',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t));
const date=ymd(Date.now()),deadline=ymd(Date.now()+5*day),ext=ymd(Date.now()+12*day);
const update={program_id:op.data.id,phase_id:phase.id,cycle_year:year,status:'open',opened_on:date,deadline_on:deadline,details_url:'https://example.org/details',apply_url:'https://example.org/apply',notify:true,revision:0};
assert.equal((await call('/api/admin/openings/publish',update,a.cookie)).status,401);
assert.equal((await call('/api/admin/openings/publish',update,adminCookie,{Origin:'https://attacker.example'})).status,403);
assert.equal((await admin('/api/admin/openings/publish',{...update,phase_id:'missing'})).status,404);
assert.equal((await admin('/api/admin/openings/publish',{...update,status:'pending'})).status,400);
assert.equal((await admin('/api/admin/openings/publish',{...update,opened_on:ymd(Date.now()+day)})).status,400);
assert.equal((await admin('/api/admin/openings/publish',{...update,opened_on:'2026-02-30'})).status,400);
assert.equal((await admin('/api/admin/openings/publish',{...update,apply_url:'javascript:alert(1)'})).status,400);
assert.equal((await admin('/api/admin/openings/publish',{...update,deadline_on:ymd(Date.now()-day)})).status,400);
const pub=await admin('/api/admin/openings/publish',update);
assert.equal(pub.status,200);assert.equal(pub.data.notified,true);assert.equal(pub.data.revision,1);
let feed=await call('/api/openings',null,a.cookie);
assert.equal(feed.data.statuses.length,1);assert.equal(feed.data.statuses[0].is_open,true);assert.equal(feed.data.statuses[0].details_url,update.details_url);assert.equal('apply_url' in feed.data.statuses[0],false);assert.equal(feed.data.notifications.length,1);assert.equal(feed.data.unread,1);
assert.equal((await call('/api/openings',null,promo.cookie)).data.unread,1);
assert.equal((await call('/api/openings/read',{through:feed.data.latest_id})).status,403);
assert.equal((await call('/api/openings/read',{through:feed.data.latest_id},a.cookie,{Origin:'https://attacker.example'})).status,403);
assert.equal((await call('/api/openings/read',{through:feed.data.latest_id},a.cookie)).status,200);
assert.equal((await call('/api/openings',null,a.cookie)).data.unread,0);
assert.equal((await call('/api/openings',null,promo.cookie)).data.unread,1);
assert.equal((await admin('/api/admin/openings/publish',update)).status,409);
const repeat=await admin('/api/admin/openings/publish',{...update,revision:1});
assert.equal(repeat.data.duplicate,true);assert.equal(repeat.data.notified,false);
assert.equal((await call('/api/openings',null,a.cookie)).data.notifications.length,1);
const extended=await admin('/api/admin/openings/publish',{...update,revision:2,status:'extended',deadline_on:ext});
assert.equal(extended.data.notified,true);
feed=await call('/api/openings',null,a.cookie);
assert.equal(feed.data.unread,1);assert.equal(feed.data.statuses[0].deadline_on,ext);
assert.equal((await admin('/api/admin/openings/publish',{...update,revision:3,status:'closed',deadline_on:ext,notify:false})).data.notified,false);
feed=await call('/api/openings',null,a.cookie);
assert.equal(feed.data.statuses[0].is_open,false);assert.equal(feed.data.notifications.length,2);
// A closed occurrence remains an archive snapshot; a new call for the same phase gets its own history.
assert.equal((await call('/api/openings/archive')).status,403);
assert.equal((await call('/api/admin/openings/archive')).status,401);
let archived=await call('/api/openings/archive',null,a.cookie);
assert.equal(archived.data.total,1);assert.equal(archived.data.entries[0].details_url,update.details_url);
const firstCall=archived.data.entries[0].call_id;
const again=await admin('/api/admin/openings/publish',{...update,revision:4,details_url:'https://example.org/second',new_occurrence:true});
assert.equal(again.status,200);assert.equal(again.data.new_occurrence,true);assert.equal(again.data.notified,true);
assert.equal((await admin('/api/admin/openings/publish',{...update,revision:5,status:'closed',details_url:'https://example.org/second',notify:false})).status,200);
archived=await call('/api/openings/archive',null,a.cookie);
assert.equal(archived.data.total,2);assert.equal(archived.data.entries.find(x=>x.call_id===firstCall).details_url,update.details_url);
assert.equal(new Set(archived.data.entries.map(x=>x.call_id)).size,2);
assert.equal((await admin('/api/admin/openings/publish',{...update,cycle_year:year+1,status:'pending',opened_on:'',deadline_on:'',notify:false})).status,200);
assert.equal((await call('/api/openings',null,a.cookie)).data.statuses.length,2);
assert.equal((await admin('/api/admin/openings/publish',{...update,cycle_year:year+1,status:'pending',opened_on:'',deadline_on:'',notify:true,revision:1})).status,400);
// Multiple actual rounds on one annual record: no duplicated program.
const programPart=sqlite.prepare("SELECT path,body FROM calendar_files WHERE path LIKE '%/programs-%' AND body LIKE ?").get('%'+op.data.id+'%');
const fullData=JSON.parse(programPart.body),fixture=fullData.records.find(x=>x.id===op.data.id);
fixture.period='multiple';fixture.rounds.push({id:'phase-second',start:[6],deadline:[],startNote:'',note:'',deadlineMode:'unknown'});
sqlite.prepare('UPDATE calendar_files SET body=? WHERE path=?').run(JSON.stringify(fullData),programPart.path);
const multi=await admin('/api/admin/openings/program?id='+op.data.id);
assert.equal(multi.data.phases.length,2);
const second=await admin('/api/admin/openings/publish',{...update,phase_id:'phase-second',notify:false,revision:0});
assert.equal(second.status,200);
feed=await call('/api/openings',null,a.cookie);
assert.equal(feed.data.statuses.length,3);
assert.equal(new Set(feed.data.statuses.map(x=>x.program_id)).size,1);
// Explicitly confirmed plans: only the opening date triggers, not a forecast or the deadline.
const schedulePath='/api/admin/openings/schedule';
const plan={program_id:op.data.id,phase_id:phase.id,cycle_year:year,opened_on:ymd(Date.now()+day),deadline_on:ext,details_url:'https://example.org/planned',notify:true,confirmed:true};
assert.equal((await call(schedulePath,plan,a.cookie)).status,401);
assert.equal((await admin(schedulePath,{...plan,confirmed:false})).status,400);
assert.equal((await admin(schedulePath,{...plan,opened_on:'',deadline_on:ext})).status,400);
assert.equal((await admin(schedulePath,{...plan,opened_on:ymd(Date.now()-day)})).status,400);
const scheduled=await admin(schedulePath,plan);assert.equal(scheduled.status,200);
assert.equal((await admin(schedulePath,plan)).status,409);
const planId=scheduled.data.id;
const tick=async()=>{let task;await worker.scheduled({},env,{waitUntil:p=>task=p});await task};
const before=(await call('/api/openings',null,a.cookie)).data.notifications.length;
await tick();assert.equal((await call('/api/openings',null,a.cookie)).data.notifications.length,before);
assert.equal((await admin(schedulePath,{...plan,id:planId,revision:1,opened_on:date})).status,200);
assert.equal((await admin(schedulePath,{...plan,id:planId,revision:1})).status,409);
// Set yesterday's date on earlier closed round so the planned call is a genuinely new round.
sqlite.prepare('UPDATE application_status SET opened_on=?,deadline_on=? WHERE program_id=? AND phase_id=? AND cycle_year=?').run(ymd(Date.now()-2*day),ymd(Date.now()-day),op.data.id,phase.id,year);
await tick();
let plans=(await admin('/api/admin/openings/schedules')).data.entries;assert.equal(plans.find(x=>x.id===planId).state,'published');
feed=await call('/api/openings',null,a.cookie);
assert.equal(feed.data.notifications.length,before+1);
assert.equal(feed.data.statuses.find(x=>x.phase_id===phase.id&&x.cycle_year===year).details_url,plan.details_url);
await tick();assert.equal((await call('/api/openings',null,a.cookie)).data.notifications.length,before+1);
assert.equal((await call('/api/openings/archive',null,a.cookie)).data.total,2);
// Future schedule can be cancelled and can never publish.
const future=await admin(schedulePath,{...plan,cycle_year:year+1,opened_on:ymd(Date.now()+20*day),deadline_on:ymd(Date.now()+30*day),details_url:''});
assert.equal(future.status,200);
assert.equal((await admin(schedulePath+'/cancel',{id:future.data.id,revision:1})).status,200);
sqlite.prepare('UPDATE application_schedules SET opened_on=? WHERE id=?').run(date,future.data.id);
await tick();assert.equal((await admin('/api/admin/openings/schedules')).data.entries.find(x=>x.id===future.data.id).state,'cancelled');
// Missed date ranges never generate stale opening notices.
const missed=await admin(schedulePath,{...plan,cycle_year:year+1,opened_on:ymd(Date.now()+2*day),deadline_on:ymd(Date.now()+4*day)});
assert.equal(missed.status,200);
sqlite.prepare('UPDATE application_schedules SET opened_on=?,deadline_on=? WHERE id=?').run(ymd(Date.now()-3*day),ymd(Date.now()-day),missed.data.id);
await tick();assert.equal((await admin('/api/admin/openings/schedules')).data.entries.find(x=>x.id===missed.data.id).state,'missed');
assert.equal((await call('/api/openings',null,a.cookie)).data.notifications.length,before+1);
// An overlapping manual call is not silently overwritten.
const collision=await admin(schedulePath,{...plan,phase_id:'phase-second',opened_on:date});
assert.equal(collision.status,200);await tick();
assert.equal((await admin('/api/admin/openings/schedules')).data.entries.find(x=>x.id===collision.data.id).state,'review');
// Expired confirmed round is archived; an extension reopens that same occurrence rather than duplicates it.
const activeKey=sqlite.prepare('SELECT call_id FROM application_call_history WHERE program_id=? AND phase_id=? AND cycle_year=? AND archived_at IS NULL').get(op.data.id,phase.id,year).call_id;
sqlite.prepare('UPDATE application_status SET deadline_on=? WHERE program_id=? AND phase_id=? AND cycle_year=?').run(ymd(Date.now()-day),op.data.id,phase.id,year);
sqlite.prepare('UPDATE application_call_history SET deadline_on=? WHERE call_id=?').run(ymd(Date.now()-day),activeKey);
await tick();
assert.equal((await call('/api/openings/archive',null,a.cookie)).data.total,3);
const current=(await admin('/api/admin/openings/program?id='+op.data.id)).data.entries.find(x=>x.phase_id===phase.id&&x.cycle_year===year);
const extendAgain=await admin('/api/admin/openings/publish',{...update,status:'extended',revision:current.revision,deadline_on:ext,details_url:plan.details_url,notify:false});
assert.equal(extendAgain.status,200);
assert.equal(sqlite.prepare('SELECT archived_at FROM application_call_history WHERE call_id=?').get(activeKey).archived_at,null);
assert.equal((await call('/api/openings/archive',null,a.cookie)).data.total,2);
console.log('PASS — archived occurrence snapshots, planned opening, edit, cancel, deadline-only rejection, no duplicate notices, missed window, manual collision, extension of expired occurrence.');
// Migration is safe when the authenticated setup has already run.
for(const file of ['0003_application_openings.sql','0004_application_call_archive.sql','0005_application_schedules.sql'])sqlite.exec(readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8'));

console.log('PASS — confirmed opening, manual setup, authorization, dates and safe URLs, deduplication, revision check, independent annual cycles, extension, closing without notice, subscriber-specific read state.');
assert.equal((await admin('/api/admin/manage',{id,action:'revoke'})).status,200);
assert.equal((await call('/data/index.json',null,a.cookie)).status,403);
assert.equal((await admin('/api/admin/mode',{mode:'free'})).status,200);
assert.equal((await call('/data/index.json')).status,200);
const freeFeed=await call('/api/openings');
assert.equal(freeFeed.status,200);assert.equal(freeFeed.data.can_notify,false);assert.equal(freeFeed.data.notifications.length,0);
assert.equal(freeFeed.data.statuses.length,3);
assert.equal((await admin('/api/admin/mode',{mode:'maintenance'})).status,200);
assert.equal((await call('/data/index.json',null,promo.cookie)).status,403);
assert.equal((await call('/api/openings',null,promo.cookie)).status,403);
assert.equal((await call('/data/index.json',null,adminCookie)).status,200);
const ix=JSON.parse(sqlite.prepare('SELECT body FROM calendar_files WHERE path=?').get('/data/index.json').body);const parts={};for(const part of Object.values(ix.parts))parts[part.url]=JSON.parse(sqlite.prepare('SELECT body FROM calendar_files WHERE path=?').get('/'+part.url).body);
assert.equal((await admin('/api/admin/import',{index:ix,files:{}})).status,400);
assert.equal((await admin('/api/admin/import',{index:ix,files:parts})).status,200);
assert.equal((await admin('/api/admin/openings/program?id='+op.data.id)).data.entries.length,3);
// One-time events use the same form/data but never pollute the annual archive.
const one=fullData.records.find(x=>x.id!==op.data.id);assert.ok(one);one.period='oneoff';
sqlite.prepare('UPDATE calendar_files SET body=? WHERE path=?').run(JSON.stringify(fullData),programPart.path);
const sr=sqlite.prepare("SELECT path,body FROM calendar_files WHERE path LIKE '%/search-%'").get();const searchData=JSON.parse(sr.body);searchData.records.find(x=>x.id===one.id).period='oneoff';
sqlite.prepare('UPDATE calendar_files SET body=? WHERE path=?').run(JSON.stringify(searchData),sr.path);
const od=(await admin('/api/admin/openings/program?id='+one.id)).data;assert.equal(od.oneoff,true);
const once={...update,program_id:one.id,phase_id:od.phases[0].id,details_url:'',apply_url:'',revision:0,notify:false};
assert.equal((await admin('/api/admin/openings/publish',once)).status,200);
const oneFeed=(await admin('/api/openings')).data.statuses.find(x=>x.program_id===one.id);
assert.equal(oneFeed.oneoff,true);assert.equal(oneFeed.is_open,true);assert.equal(oneFeed.details_url,'');
assert.equal((await admin('/api/admin/openings/publish',{...once,revision:1,status:'closed'})).status,200);
assert.equal((await admin('/api/openings/archive?kind=oneoff')).data.total,1);
assert.equal((await admin('/api/openings/archive?kind=annual')).data.total,2);
assert.equal((await admin('/api/admin/openings/publish',{...once,revision:2,new_occurrence:true})).status,409);
assert.equal((await admin('/api/admin/openings/publish',{...once,cycle_year:year+1})).status,409);
assert.equal((await admin(schedulePath,{...plan,program_id:one.id,phase_id:od.phases[0].id,opened_on:ymd(Date.now()+day)})).status,409);
console.log('PASS — explicit one-time program type, separate archive, no annual rollover, optional empty link.');
assert.equal((await admin('/api/admin/logout',{})).status,200);
assert.equal((await admin('/api/admin/list')).status,401);
console.log('PASS — admin authentication, code creation, renewal, access gating, session cap/revocation, expiry/reactivation, promo limit, rotation, CSRF, import, mode and logout.');
