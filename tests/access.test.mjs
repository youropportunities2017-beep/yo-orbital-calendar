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
assert.equal(feed.data.statuses.length,1);assert.equal(feed.data.statuses[0].is_open,true);assert.equal(feed.data.statuses[0].apply_url,update.apply_url);assert.equal(feed.data.notifications.length,1);assert.equal(feed.data.unread,1);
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
// Migration is safe when the authenticated setup has already run.
sqlite.exec(readFileSync(new URL('../migrations/0003_application_openings.sql',import.meta.url),'utf8'));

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
assert.equal((await admin('/api/admin/logout',{})).status,200);
assert.equal((await admin('/api/admin/list')).status,401);
console.log('PASS — admin authentication, code creation, renewal, access gating, session cap/revocation, expiry/reactivation, promo limit, rotation, CSRF, import, mode and logout.');
