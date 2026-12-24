'use strict';
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {spawn}=require('child_process');
const {DatabaseSync}=require('node:sqlite');
const ROOT=__dirname;
let PORT=Number(process.env.PORT||8080);
if(!Number.isInteger(PORT)||PORT<1||PORT>65535){console.warn(`[config] Invalid PORT "${process.env.PORT}", using 8080.`);PORT=8080;}
const HOST=process.env.HOST||'0.0.0.0';
const DB_PATH=process.env.DB_PATH||path.join(ROOT,'db','app.db');
const CATALOG_DIR=process.env.CATALOG_DIR||path.join(ROOT,'data');
const PUBLIC_BASE_URL=(process.env.PUBLIC_BASE_URL||'').replace(/\/$/,'');
fs.mkdirSync(path.dirname(DB_PATH),{recursive:true});
const db=new DatabaseSync(DB_PATH);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,mobile TEXT UNIQUE NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'user',must_change_password INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,last_login_at TEXT);
CREATE TABLE IF NOT EXISTS subscriptions(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,status TEXT NOT NULL DEFAULT 'pending',expires_at TEXT,stream_limit INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tokens(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,token TEXT NOT NULL UNIQUE,enabled INTEGER NOT NULL DEFAULT 0,last_used_at TEXT,last_ip TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires_at TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stream_sessions(id TEXT PRIMARY KEY,user_id INTEGER,title TEXT,ip TEXT,started_at TEXT NOT NULL,ended_at TEXT,bytes INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS admin_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,admin_id INTEGER,action TEXT NOT NULL,details TEXT,created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_stream_active ON stream_sessions(user_id,ended_at);
`);
const now=()=>new Date().toISOString();
const sha=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
const rand=(n=32)=>crypto.randomBytes(n).toString('base64url');
function hashPassword(pw){const salt=rand(16);const hash=crypto.scryptSync(pw,salt,64).toString('hex');return `scrypt:${salt}:${hash}`;}
function verifyPassword(pw,stored){try{const[,salt,hash]=stored.split(':');const got=crypto.scryptSync(pw,salt,64);return crypto.timingSafeEqual(got,Buffer.from(hash,'hex'));}catch{return false;}}
function setting(k,v){if(v===undefined){const r=db.prepare('SELECT value FROM settings WHERE key=?').get(k);return r?.value;}db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k,String(v));return v;}
if(!setting('admin_playlist_token'))setting('admin_playlist_token',rand(36));
if(!setting('session_secret'))setting('session_secret',rand(48));
function seedAdmin(){
 const mobile=process.env.ADMIN_USERNAME||'admin';const pw=process.env.ADMIN_PASSWORD||'admin12345';
 let u=db.prepare('SELECT * FROM users WHERE mobile=?').get(mobile);
 if(!u){const info=db.prepare('INSERT INTO users(name,mobile,password_hash,role,must_change_password,created_at) VALUES(?,?,?,?,?,?)').run('Administrator',mobile,hashPassword(pw),'admin',process.env.ADMIN_PASSWORD?0:1,now());
  u=db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid);
  db.prepare('INSERT INTO subscriptions(user_id,status,expires_at,stream_limit,updated_at) VALUES(?,?,?,?,?)').run(u.id,'active','2099-12-31T00:00:00.000Z',99,now());
  db.prepare('INSERT INTO tokens(user_id,token,enabled,created_at,updated_at) VALUES(?,?,?,?,?)').run(u.id,rand(36),1,now(),now());
  console.log(`[seed] Admin account created: ${mobile}${process.env.ADMIN_PASSWORD?'':' / admin12345 (password change required)'}`);
 }
}
seedAdmin();
// No stream can be active before this process starts listening, so any
// open stream_sessions row is left over from a previous run (for example
// Ctrl+C in VS Code). Close them, otherwise they count against the
// concurrent stream limit for up to 6 hours after a restart.
const staleStreams=db.prepare('UPDATE stream_sessions SET ended_at=? WHERE ended_at IS NULL').run(now());
if(staleStreams.changes)console.log(`[streams] Closed ${staleStreams.changes} stale stream session(s) from a previous run.`);
// ---------- Catalog ----------
let catalog={meta:null,categories:[],items:[],groups:[],byId:new Map(),groupByItemId:new Map(),files:new Map(),hosts:new Set(),loadedAt:null};
// DhakaFlix often holds the same title several times: a 720p upload, a
// later 1080p re-upload (sometimes with a numeric prefix like
// "40 - Title"), an IMDb Top-250 copy, and so on. Group those entries
// into one title at load time so every list shows a single card, while
// each version stays playable from the detail page. Grouping here (not
// in the crawler) means existing catalogs benefit immediately.
const displayTitle=t=>String(t||'').replace(/^\s*\d+\s*-\s*/,'').trim();
const normTitle=t=>displayTitle(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ');
const kindOf=item=>(item.k==='s'||item.kind==='series')?'series':'movie';
const RES_RANK={'2160p':50,'4k':50,'1080p':40,'720p':30,'480p':20,'360p':10};
function qualityRank(item){
 const tags=(item.q||[]).map(x=>String(x).toLowerCase());
 let rank=0;for(const t of tags)rank=Math.max(rank,RES_RANK[t]||0);
 // CAM/TC is a small penalty, not a veto: a 1080p CAM still beats a
 // clean 720p, but loses to a clean 1080p.
 if(tags.some(t=>t.includes('cam')||t==='tc'))rank-=5;
 return rank;
}
const itemSize=item=>(item.f||[]).reduce((a,f)=>a+Number(f[1]||0),0);
function compareVersions(a,b){
 // Canonical version: poster first, then quality, then newest, then size.
 return (b.p?1:0)-(a.p?1:0)||qualityRank(b)-qualityRank(a)||(b.ts||0)-(a.ts||0)||itemSize(b)-itemSize(a)||a.id.localeCompare(b.id);
}
function buildGroups(items,categories){
 const byKey=new Map();
 for(const item of items){
  const key=`${normTitle(item.t)}|${item.y||''}|${kindOf(item)}`;
  if(!byKey.has(key))byKey.set(key,[]);
  byKey.get(key).push(item);
 }
 const groups=[],groupByItemId=new Map();
 for(const [key,versions] of byKey){
  const sorted=versions.slice().sort(compareVersions);
  const canonical=sorted[0];
  const qualities=[...new Set(sorted.flatMap(v=>(v.q||[]).filter(q=>RES_RANK[String(q).toLowerCase()])))]
   .sort((a,b)=>(RES_RANK[String(b).toLowerCase()]||0)-(RES_RANK[String(a).toLowerCase()]||0));
  const group={key,canonical,versions:sorted,kind:kindOf(canonical),
   categories:new Set(sorted.map(v=>v.catId)),qualities,
   added:Math.max(0,...sorted.map(v=>v.ts||0)),
   rank:Math.min(...sorted.map(v=>v.r||9999)),
   posterItem:sorted.find(v=>v.p)||null};
  if(group.rank>=9999)group.rank=null;
  groups.push(group);
  for(const v of sorted)groupByItemId.set(v.id,group);
 }
 // Category counts shown to users are grouped titles, not raw entries.
 for(const cat of categories){
  cat.rawCount=items.filter(i=>i.catId===cat.id).length;
  cat.count=groups.filter(g=>g.categories.has(cat.id)).length;
 }
 return {groups,groupByItemId};
}
function loadCatalog(){
 const meta=JSON.parse(fs.readFileSync(path.join(CATALOG_DIR,'meta.json'),'utf8'));
 const items=[],byId=new Map(),files=new Map(),hosts=new Set();
 for(const cat of meta.categories){
  const file=path.join(CATALOG_DIR,`${cat.id}.json`);if(!fs.existsSync(file))continue;
  const data=JSON.parse(fs.readFileSync(file,'utf8'));hosts.add(data.host);
  data.movies.forEach((m,index)=>{
   const id=`${cat.id}:${index}`;const item={...m,id,catId:cat.id,catName:cat.shortName||cat.name||cat.id,kind:data.kind,host:data.host,base:data.base};
   items.push(item);byId.set(id,item);
   (m.f||[]).forEach((f,fi)=>{const fid=`m:${cat.id}:${index}:${fi}`;files.set(fid,{id:fid,itemId:id,title:`${displayTitle(m.t)} (${m.y||''})`.trim(),name:decodeSafe(f[0].split('/').pop()),size:Number(f[1]||0),url:data.host+data.base+f[0]});});
  });
 }
 const {groups,groupByItemId}=buildGroups(items,meta.categories);
 catalog={meta,categories:meta.categories,items,groups,byId,groupByItemId,files,hosts,loadedAt:now(),epCache:new Map()};
 console.log(`[catalog] ${groups.length} titles (${items.length} entries grouped), ${files.size} movie files, hosts: ${[...hosts].join(', ')}`);
}
function decodeSafe(s){try{return decodeURIComponent(s);}catch{return s;}}
// If CATALOG_DIR is an empty Docker volume, seed it from the catalog baked
// into the image (data-seed) so first run works before the first crawl.
if(!fs.existsSync(path.join(CATALOG_DIR,'meta.json'))){
 const seed=path.join(ROOT,'data-seed');
 if(fs.existsSync(path.join(seed,'meta.json'))){
  fs.mkdirSync(CATALOG_DIR,{recursive:true});
  fs.cpSync(seed,CATALOG_DIR,{recursive:true});
  console.log('[catalog] Seeded catalog directory from bundled data.');
 }
}
loadCatalog();
// ---------- Catalog auto-refresh ----------
// Periodically re-crawl DhakaFlix (update-catalog.py + index-episodes.py)
// into a staging folder; only a fully successful crawl replaces the live
// JSON and reloads, so a failed crawl keeps serving the old catalog.
const REFRESH_HOURS=Number(process.env.CATALOG_REFRESH_HOURS??6);
const refreshState={running:false,lastStartedAt:null,lastFinishedAt:null,lastResult:null,lastError:null,intervalHours:REFRESH_HOURS};
function catalogAgeMs(){
 const t=Date.parse(String(catalog.meta?.generatedAt||'').replace(' UTC','Z').replace(' ','T'));
 return Number.isFinite(t)?Date.now()-t:Infinity;
}
const REFRESH_TIMEOUT_MS=Number(process.env.CATALOG_REFRESH_TIMEOUT_MS||90*60*1000);
function runScript(python,script,env){
 return new Promise((resolve,reject)=>{
  const child=spawn(python,[path.join(ROOT,script)],{cwd:ROOT,env:{...process.env,PYTHONIOENCODING:'utf-8',PYTHONUTF8:'1',...env}});
  let tail='',settled=false;
  const keep=d=>{tail=(tail+String(d)).slice(-4000);};
  const timer=setTimeout(()=>{
   if(settled)return;settled=true;
   console.error(`[catalog-refresh] ${script} exceeded ${Math.round(REFRESH_TIMEOUT_MS/60000)} minutes; stopping it and keeping the previous catalog.`);
   try{child.kill('SIGTERM');}catch{}
   setTimeout(()=>{try{child.kill('SIGKILL');}catch{}},5000).unref?.();
   reject(new Error(`${script} timed out after ${Math.round(REFRESH_TIMEOUT_MS/60000)} minutes.`));
  },REFRESH_TIMEOUT_MS);
  timer.unref?.();
  child.stdout.on('data',d=>{keep(d);process.stdout.write(`[catalog-refresh] ${d}`);});
  child.stderr.on('data',d=>{keep(d);process.stderr.write(`[catalog-refresh] ${d}`);});
  child.on('error',e=>{if(!settled){settled=true;clearTimeout(timer);reject(e);}});
  child.on('close',code=>{if(settled)return;settled=true;clearTimeout(timer);code===0?resolve(tail):reject(new Error(`${script} exited with code ${code}: ${tail.slice(-500)}`));});
 });
}
// On Windows, "python3" is often only the Microsoft Store stub: it exists
// but exits non-zero, so an ENOENT-only fallback never reaches a working
// "python". Probe each candidate with --version first (cheap, local) and
// use the first one that really is Python 3.
function probePython(candidate){
 return new Promise(resolve=>{
  let out='',done=false;
  const finish=v=>{if(!done){done=true;resolve(v);}};
  let child;
  try{child=spawn(candidate,['--version'],{cwd:ROOT});}catch{return finish(false);}
  const timer=setTimeout(()=>{try{child.kill('SIGKILL');}catch{}finish(false);},5000);timer.unref?.();
  child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>out+=d);
  child.on('error',()=>{clearTimeout(timer);finish(false);});
  child.on('close',code=>{clearTimeout(timer);finish(code===0&&/Python 3\./.test(out));});
 });
}
async function findPython(){
 const candidates=process.env.CATALOG_PYTHON?[process.env.CATALOG_PYTHON]:['python3','python'];
 for(const cand of candidates)if(await probePython(cand))return cand;
 return null;
}
// A crawl that "succeeds" but returns far fewer titles than the live
// catalog is almost certainly a partial crawl (a DhakaFlix host or some
// folders failed mid-run). Reject it and keep the previous catalog.
// Set CATALOG_ALLOW_SHRINK=1 only for a genuine large removal upstream.
function validateStaging(staging){
 const meta=JSON.parse(fs.readFileSync(path.join(staging,'meta.json'),'utf8'));
 if(!Array.isArray(meta.categories)||!meta.categories.length)throw new Error('Crawler meta.json has no categories; keeping previous catalog.');
 const counts={};let total=0;
 for(const cat of meta.categories){
  const file=path.join(staging,`${cat.id}.json`);
  if(!fs.existsSync(file))throw new Error(`Crawler output is missing ${cat.id}.json; keeping previous catalog.`);
  const data=JSON.parse(fs.readFileSync(file,'utf8'));
  if(!Array.isArray(data.movies))throw new Error(`Crawler output ${cat.id}.json is invalid; keeping previous catalog.`);
  counts[cat.id]=data.movies.length;total+=data.movies.length;
 }
 if(!total)throw new Error('Crawler returned an empty catalog; keeping previous catalog.');
 if(process.env.CATALOG_ALLOW_SHRINK!=='1'&&catalog.items.length>=20){
  const oldCounts={};for(const i of catalog.items)oldCounts[i.catId]=(oldCounts[i.catId]||0)+1;
  const shrunk=Object.entries(oldCounts).filter(([id,n])=>n>=20&&(counts[id]||0)<n*0.85).map(([id,n])=>`${id} ${n} -> ${counts[id]||0}`);
  if(total<catalog.items.length*0.9||shrunk.length)
   throw new Error(`Crawler returned a much smaller catalog (${catalog.items.length} -> ${total} titles${shrunk.length?'; '+shrunk.join(', '):''}); this looks like a partial crawl, so the previous catalog was kept. If DhakaFlix genuinely removed these titles, restart with CATALOG_ALLOW_SHRINK=1 and refresh again.`);
 }
 return total;
}
function copyAtomic(src,dest){
 const tmp=`${dest}.tmp-${process.pid}`;
 fs.copyFileSync(src,tmp);fs.renameSync(tmp,dest);
}
async function runCatalogRefresh(reason){
 if(refreshState.running)return {alreadyRunning:true};
 refreshState.running=true;refreshState.lastStartedAt=now();refreshState.lastError=null;
 try{setting('catalog_last_refresh_attempt',refreshState.lastStartedAt);}catch{}
 const staging=path.join(CATALOG_DIR,'.refresh-tmp');
 console.log(`[catalog-refresh] Starting (${reason}). Current catalog: ${catalog.items.length} titles generated ${catalog.meta?.generatedAt||'unknown'}.`);
 try{
  fs.rmSync(staging,{recursive:true,force:true});fs.mkdirSync(path.join(staging,'eps'),{recursive:true});
  // Episode indexer reads the freshly crawled series JSON from staging and
  // writes eps/ there; seed staging eps with current shards so a partial
  // episode index never loses existing episode data.
  const epsDir=path.join(CATALOG_DIR,'eps');
  if(fs.existsSync(epsDir))fs.cpSync(epsDir,path.join(staging,'eps'),{recursive:true});
  const env={CATALOG_DIR:staging};
  const python=await findPython();
  if(!python)throw new Error('Python 3 was not found (tried python3 and python). Install Python 3, make sure "python --version" works in a terminal, or set CATALOG_PYTHON to the Python executable path. The bundled catalog keeps serving.');
  await runScript(python,'update-catalog.py',env);
  await runScript(python,'index-episodes.py',env);
  if(!fs.existsSync(path.join(staging,'meta.json')))throw new Error('Crawler finished without meta.json; keeping old catalog.');
  validateStaging(staging);
  for(const name of fs.readdirSync(staging)){
   const src=path.join(staging,name);
   if(fs.statSync(src).isDirectory()){
    if(name==='eps'){fs.mkdirSync(path.join(CATALOG_DIR,'eps'),{recursive:true});
     for(const shard of fs.readdirSync(src))copyAtomic(path.join(src,shard),path.join(CATALOG_DIR,'eps',shard));}
   }
   else copyAtomic(src,path.join(CATALOG_DIR,name));
  }
  loadCatalog();
  refreshState.lastResult=`OK: ${catalog.groups.length} titles (${catalog.items.length} entries)`;
  console.log(`[catalog-refresh] Finished. Catalog now has ${catalog.items.length} titles (generated ${catalog.meta?.generatedAt}).`);
  return {ok:true,titles:catalog.groups.length,entries:catalog.items.length};
 }catch(e){
  refreshState.lastResult='Failed';refreshState.lastError=String(e.message||e);
  console.error(`[catalog-refresh] Failed, keeping previous catalog (${catalog.items.length} titles): ${refreshState.lastError}`);
  return {ok:false,error:refreshState.lastError};
 }finally{
  refreshState.running=false;refreshState.lastFinishedAt=now();
  try{fs.rmSync(staging,{recursive:true,force:true});}catch{}
 }
}
function scheduleCatalogRefresh(){
 if(!(REFRESH_HOURS>0)){console.log('[catalog-refresh] Disabled (CATALOG_REFRESH_HOURS=0).');return;}
 const intervalMs=REFRESH_HOURS*3600e3;
 const stale=catalogAgeMs()>intervalMs;
 console.log(`[catalog-refresh] Auto-refresh every ${REFRESH_HOURS}h. Catalog age ${Number.isFinite(catalogAgeMs())?Math.round(catalogAgeMs()/3600e3*10)/10+'h':'unknown'}${stale?' (stale, refreshing shortly)':''}.`);
 if(process.env.CATALOG_REFRESH_ON_START==='1'||stale){
  // The bundled catalog is stale on first install, so a startup crawl is
  // wanted once. But if it fails (Python missing, DhakaFlix unreachable),
  // restarting repeatedly while testing must not re-run a full crawl
  // every time: auto-retry at most once an hour. The admin
  // "Refresh Catalog Now" button always runs immediately.
  const lastAttempt=Date.parse(setting('catalog_last_refresh_attempt')||'');
  const throttleMs=Math.min(intervalMs,3600e3);
  if(process.env.CATALOG_REFRESH_ON_START!=='1'&&Number.isFinite(lastAttempt)&&Date.now()-lastAttempt<throttleMs){
   console.log(`[catalog-refresh] Catalog is stale but a refresh was already attempted ${Math.max(1,Math.round((Date.now()-lastAttempt)/60000))} minute(s) ago; not auto-retrying on startup. Use Admin Panel -> Refresh Catalog Now to run it immediately.`);
  }else{
   setTimeout(()=>runCatalogRefresh('startup'),15000).unref?.();
  }
 }
 setInterval(()=>runCatalogRefresh('schedule'),intervalMs).unref?.();
}
scheduleCatalogRefresh();
function episodesFor(item){
 if(item.kind!=='series'&&item.k!=='s')return {};
 const shard=(item.t.trim()[0]||'0').toLowerCase();const key=`${item.catId}_${/[a-z]/.test(shard)?shard:'0'}`;
 if(!catalog.epCache.has(key)){
  const file=path.join(CATALOG_DIR,'eps',`${key}.json`);
  catalog.epCache.set(key,fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{});
 }
 return catalog.epCache.get(key)[item.d]||{};
}
function episodeFile(fid){
 const parts=fid.split(':');if(parts[0]!=='e'||parts.length<5)return null;
 const catId=parts[1],index=Number(parts[2]),seasonIndex=Number(parts[3]),epIndex=Number(parts[4]);
 const item=catalog.byId.get(`${catId}:${index}`);if(!item)return null;
 const eps=episodesFor(item);const season=Object.keys(eps)[seasonIndex];if(!season)return null;
 const ep=(eps[season]||[])[epIndex];if(!ep)return null;
 const showBase=item.host+item.base+item.d;
 return {id:fid,itemId:item.id,title:`${item.t} - ${season} - ${decodeSafe(ep[0].split('/').pop())}`,name:decodeSafe(ep[0].split('/').pop()),size:Number(ep[1]||0),url:showBase+ep[0]};
}
function resolveFile(fid){return catalog.files.get(fid)||episodeFile(fid);}
function groupSummary(group){
 const item=group.canonical;
 return {id:item.id,title:displayTitle(item.t),year:item.y||'',category:item.catId,categoryName:item.catName,
  kind:group.kind,tags:item.q||[],size:item.f?.[0]?.[1]||0,fileCount:(item.f||[]).length,
  seasonCount:Math.max(0,...group.versions.map(v=>(v.s||[]).length)),
  poster:group.posterItem?`/poster/${encodeURIComponent(group.posterItem.id)}`:'',
  added:group.added,rank:group.rank,
  versionCount:group.versions.length,qualities:group.qualities,
  categories:[...group.categories]};
}
function itemSummary(item){
 const group=catalog.groupByItemId.get(item.id);
 return group?groupSummary(group):{id:item.id,title:displayTitle(item.t),year:item.y||'',category:item.catId,categoryName:item.catName,kind:kindOf(item),tags:item.q||[],size:item.f?.[0]?.[1]||0,fileCount:(item.f||[]).length,seasonCount:(item.s||[]).length,poster:item.p?`/poster/${encodeURIComponent(item.id)}`:'',added:item.ts||0,rank:item.r||null,versionCount:1,qualities:[],categories:[item.catId]};
}
function versionSummary(item,group){
 return {id:item.id,title:displayTitle(item.t),year:item.y||'',category:item.catId,categoryName:item.catName,
  kind:kindOf(item),tags:item.q||[],size:itemSize(item),fileCount:(item.f||[]).length,
  seasonCount:(item.s||[]).length,added:item.ts||0,
  poster:item.p?`/poster/${encodeURIComponent(item.id)}`:'',
  isCanonical:group?item.id===group.canonical.id:false};
}
// ---------- HTTP helpers ----------
function send(res,status,body,type='application/json; charset=utf-8',headers={}){
 const data=Buffer.isBuffer(body)||typeof body==='string'?body:JSON.stringify(body);
 res.writeHead(status,{'Content-Type':type,'Content-Length':Buffer.byteLength(data),'X-Content-Type-Options':'nosniff',...headers});res.end(data);
}
const json=(res,status,obj,headers)=>send(res,status,obj,'application/json; charset=utf-8',headers);
function readBody(req){return new Promise((resolve,reject)=>{let size=0;const chunks=[];req.on('data',c=>{size+=c.length;if(size>1024*1024){reject(new Error('Body too large'));req.destroy();}else chunks.push(c);});req.on('end',()=>{const raw=Buffer.concat(chunks).toString();if(!raw)return resolve({});try{resolve(JSON.parse(raw));}catch{resolve(Object.fromEntries(new URLSearchParams(raw)));}});req.on('error',reject);});}
function cookies(req){const out={};for(const part of (req.headers.cookie||'').split(';')){const i=part.indexOf('=');if(i>0)out[part.slice(0,i).trim()]=decodeURIComponent(part.slice(i+1).trim());}return out;}
function clientIp(req){if(process.env.TRUST_PROXY==='1'&&req.headers['x-forwarded-for'])return String(req.headers['x-forwarded-for']).split(',')[0].trim();return req.socket.remoteAddress||'';}
function baseUrl(req){return PUBLIC_BASE_URL||`${req.headers['x-forwarded-proto']||'http'}://${req.headers.host}`;}
function currentUser(req){
 const token=cookies(req).dfh_session;if(!token)return null;
 const row=db.prepare(`SELECT u.*,s.status sub_status,s.expires_at,s.stream_limit,t.token,t.enabled token_enabled
  FROM sessions ss JOIN users u ON u.id=ss.user_id LEFT JOIN subscriptions s ON s.user_id=u.id LEFT JOIN tokens t ON t.user_id=u.id
  WHERE ss.token_hash=? AND ss.expires_at>?`).get(sha(token),now());
 return row||null;
}
function publicUser(u){
 if(!u)return null;const active=!u.must_change_password&&(u.role==='admin'||(u.sub_status==='active'&&(!u.expires_at||u.expires_at>now())));
 return {id:u.id,name:u.name,mobile:u.mobile,role:u.role,mustChangePassword:!!u.must_change_password,remoteActive:active,subscriptionStatus:u.role==='admin'?'active':(u.sub_status||'pending'),expiresAt:u.expires_at||null,streamLimit:u.stream_limit||1,tokenEnabled:!!u.token_enabled,token:active&&u.token_enabled?u.token:null};
}
function requireUser(req,res){const u=currentUser(req);if(!u){json(res,401,{error:'Please sign in to continue.'});return null;}return u;}
function requireAdmin(req,res){const u=requireUser(req,res);if(!u)return null;if(u.role!=='admin'){json(res,403,{error:'Administrator access is required.'});return null;}if(u.must_change_password){json(res,403,{error:'Please change the default administrator password first.',mustChangePassword:true});return null;}return u;}
function logAdmin(admin,action,details=''){db.prepare('INSERT INTO admin_logs(admin_id,action,details,created_at) VALUES(?,?,?,?)').run(admin?.id||null,action,details,now());}
function userByToken(token){
 if(!token)return null;
 return db.prepare(`SELECT u.*,s.status sub_status,s.expires_at,s.stream_limit,t.token,t.enabled token_enabled
 FROM tokens t JOIN users u ON u.id=t.user_id LEFT JOIN subscriptions s ON s.user_id=u.id WHERE t.token=?`).get(token);
}
function remoteAllowed(u){
 if(!u||u.must_change_password)return false;
 // A disabled token stops remote access for every account, admin included.
 if(!u.token_enabled)return false;
 return u.role==='admin'||(u.sub_status==='active'&&(!u.expires_at||u.expires_at>now()));
}
const activeStreams=new Map(); // sessionId -> {res,userId}
function cleanupStreams(){db.prepare("UPDATE stream_sessions SET ended_at=? WHERE ended_at IS NULL AND started_at<?").run(now(),new Date(Date.now()-6*3600e3).toISOString());}
function playlistText(entries){return '#EXTM3U\n'+entries.map(e=>`#EXTINF:-1 group-title="${String(e.group||'Dhaka Flix Hub').replace(/"/g,'')}",${String(e.title).replace(/\n/g,' ')}\n${e.url}`).join('\n')+'\n';}
function sendPlaylist(res,name,entries){send(res,200,playlistText(entries),'audio/x-mpegurl; charset=utf-8',{'Content-Disposition':`attachment; filename="${name.replace(/[^a-z0-9._-]+/gi,'-')}"`,'Cache-Control':'no-store'});}
function streamUrl(req,file,token){return `${baseUrl(req)}/stream/${encodeURIComponent(file.id)}?token=${encodeURIComponent(token)}`;}
function singleEntries(req,item,mode,token,seasonName){
 const entries=[];
 if(item.k==='s'||item.kind==='series'){
  const eps=episodesFor(item);const seasons=Object.keys(eps).filter(s=>!seasonName||s===seasonName);
  for(const season of seasons){const si=Object.keys(eps).indexOf(season);(eps[season]||[]).forEach((ep,ei)=>{
   const fid=`e:${item.catId}:${item.id.split(':')[1]}:${si}:${ei}`;const file=episodeFile(fid);if(!file)return;
   entries.push({title:file.title,group:item.catName,url:mode==='local'?file.url:streamUrl(req,file,token)});
  });}
 }else{
  (item.f||[]).forEach((f,fi)=>{const file=catalog.files.get(`m:${item.catId}:${item.id.split(':')[1]}:${fi}`);if(file)entries.push({title:file.title,group:item.catName,url:mode==='local'?file.url:streamUrl(req,file,token)});});
 }
 return entries;
}
async function proxyFile(req,res,file,user,download=false){
 cleanupStreams();
 const limit=user?.stream_limit||1;
 const active=db.prepare('SELECT COUNT(*) c FROM stream_sessions WHERE user_id=? AND ended_at IS NULL').get(user.id).c;
 if(active>=limit){json(res,429,{error:`Stream limit reached (${limit}). Stop another stream and try again.`});return;}
 const sessionId=crypto.randomUUID();
 db.prepare('INSERT INTO stream_sessions(id,user_id,title,ip,started_at) VALUES(?,?,?,?,?)').run(sessionId,user.id,file.title,clientIp(req),now());
 db.prepare('UPDATE tokens SET last_used_at=?,last_ip=? WHERE user_id=?').run(now(),clientIp(req),user.id);
 const headers={};if(req.headers.range)headers.Range=req.headers.range;
 let upstream;
 try{upstream=await fetch(file.url,{headers,redirect:'follow'});}
 catch(e){db.prepare('UPDATE stream_sessions SET ended_at=? WHERE id=?').run(now(),sessionId);json(res,502,{error:'The source server could not be reached.'});return;}
 const outHeaders={'Accept-Ranges':'bytes','Cache-Control':'no-store'};
 for(const h of ['content-type','content-length','content-range','etag','last-modified'])if(upstream.headers.get(h))outHeaders[h]=upstream.headers.get(h);
 if(download)outHeaders['Content-Disposition']=`attachment; filename="${file.name.replace(/"/g,'')}"`;
 res.writeHead(upstream.status,outHeaders);
 activeStreams.set(sessionId,{res,userId:user.id});
 let bytes=0,finished=false;const reader=upstream.body?.getReader();
 const finish=()=>{if(finished)return;finished=true;activeStreams.delete(sessionId);try{db.prepare('UPDATE stream_sessions SET ended_at=?,bytes=? WHERE id=?').run(now(),bytes,sessionId);}catch{}};
 res.on('close',()=>{try{reader?.cancel();}catch{}finish();});
 if(!reader){res.end();finish();return;}
 try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(!res.write(Buffer.from(value)))await new Promise(r=>res.once('drain',r));}}
 catch{}finally{try{res.end();}catch{}finish();}
}
// ---------- Routes ----------
const MIME={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon'};
const server=http.createServer(async(req,res)=>{
 try{
 const url=new URL(req.url,baseUrl(req));const p=url.pathname;
 if(p==='/health')return json(res,200,{ok:true,catalogTitles:catalog.groups.length,catalogEntries:catalog.items.length,loadedAt:catalog.loadedAt,catalogGeneratedAt:catalog.meta?.generatedAt||null,catalogRefresh:{...refreshState}});
 if(p==='/api/config')return json(res,200,{hosts:[...catalog.hosts],categories:catalog.categories,totalTitles:catalog.groups.length,totalEntries:catalog.items.length,generatedAt:catalog.meta.generatedAt});
 if(p==='/api/me'){const u=currentUser(req);return json(res,200,{user:publicUser(u)});}
 if(p==='/api/register'&&req.method==='POST'){
  const b=await readBody(req);const name=String(b.name||'').trim(),mobile=String(b.mobile||'').trim(),password=String(b.password||'');
  if(name.length<2||mobile.length<5||password.length<6)return json(res,400,{error:'Please provide your name, mobile number, and a password of at least 6 characters.'});
  if(db.prepare('SELECT id FROM users WHERE mobile=?').get(mobile))return json(res,409,{error:'An account with this mobile number already exists.'});
  const info=db.prepare('INSERT INTO users(name,mobile,password_hash,role,created_at) VALUES(?,?,?,?,?)').run(name,mobile,hashPassword(password),'user',now());
  const id=info.lastInsertRowid;
  db.prepare('INSERT INTO subscriptions(user_id,status,stream_limit,updated_at) VALUES(?,?,?,?)').run(id,'pending',1,now());
  db.prepare('INSERT INTO tokens(user_id,token,enabled,created_at,updated_at) VALUES(?,?,?,?,?)').run(id,rand(36),0,now(),now());
  return json(res,201,{ok:true,message:'Account created. You can now sign in.'});
 }
 if(p==='/api/login'&&req.method==='POST'){
  const b=await readBody(req);const u=db.prepare('SELECT * FROM users WHERE mobile=?').get(String(b.mobile||'').trim());
  if(!u||!verifyPassword(String(b.password||''),u.password_hash))return json(res,401,{error:'Invalid mobile number or password.'});
  const token=rand(40);db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)').run(sha(token),u.id,new Date(Date.now()+30*86400e3).toISOString(),now());
  db.prepare('UPDATE users SET last_login_at=? WHERE id=?').run(now(),u.id);
  const full=currentUser({headers:{cookie:`dfh_session=${token}`}});
  return json(res,200,{user:publicUser(full)},{'Set-Cookie':`dfh_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30*86400}${PUBLIC_BASE_URL.startsWith('https:')?'; Secure':''}`});
 }
 if(p==='/api/logout'&&req.method==='POST'){const t=cookies(req).dfh_session;if(t)db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(t));return json(res,200,{ok:true},{'Set-Cookie':'dfh_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0'});}
 if(p==='/api/change-password'&&req.method==='POST'){
  const u=requireUser(req,res);if(!u)return;const b=await readBody(req);
  if(!verifyPassword(String(b.currentPassword||''),u.password_hash))return json(res,400,{error:'Current password is incorrect.'});
  if(String(b.newPassword||'').length<8)return json(res,400,{error:'New password must be at least 8 characters.'});
  db.prepare('UPDATE users SET password_hash=?,must_change_password=0 WHERE id=?').run(hashPassword(String(b.newPassword)),u.id);
  return json(res,200,{ok:true});
 }
 if(p==='/api/home'){
  const byRecent=(a,b)=>b.added-a.added;
  const rail=(id,title,groups,href)=>({id,title,href,items:groups.slice(0,15).map(groupSummary)});
  const sorted=catalog.groups.slice().sort(byRecent);
  const categories=catalog.categories.map(c=>({id:c.id,name:c.name||c.shortName||c.id,shortName:c.shortName||c.name||c.id,kind:c.kind||'movie',count:c.count||0}));
  const rails=[
   rail('latest','Latest Additions',sorted,'#/movies'),
   rail('latest-movies','Latest Movies',sorted.filter(g=>g.kind!=='series'),'#/movies'),
   rail('latest-series','Latest Series',sorted.filter(g=>g.kind==='series'),'#/series'),
   ...catalog.categories.map(c=>{
    const groups=catalog.groups.filter(g=>g.categories.has(c.id));
    const ordered=c.id==='imdb-top-250'?groups.slice().sort((a,b)=>(a.rank||9999)-(b.rank||9999)):groups.slice().sort(byRecent);
    return rail(c.id,c.name||c.shortName||c.id,ordered,`#/category/${c.id}`);
   }),
  ].filter(r=>r.items.length);
  const hero=sorted.filter(g=>g.posterItem).slice(0,6).map(groupSummary);
  return json(res,200,{total:catalog.groups.length,totalEntries:catalog.items.length,movieTitles:catalog.groups.filter(g=>g.kind!=='series').length,seriesTitles:catalog.groups.filter(g=>g.kind==='series').length,generatedAt:catalog.meta?.generatedAt||null,categories,hero,rails});
 }
 if(p==='/api/catalog'){
  const cat=url.searchParams.get('category')||'',kind=url.searchParams.get('kind')||'',q=(url.searchParams.get('q')||'').toLowerCase(),page=Math.max(1,Number(url.searchParams.get('page')||1)),limit=Math.min(120,Math.max(1,Number(url.searchParams.get('limit')||48)));
  const qNorm=normTitle(q);
  let list=catalog.groups.filter(g=>(!cat||g.categories.has(cat))&&(!kind||g.kind===kind)&&
   (!q||g.versions.some(i=>`${i.t} ${i.y||''} ${i.n||''}`.toLowerCase().includes(q)||
    (qNorm&&normTitle(`${i.t} ${i.n||''}`).includes(qNorm)))));
  if(url.searchParams.get('sort')==='recent')list=list.slice().sort((a,b)=>b.added-a.added);
  const total=list.length;list=list.slice((page-1)*limit,page*limit);
  return json(res,200,{items:list.map(groupSummary),total,page,limit,pages:Math.ceil(total/limit)});
 }
 if(p.startsWith('/api/item/')){
  const found=catalog.byId.get(decodeURIComponent(p.slice(10)));if(!found)return json(res,404,{error:'Title not found.'});
  const group=catalog.groupByItemId.get(found.id);
  const item=group?group.canonical:found;
  const detail={...itemSummary(item),rawName:item.n||item.t,files:(item.f||[]).map((f,fi)=>{const file=catalog.files.get(`m:${item.catId}:${item.id.split(':')[1]}:${fi}`);return {id:file.id,name:file.name,size:file.size};}),seasons:{},
   versions:group?group.versions.map(v=>versionSummary(v,group)):[versionSummary(item,null)]};
  const eps=episodesFor(item);for(const [season,list] of Object.entries(eps)){const si=Object.keys(eps).indexOf(season);detail.seasons[season]=list.map((ep,ei)=>({id:`e:${item.catId}:${item.id.split(':')[1]}:${si}:${ei}`,name:decodeSafe(ep[0].split('/').pop()),size:Number(ep[1]||0)}));}
  return json(res,200,{item:detail});
 }
 if(p.startsWith('/poster/')){
  const item=catalog.byId.get(decodeURIComponent(p.slice(8)));if(!item?.p)return send(res,404,'Not found','text/plain');
  try{const up=await fetch(item.host+item.base+item.p,{signal:AbortSignal.timeout(5000)});if(!up.ok)throw 0;const buf=Buffer.from(await up.arrayBuffer());
   return send(res,200,buf,up.headers.get('content-type')||'image/jpeg',{'Cache-Control':'public, max-age=86400'});}catch{return send(res,404,'Not found','text/plain');}
 }
 // Single-title playlists: local direct (guest) or remote proxy (approved token)
 const single=p.match(/^\/playlist\/(movie|series|episode)\/(.+)\.m3u$/);
 if(single){
  const kind=single[1],id=decodeURIComponent(single[2]),mode=url.searchParams.get('mode')||'remote',token=url.searchParams.get('token')||'';
  let entries=[],name='playlist.m3u';
  if(kind==='episode'){
   const file=resolveFile(id);if(!file)return send(res,404,'Episode not found','text/plain');
   if(mode==='local')entries=[{title:file.title,group:'Dhaka Flix Hub',url:file.url}];
   else{const u=userByToken(token);if(!remoteAllowed(u))return send(res,403,'Remote access is not active for this token.','text/plain');entries=[{title:file.title,group:'Dhaka Flix Hub',url:streamUrl(req,file,token)}];}
   name=`${file.name}.m3u`;
  }else{
   const item=catalog.byId.get(id);if(!item)return send(res,404,'Title not found','text/plain');
   if(mode==='local')entries=singleEntries(req,item,'local',null,url.searchParams.get('season'));
   else{const u=userByToken(token);if(!remoteAllowed(u))return send(res,403,'Remote access is not active for this token.','text/plain');entries=singleEntries(req,item,'remote',token,url.searchParams.get('season'));}
   name=`${item.t}.m3u`;
  }
  if(!entries.length)return send(res,404,'No playable files were found for this title.','text/plain');
  return sendPlaylist(res,name,entries);
 }
 // Overall playlists: admin only
 const overall=p.match(/^\/admin\/playlist\/([a-z0-9-]+)\.m3u$/i);
 if(overall){
  const token=url.searchParams.get('token')||'';const sessionUser=currentUser(req);
  if(token!==setting('admin_playlist_token')){
   if(sessionUser?.role==='admin'&&sessionUser.must_change_password)return send(res,403,'Please change the default administrator password first.','text/plain');
   if(sessionUser?.role!=='admin')return send(res,403,'Overall playlists are restricted to administrators.','text/plain');
  }
  const scope=overall[1];const adminToken=setting('admin_playlist_token');
  // Admin overall uses the admin user's stream token for proxy links
  const admin=db.prepare("SELECT t.token FROM users u JOIN tokens t ON t.user_id=u.id WHERE u.role='admin' ORDER BY u.id LIMIT 1").get();
  const entries=[];
  const wanted=item=>scope==='all-movies'?(item.k!=='s'&&item.kind!=='series'):scope==='all-series'?(item.k==='s'||item.kind==='series'):item.catId===scope;
  for(const item of catalog.items.filter(wanted)){
   if(item.k==='s'||item.kind==='series'){
    const eps=episodesFor(item);for(const season of Object.keys(eps)){const si=Object.keys(eps).indexOf(season);(eps[season]||[]).forEach((ep,ei)=>{const file=episodeFile(`e:${item.catId}:${item.id.split(':')[1]}:${si}:${ei}`);if(file)entries.push({title:file.title,group:item.catName,url:streamUrl(req,file,admin.token)});});}
   }else{(item.f||[]).forEach((f,fi)=>{const file=catalog.files.get(`m:${item.catId}:${item.id.split(':')[1]}:${fi}`);if(file)entries.push({title:file.title,group:item.catName,url:streamUrl(req,file,admin.token)});});}
  }
  return sendPlaylist(res,`${scope}.m3u`,entries);
 }
 if(p.startsWith('/stream/')||p.startsWith('/download/')){
  const download=p.startsWith('/download/');const fid=decodeURIComponent(p.slice(download?10:8));
  const file=resolveFile(fid);if(!file)return json(res,404,{error:'File not found.'});
  const u=userByToken(url.searchParams.get('token')||'');
  if(!remoteAllowed(u))return json(res,403,{error:'Remote access is not active for this token.'});
  return proxyFile(req,res,file,u,download);
 }
 // Admin API
 if(p.startsWith('/api/admin/')){
  const admin=requireAdmin(req,res);if(!admin)return;
  if(p==='/api/admin/stats'){
   cleanupStreams();
   const one=q=>db.prepare(q).get().c;
   return json(res,200,{users:one('SELECT COUNT(*) c FROM users'),remoteActive:one("SELECT COUNT(*) c FROM subscriptions WHERE status='active' AND (expires_at IS NULL OR expires_at>datetime('now'))"),activeStreams:one('SELECT COUNT(*) c FROM stream_sessions WHERE ended_at IS NULL'),catalogTitles:catalog.groups.length,catalogEntries:catalog.items.length,catalogLoadedAt:catalog.loadedAt,catalogGeneratedAt:catalog.meta?.generatedAt||null,catalogRefresh:{...refreshState},adminPlaylistToken:setting('admin_playlist_token'),
    streams:db.prepare(`SELECT ss.id,ss.title,ss.ip,ss.started_at,u.mobile FROM stream_sessions ss LEFT JOIN users u ON u.id=ss.user_id WHERE ss.ended_at IS NULL ORDER BY ss.started_at DESC LIMIT 50`).all()});
  }
  if(p==='/api/admin/users'){
   const rows=db.prepare(`SELECT u.id,u.name,u.mobile,u.role,u.created_at,u.last_login_at,s.status,s.expires_at,s.stream_limit,t.token,t.enabled token_enabled,t.last_used_at,t.last_ip,
    (SELECT COUNT(*) FROM stream_sessions ss WHERE ss.user_id=u.id AND ss.ended_at IS NULL) active_streams
    FROM users u LEFT JOIN subscriptions s ON s.user_id=u.id LEFT JOIN tokens t ON t.user_id=u.id ORDER BY u.id DESC`).all();
   return json(res,200,{users:rows});
  }
  const um=p.match(/^\/api\/admin\/users\/(\d+)\/(activate|deactivate|token-disable|token-enable|token-regenerate)$/);
  if(um&&req.method==='POST'){
   const id=Number(um[1]),action=um[2],b=await readBody(req);
   const target=db.prepare('SELECT * FROM users WHERE id=?').get(id);if(!target)return json(res,404,{error:'User not found.'});
   if(action==='activate'){
    const days=Math.min(3650,Math.max(1,Number(b.days||30))),limit=Math.min(20,Math.max(1,Number(b.streamLimit||1)));
    const expires=new Date(Date.now()+days*86400e3).toISOString();
    db.prepare('INSERT INTO subscriptions(user_id,status,expires_at,stream_limit,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET status=excluded.status,expires_at=excluded.expires_at,stream_limit=excluded.stream_limit,updated_at=excluded.updated_at').run(id,'active',expires,limit,now());
    db.prepare('UPDATE tokens SET enabled=1,updated_at=? WHERE user_id=?').run(now(),id);
   }else if(action==='deactivate'){
    db.prepare("UPDATE subscriptions SET status='inactive',updated_at=? WHERE user_id=?").run(now(),id);
    for(const [sid,s] of activeStreams)if(s.userId===id)s.res.destroy();
   }else if(action==='token-disable'){
    db.prepare('UPDATE tokens SET enabled=0,updated_at=? WHERE user_id=?').run(now(),id);
    for(const [sid,s] of activeStreams)if(s.userId===id)s.res.destroy();
   }else if(action==='token-enable'){
    db.prepare('UPDATE tokens SET enabled=1,updated_at=? WHERE user_id=?').run(now(),id);
   }else if(action==='token-regenerate'){
    db.prepare('UPDATE tokens SET token=?,updated_at=? WHERE user_id=?').run(rand(36),now(),id);
    for(const [sid,s] of activeStreams)if(s.userId===id)s.res.destroy();
   }
   logAdmin(admin,action,`user:${id}`);
   return json(res,200,{ok:true});
  }
  if(p==='/api/admin/stop-stream'&&req.method==='POST'){
   const b=await readBody(req);const s=activeStreams.get(String(b.sessionId||''));if(s)s.res.destroy();
   db.prepare('UPDATE stream_sessions SET ended_at=? WHERE id=?').run(now(),String(b.sessionId||''));
   logAdmin(admin,'stop-stream',String(b.sessionId||''));return json(res,200,{ok:true});
  }
  if(p==='/api/admin/reload-catalog'&&req.method==='POST'){loadCatalog();logAdmin(admin,'reload-catalog');return json(res,200,{ok:true,titles:catalog.groups.length,entries:catalog.items.length,loadedAt:catalog.loadedAt});}
  if(p==='/api/admin/refresh-catalog'&&req.method==='POST'){
   if(refreshState.running)return json(res,202,{ok:true,alreadyRunning:true,refresh:{...refreshState}});
   logAdmin(admin,'refresh-catalog');runCatalogRefresh('admin');
   return json(res,202,{ok:true,started:true,refresh:{...refreshState}});
  }
  if(p==='/api/admin/regenerate-playlist-token'&&req.method==='POST'){setting('admin_playlist_token',rand(36));logAdmin(admin,'regenerate-admin-playlist-token');return json(res,200,{ok:true,token:setting('admin_playlist_token')});}
  return json(res,404,{error:'Admin endpoint not found.'});
 }
 // Static frontend
 let filePath=p==='/'?path.join(ROOT,'public','index.html'):path.join(ROOT,'public',p);
 if(!filePath.startsWith(path.join(ROOT,'public'))||!fs.existsSync(filePath)||fs.statSync(filePath).isDirectory())filePath=path.join(ROOT,'public','index.html');
 return send(res,200,fs.readFileSync(filePath),MIME[path.extname(filePath)]||'application/octet-stream',{'Cache-Control':'no-cache'});
 }catch(e){console.error(e);if(!res.headersSent)json(res,500,{error:'Internal server error.'});}
});
server.on('error',e=>{
 if(e.code==='EADDRINUSE')console.error(`[startup] Port ${PORT} is already in use. Dhaka Flix Hub may already be running; stop the other copy first, or start this one with a different port, for example PORT=8081 npm start.`);
 else console.error('[startup] Server failed to start:',e.message);
 process.exit(1);
});
server.listen(PORT,HOST,()=>console.log(`Dhaka Flix Hub listening on http://${HOST}:${PORT} (SQLite: ${DB_PATH})`));
