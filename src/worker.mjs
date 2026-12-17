import {handleOpenings,runScheduledOpenings} from './openings.mjs';
const DAY=86400000, COOKIE='yo_access', ADMIN='yo_admin';
const enc=new TextEncoder();
const now=()=>Date.now();
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'};
const json=(value,status=200,extra={})=>new Response(JSON.stringify(value),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8',...extra}});
const err=(message,status=400)=>json({error:message},status);
const redirect=path=>new Response(null,{status:303,headers:{...headers,Location:path}});
const cookie=(name,value,maxAge)=>`${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
const getCookie=(req,name)=>(req.headers.get('Cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='))?.slice(name.length+1)||'';
const random=(n=24)=>Array.from(crypto.getRandomValues(new Uint8Array(n)),x=>x.toString(16).padStart(2,'0')).join('');
const newCode=()=> 'YO-'+random(18).toUpperCase().match(/.{1,6}/g).join('-');
const codeNorm=s=>typeof s==='string'?s.trim().toUpperCase():'';
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
async function sha(s){return hex(await crypto.subtle.digest('SHA-256',enc.encode(s)))}
async function hashCode(env,s){const key=await crypto.subtle.importKey('raw',enc.encode(env.CODE_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);return hex(await crypto.subtle.sign('HMAC',key,enc.encode(s)))}
function equal(a,b){if(a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0}
const stmt=(env,sql,...values)=>env.DB.prepare(sql).bind(...values);
const first=(env,sql,...values)=>stmt(env,sql,...values).first();
const all=async(env,sql,...values)=>(await stmt(env,sql,...values).all()).results;
const run=(env,sql,...values)=>stmt(env,sql,...values).run();
const integer=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
const validId=s=>typeof s==='string'&&/^[a-f0-9]{24}$/.test(s);
const validCode=s=>/^[A-Z0-9][A-Z0-9-]{3,79}$/.test(s);
async function readBody(req,max=16384){
 if(!req.headers.get('Content-Type')?.startsWith('application/json'))throw new Error('JSON_REQUIRED');
 const reader=req.body?.getReader();if(!reader)throw new Error('JSON_REQUIRED');
 const decoder=new TextDecoder();let size=0,body='';
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();throw new Error('BODY_LIMIT')}body+=decoder.decode(value,{stream:true})}body+=decoder.decode();
 const obj=JSON.parse(body);if(!obj||typeof obj!=='object'||Array.isArray(obj))throw new Error('JSON_REQUIRED');return obj;
}
async function limit(req,env,scope,max){
 const slot=Math.floor(now()/900000),ip=req.headers.get('CF-Connecting-IP')||'local';
 const key=await hashCode(env,'rate:'+scope+':'+slot+':'+ip);
 const row=await first(env,'INSERT INTO rate_limits(key,count,expires) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count',key,(slot+1)*900000);
 await run(env,'DELETE FROM rate_limits WHERE expires<?',now());
 return row.count<=max;
}
async function current(req,env){
 const token=getCookie(req,COOKIE);if(!/^[a-f0-9]{64}$/.test(token))return null;
 return first(env,'SELECT s.token_hash,s.label,u.id,u.kind,u.started,u.expires,u.max_sessions,u.revoked FROM sessions s JOIN subscriptions u ON s.sub_id=u.id WHERE s.token_hash=? AND s.revoked=0',await sha(token));
}
async function isAdmin(req,env){const token=getCookie(req,ADMIN);return /^[a-f0-9]{64}$/.test(token)&&!!await first(env,'SELECT 1 FROM admin_sessions WHERE token_hash=? AND expires>?',await sha(token),now())}
const active=s=>!!s&&!s.revoked&&s.expires>now();
async function mode(env){return (await first(env,"SELECT value FROM settings WHERE key='mode'"))?.value||'locked'}
async function status(req,env){
 const s=await current(req,env),m=await mode(env);
 if(!s)return json({mode:m,active:false,subscription:null});
 const ss=await all(env,'SELECT token_hash,label,created FROM sessions WHERE sub_id=? AND revoked=0 ORDER BY created',s.id);
 return json({mode:m,active:active(s),subscription:{id:s.id,kind:s.kind,expires:s.expires,revoked:!!s.revoked,max_sessions:s.max_sessions,sessions:ss.map(x=>({id:x.token_hash,label:x.label,created:x.created,current:x.token_hash===s.token_hash}))}});
}
function label(req){const ua=req.headers.get('User-Agent')||'';const browser=/Edg\//i.test(ua)?'Edge':/Firefox/i.test(ua)?'Firefox':/Chrome|CriOS/i.test(ua)?'Chrome':/Safari/i.test(ua)?'Safari':'Browser';const os=/Android/i.test(ua)?'Android':/iPhone|iPad/i.test(ua)?'iOS':/Windows/i.test(ua)?'Windows':/Macintosh/i.test(ua)?'macOS':/Linux/i.test(ua)?'Linux':'Այլ';return browser+' · '+os}
async function activate(req,env,b){
 const code=codeNorm(b.code);
 if(!validCode(code))return err('Կոդի սխալ ձևաչափ։');
 if(!await limit(req,env,'activate',20))return err('Չափազանց շատ փորձեր։ Փորձեք ավելի ուշ։',429);
 const hash=await hashCode(env,code),t=now(),existing=await current(req,env);
 let sub=await first(env,'SELECT * FROM subscriptions WHERE code_hash=?',hash);
 const raw=random(32),tokenHash=await sha(raw);
 let issued=null,id;
 if(sub){
  if(sub.revoked||sub.expires!==null&&sub.expires<=t)return err('Կոդն ակտիվ չէ։ Կապվեք ադմինիստրացիայի հետ։',403);
  if(existing?.id===sub.id&&active(existing))return status(req,env);
  id=sub.id;
  try{
   await env.DB.batch([
    stmt(env,'UPDATE subscriptions SET started=?,expires=?+duration*? WHERE id=? AND started IS NULL AND revoked=0',t,t,DAY,id),
    stmt(env,'INSERT INTO sessions(token_hash,sub_id,label,created) VALUES (?,?,?,?)',tokenHash,id,label(req),t)
   ]);
  }catch(e){if(String(e).includes('SESSION_LIMIT'))return err('Սեսիաների սահմանաչափը լրացել է։ Անջատեք նախորդ սեսիան կամ դիմեք ադմինին։',409);throw e}
 }else{
  const promo=await first(env,'SELECT * FROM promos WHERE code_hash=? AND revoked=0 AND used<max_uses AND (redeem_until IS NULL OR redeem_until>?)',hash,t);
  if(!promo)return err('Կոդը չի գտնվել կամ այլևս չի գործում։',403);
  if(existing&&active(existing))return err('Այս բրաուզերում արդեն կա ակտիվ բաժանորդագրություն։ Նախ դուրս եկեք։',409);
  id=random(12);issued=newCode();
  try{await env.DB.batch([
   stmt(env,'INSERT INTO subscriptions(id,code_hash,kind,duration,max_sessions,created,started,expires,promo_id) VALUES (?,?,?,?,?,?,?,?,?)',id,await hashCode(env,issued),'promo',promo.duration,3,t,t,t+promo.duration*DAY,promo.id),
   stmt(env,'INSERT INTO sessions(token_hash,sub_id,label,created) VALUES (?,?,?,?)',tokenHash,id,label(req),t)
  ])}catch(e){if(String(e).includes('PROMO_LIMIT'))return err('Պրոմո կոդի սահմանաչափը լրացել է։',409);throw e}
 }
 if(existing&&existing.id!==id)await run(env,'UPDATE sessions SET revoked=1 WHERE token_hash=?',existing.token_hash);
 return json({active:true,id,issued_code:issued},200, {'Set-Cookie':cookie(COOKIE,raw,365*86400)});
}
async function adminLogin(req,env,b){
 if(!await limit(req,env,'admin',8))return err('Չափազանց շատ փորձեր։',429);
 if(typeof b.password!=='string'||b.password.length>512||!equal(await sha(b.password),await sha(env.ADMIN_PASSWORD)))return err('Սխալ գաղտնաբառ։',401);
 const token=random(32);await run(env,'DELETE FROM admin_sessions WHERE expires<=?',now());await run(env,'INSERT INTO admin_sessions VALUES (?,?)',await sha(token),now()+8*3600000);
 return json({ok:true},200,{'Set-Cookie':cookie(ADMIN,token,8*3600)});
}
async function createSub(env,b){
 const duration=b.days,max=b.max_sessions??3,kind=b.kind;
 if(!integer(duration,1,3650)||!integer(max,1,10)||!['paid','free'].includes(kind))return err('Սխալ կարգավորումներ։');
 const id=random(12),code=newCode();
 await run(env,'INSERT INTO subscriptions(id,code_hash,kind,duration,max_sessions,created) VALUES (?,?,?,?,?,?)',id,await hashCode(env,code),kind,duration,max,now());
 return json({id,code},201);
}
async function createPromo(env,b){
 const code=codeNorm(b.code),duration=b.days,max=b.max_uses,end=b.redeem_until??null;
 if(!validCode(code)||!integer(duration,1,3650)||!integer(max,1,100000)||(end!==null&&(!Number.isSafeInteger(end)||end<=now())))return err('Պրոմո կոդի սխալ կարգավորումներ։');
 const hash=await hashCode(env,code);
 if(await first(env,'SELECT 1 FROM subscriptions WHERE code_hash=? UNION ALL SELECT 1 FROM promos WHERE code_hash=?',hash,hash))return err('Այս կոդն արդեն գոյություն ունի։',409);
 const id=random(12);try{await run(env,'INSERT INTO promos(id,code_hash,label,duration,max_uses,redeem_until,created) VALUES (?,?,?,?,?,?,?)',id,hash,code,duration,max,end,now())}catch(e){if(String(e).includes('UNIQUE'))return err('Այս կոդն արդեն գոյություն ունի։',409);throw e}
 return json({id,code},201);
}
async function manage(env,b){
 const id=b.id;if(!validId(id))return err('Սխալ ID։');
 const s=await first(env,'SELECT * FROM subscriptions WHERE id=?',id);if(!s)return err('Բաժանորդագրությունը չի գտնվել։',404);
 const act=b.action,t=now();
 if(act==='extend'){
  if(!integer(b.days,1,3650)||s.revoked)return err('Սխալ ժամկետ կամ չեղարկված կոդ։');
  await run(env,'UPDATE subscriptions SET duration=CASE WHEN started IS NULL THEN min(duration+?,3650) ELSE duration END, expires=CASE WHEN started IS NULL THEN NULL ELSE max(expires,?)+?*? END WHERE id=? AND revoked=0',b.days,t,b.days,DAY,id);
 }else if(act==='reset_sessions'){await run(env,'UPDATE sessions SET revoked=1 WHERE sub_id=?',id)}
 else if(act==='revoke'){await env.DB.batch([stmt(env,'UPDATE subscriptions SET revoked=1 WHERE id=?',id),stmt(env,'UPDATE sessions SET revoked=1 WHERE sub_id=?',id)])}
 else if(act==='session_limit'){
  if(!integer(b.max_sessions,1,10))return err('Սխալ սահմանաչափ։');
  const result=await run(env,'UPDATE subscriptions SET max_sessions=? WHERE id=? AND (SELECT count(*) FROM sessions WHERE sub_id=? AND revoked=0)<=?',b.max_sessions,id,id,b.max_sessions);if(!result.meta.changes)return err('Նախ անջատեք ավելորդ սեսիաները։',409);
 }else if(act==='rotate'){
  if(s.revoked)return err('Չեղարկված բաժանորդագրություն։');
  const code=newCode();await env.DB.batch([stmt(env,'UPDATE subscriptions SET code_hash=? WHERE id=?',await hashCode(env,code),id),stmt(env,'UPDATE sessions SET revoked=1 WHERE sub_id=?',id)]);
  return json({ok:true,id,code});
 }else return err('Անհայտ գործողություն։');
 return json({ok:true});
}
async function importData(env,b){
 const i=b.index,files=b.files;
 if(!i||i.kind!=='yo-annual-index'||i.schema!==1||!i.parts||!Array.isArray(i.indexParts)||!i.meta||!files||typeof files!=='object')return err('Անվավեր ինդեքս։');
 const entries=Object.entries(i.parts);
 if(entries.length>90||!entries.length)return err('Ֆայլերի քանակը 1–90 պետք է լինի։');
 const inserts=[],seen=new Set();
 if(!/^[A-Za-z0-9_-]{1,100}$/.test(i.version||''))return err('Սխալ տարբերակ։');
 for(const [key,part] of entries){
  const path=part.url;
  if(typeof path!=='string'||!/^data\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.json$/.test(path)||path==='data/index.json'||seen.has(path))return err('Սխալ կամ կրկնվող ֆայլի ուղի։');
  seen.add(path);
  const body=files[path];
  if(!body||body.key!==key||body.version!==i.version||!['yo-annual-part','yo-annual-search'].includes(body.kind)||!Array.isArray(body.records)||body.records.length!==part.count)return err('Ֆայլի բովանդակությունը չի համապատասխանում ինդեքսին։');
  const raw=JSON.stringify(body);if(enc.encode(raw).length>1000000)return err('Մեկ ֆայլի չափը գերազանցում է 1 ՄԲ-ը։');
  inserts.push(stmt(env,'INSERT INTO calendar_files(path,body) VALUES (?,?)','/'+path,raw));
 }
 if(!i.indexParts.every(k=>Object.hasOwn(i.parts,k)&&files[i.parts[k].url]?.kind==='yo-annual-search'))return err('Որոնման ինդեքսը թերի է։');
 const raw=JSON.stringify(i);if(enc.encode(raw).length>1000000)return err('Ինդեքսը չափազանց մեծ է։');
 await env.DB.batch([stmt(env,'DELETE FROM calendar_files'),stmt(env,'INSERT INTO calendar_files(path,body) VALUES (?,?)','/data/index.json',raw),...inserts]);
 return json({ok:true,count:i.count,files:entries.length+1});
}
async function asset(env,path,req){
 const url=new URL(path,req.url);const response=await env.ASSETS.fetch(new Request(url,{method:'GET'}));
 if(!response.ok)return err('Էջը չի գտնվել։',404);
 const hs=new Headers(response.headers);for(const [k,v] of Object.entries(headers))hs.set(k,v);
 let content=await response.text();
 if(path==='/index.html')content=content.replace('<nav id="nav"></nav>','<nav id="nav"></nav><div style="max-width:1120px;margin:10px auto;padding:0 12px;text-align:right"><a href="/access.html">🔑 Իմ հասանելիությունը</a></div>');
 if(path==='/index.html'){
  content=content.replace('</body>','<script src="/openings.js" defer></script></body>');
  hs.delete('Content-Length');hs.delete('ETag');
 }
 if(path==='/openings.js'||path==='/openings-admin.js')hs.set('Content-Type','application/javascript; charset=utf-8');
 return new Response(content,{status:200,headers:hs});
}
// Only the four already-public visual assets are served without a subscription.
const publicImages=new Map([
 ['/assets/yo-logo.svg','image/svg+xml'],
 ['/assets/yo-author.webp','image/webp'],
 ['/assets/yo-globe.svg','image/svg+xml'],
 ['/assets/yo-plane.svg','image/svg+xml']
]);
async function publicImage(env,path,method,req){
 const mime=publicImages.get(path);
 const r=await env.ASSETS.fetch(new Request(new URL(path,req.url),{method}));
 if(!r.ok)return err('Նկարը չի գտնվել։',404);
 return new Response(method==='HEAD'?null:r.body,{status:r.status,headers:{
  ...headers,'Content-Type':mime,'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'Cache-Control':'public, max-age=3600'
 }});
}
export default {async scheduled(controller,env,ctx){
 if(env.DB)ctx.waitUntil(runScheduledOpenings(env,{json,err,sha,random}));
},async fetch(req,env){
 try{
  const u=new URL(req.url),p=u.pathname,method=req.method;
  if(!env.DB||!env.CODE_SECRET||env.CODE_SECRET.length<32||!env.ADMIN_PASSWORD||env.ADMIN_PASSWORD.length<16)return err('Փորձնական համակարգը դեռ կարգավորված չէ։',503);
  if(!['GET','HEAD','POST'].includes(method))return err('Չթույլատրված գործողություն։',405);
  if(method==='POST'&&(req.headers.get('Origin')!==u.origin||!p.startsWith('/api/')))return err('Չթույլատրված հարցում։',403);
  const openingResponse=await handleOpenings(req,env,{json,err,isAdmin,current,active,mode,readBody,sha,random});
  if(openingResponse)return openingResponse;
  if(method==='GET'||method==='HEAD'){
   if(publicImages.has(p))return publicImage(env,p,method,req);
   if(p==='/access.html'||p==='/admin.html')return asset(env,p,req);
   if(p==='/openings-admin.js')return asset(env,p,req);
   if(p==='/openings.js'){
    const m=await mode(env);
    if(!(await isAdmin(req,env)||m==='free'||m==='locked'&&active(await current(req,env))))return err('Հասանելիությունը փակ է։',403);
    return asset(env,p,req);
   }
   if(p==='/api/status')return status(req,env);
   if(p==='/api/admin/list'){
    if(!await isAdmin(req,env))return err('Մուտքն անհրաժեշտ է։',401);
    const q=u.searchParams.get('q')||'',page=Math.max(0,Math.min(100000,Number(u.searchParams.get('page'))||0));
    const subs=await all(env,'SELECT u.id,u.kind,u.duration,u.max_sessions,u.created,u.started,u.expires,u.revoked,(SELECT count(*) FROM sessions s WHERE s.sub_id=u.id AND s.revoked=0) AS session_count FROM subscriptions u WHERE u.id LIKE ? ORDER BY u.created DESC LIMIT 100 OFFSET ?',q.replace(/[^a-f0-9]/gi,'')+'%',Math.floor(page)*100);
    const promos=await all(env,'SELECT id,label,duration,max_uses,used,redeem_until,revoked,created FROM promos ORDER BY created DESC LIMIT 100');
    return json({subs,promos,mode:await mode(env),page});
   }
   if(p==='/'||p==='/index.html'||p.startsWith('/data/')){
    const m=await mode(env),allowed=await isAdmin(req,env)||m==='free'||m==='locked'&&active(await current(req,env));
    if(!allowed)return p.startsWith('/data/')?err('Հասանելիությունը փակ է։',403):redirect('/access.html');
    if(p==='/'||p==='/index.html')return asset(env,'/index.html',req);
    const f=await first(env,'SELECT body FROM calendar_files WHERE path=?',p);
    return f?new Response(f.body,{headers:{...headers,'Content-Type':'application/json; charset=utf-8'}}):err('Ֆայլը չի գտնվել։',404);
   }
   return err('Էջը չի գտնվել։',404);
  }
  let b;try{b=await readBody(req,p==='/api/admin/import'?8*1024*1024:16384)}catch{return err('Սխալ կամ չափազանց մեծ հարցում։',400)}
  if(p==='/api/activate')return activate(req,env,b);
  if(p==='/api/session/revoke'){
   const s=await current(req,env);if(!s)return err('Մուտքն անհրաժեշտ է։',401);
   if(typeof b.session_id!=='string'||! /^[a-f0-9]{64}$/.test(b.session_id))return err('Սխալ սեսիա։');
   await run(env,'UPDATE sessions SET revoked=1 WHERE token_hash=? AND sub_id=?',b.session_id,s.id);
   return json({ok:true},200,b.session_id===s.token_hash?{'Set-Cookie':cookie(COOKIE,'',0)}:{});
  }
  if(p==='/api/admin/login')return adminLogin(req,env,b);
  if(!p.startsWith('/api/admin/')||!await isAdmin(req,env))return err('Մուտքն անհրաժեշտ է։',401);
  if(p==='/api/admin/logout'){const tok=getCookie(req,ADMIN);await run(env,'DELETE FROM admin_sessions WHERE token_hash=?',await sha(tok));return json({ok:true},200,{'Set-Cookie':cookie(ADMIN,'',0)})}
  if(p==='/api/admin/create')return createSub(env,b);
  if(p==='/api/admin/promo')return createPromo(env,b);
  if(p==='/api/admin/manage')return manage(env,b);
  if(p==='/api/admin/promo/revoke'&&validId(b.id)){await run(env,'UPDATE promos SET revoked=1 WHERE id=?',b.id);return json({ok:true})}
  if(p==='/api/admin/mode'&&['locked','free','maintenance'].includes(b.mode)){await run(env,"UPDATE settings SET value=? WHERE key='mode'",b.mode);return json({ok:true})}
  if(p==='/api/admin/import')return importData(env,b);
  return err('Անհայտ գործողություն։',404);
 }catch(e){console.error('YO access failure',e?.name||'Error');return err('Սերվերի սխալ։ Փորձեք ավելի ուշ։',500)}
}};
