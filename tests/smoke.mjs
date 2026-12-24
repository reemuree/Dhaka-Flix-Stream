import fs from 'fs';import os from 'os';import path from 'path';import http from 'http';import {spawn} from 'child_process';
const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'dfh-test-'));
const catalog=path.join(tmp,'catalog');fs.mkdirSync(path.join(catalog,'eps'),{recursive:true});
// Mock upstream media server
const media=Buffer.from('0123456789abcdef'.repeat(1024));
const upstream=http.createServer((req,res)=>{
 if(req.url.includes('poster')){res.writeHead(200,{'Content-Type':'image/jpeg'});return res.end(Buffer.from([255,216,255,217]));}
 const range=req.headers.range;let start=0,end=media.length-1,status=200;
 if(range){const m=range.match(/bytes=(\d+)-(\d*)/);start=Number(m[1]);end=m[2]?Number(m[2]):end;status=206;}
 res.writeHead(status,{'Content-Type':'video/x-matroska','Content-Length':end-start+1,'Accept-Ranges':'bytes',...(status===206?{'Content-Range':`bytes ${start}-${end}/${media.length}`}:{})});
 res.end(media.subarray(start,end+1));
});
await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
const up=`http://127.0.0.1:${upstream.address().port}`;
fs.writeFileSync(path.join(catalog,'meta.json'),JSON.stringify({generatedAt:'test',totalMovies:4,categories:[
 {id:'english-movies',name:'English Movies',shortName:'English',kind:'movie',count:1},
 {id:'english-movies-1080p',name:'English Movies (1080p)',shortName:'English 1080p',kind:'movie',count:1},
 {id:'imdb-top-250',name:'IMDb Top-250',shortName:'IMDb Top 250',kind:'movie',count:1},
 {id:'tv-series',name:'TV Series',shortName:'TV Series',kind:'series',count:1}]}));
// Same movie three times: older 720p without poster, newer numeric-prefix
// 1080p re-upload with poster, and an IMDb copy. Must show as one card.
fs.writeFileSync(path.join(catalog,'english-movies.json'),JSON.stringify({id:'english-movies',kind:'movie',host:up,base:'/movies/',movies:[
 {t:'Sample Movie',y:'2025',d:'Sample/',f:[['Sample/Sample.Movie.2025.mkv',media.length]],q:['720p'],ts:1,n:'Sample Movie (2025)'}]}));
fs.writeFileSync(path.join(catalog,'english-movies-1080p.json'),JSON.stringify({id:'english-movies-1080p',kind:'movie',host:up,base:'/movies/',movies:[
 {t:'40 - Sample Movie',y:'2025',d:'Sample1080/',f:[['Sample1080/Sample.Movie.2025.1080p.mkv',media.length*2]],p:'Sample1080/poster.jpg',q:['1080p'],ts:100,n:'40 - Sample Movie (2025)'}]}));
fs.writeFileSync(path.join(catalog,'imdb-top-250.json'),JSON.stringify({id:'imdb-top-250',kind:'movie',host:up,base:'/movies/',movies:[
 {t:'Sample Movie',y:'2025',d:'SampleImdb/',f:[['SampleImdb/Sample.Movie.2025.mkv',media.length]],p:'SampleImdb/poster.jpg',q:['1080p'],ts:50,r:7,n:'Sample Movie (2025)'}]}));
fs.writeFileSync(path.join(catalog,'tv-series.json'),JSON.stringify({id:'tv-series',kind:'series',host:up,base:'/series/',movies:[
 {t:'Sample Show',y:'2025',d:'Sample Show/',s:[['Season 1','Sample Show/Season 1/']],p:'Sample Show/poster.jpg',q:['1080p'],k:'s',ts:1,n:'Sample Show'}]}));
fs.writeFileSync(path.join(catalog,'eps','tv-series_s.json'),JSON.stringify({'Sample Show/':{'Season 1':[['Season 1/Sample.Show.S01E01.mkv',media.length]]}}));
const port=18080+Math.floor(Math.random()*1000);
// Fake python for catalog refresh tests: never touches the real DhakaFlix servers.
const fakePython=path.join(tmp,'fake-python');
fs.writeFileSync(fakePython,`#!/usr/bin/env node
const fs=require('fs'),path=require('path');
if(process.argv.includes('--version')){console.log('Python 3.12.0');process.exit(0);}
if(fs.existsSync(path.join(process.env.CATALOG_DIR,'..','..','FAIL_REFRESH'))){console.error('fake crawl failure');process.exit(1);}
const script=path.basename(process.argv[2]||'');
const dir=process.env.CATALOG_DIR;
if(script==='update-catalog.py'){
 const up=process.env.FAKE_UPSTREAM;
 fs.writeFileSync(path.join(dir,'meta.json'),JSON.stringify({generatedAt:'2099-01-01 00:00 UTC',totalMovies:3,categories:[
  {id:'english-movies',name:'English Movies',shortName:'English',kind:'movie',count:2},{id:'tv-series',name:'TV Series',shortName:'TV Series',kind:'series',count:1}]}));
 fs.writeFileSync(path.join(dir,'english-movies.json'),JSON.stringify({id:'english-movies',kind:'movie',host:up,base:'/movies/',movies:[
  {t:'Sample Movie',y:'2025',d:'Sample/',f:[['Sample/Sample.Movie.2025.mkv',16384]],p:'Sample/poster.jpg',q:['1080p'],ts:1,n:'Sample Movie (2025)'},
  {t:'Brand New Upload',y:'2026',d:'New/',f:[['New/Brand.New.Upload.2026.mkv',16384]],p:'New/poster.jpg',q:['1080p'],ts:9999999999,n:'Brand New Upload (2026)'}]}));
 fs.writeFileSync(path.join(dir,'tv-series.json'),JSON.stringify({id:'tv-series',kind:'series',host:up,base:'/series/',movies:[
  {t:'Sample Show',y:'2025',d:'Sample Show/',s:[['Season 1','Sample Show/Season 1/']],p:'Sample Show/poster.jpg',q:['1080p'],k:'s',ts:2,n:'Sample Show'}]}));
}
console.log('fake '+script+' done');
`,{mode:0o755});
const env={...process.env,PORT:String(port),HOST:'127.0.0.1',DB_PATH:path.join(tmp,'app.db'),CATALOG_DIR:catalog,ADMIN_USERNAME:'admin',ADMIN_PASSWORD:'AdminPass123!',CATALOG_REFRESH_HOURS:'0',CATALOG_PYTHON:fakePython,FAKE_UPSTREAM:up};
const app=spawn(process.execPath,['server.js'],{cwd:root,env,stdio:['ignore','pipe','pipe']});
let logs='';app.stdout.on('data',d=>logs+=d);app.stderr.on('data',d=>logs+=d);
const base=`http://127.0.0.1:${port}`;
async function wait(){for(let i=0;i<80;i++){try{const r=await fetch(base+'/health');if(r.ok)return;}catch{}await new Promise(r=>setTimeout(r,150));}throw new Error('App did not start\n'+logs);}
function assert(cond,msg){if(!cond)throw new Error('ASSERT: '+msg);console.log('ok -',msg);}
try{
 await wait();assert(true,'app starts with SQLite and fixture catalog');
 let r=await fetch(base+'/api/catalog');let data=await r.json();assert(data.total===2,'catalog API groups duplicate versions into one card per title');
 r=await fetch(base+'/playlist/movie/english-movies%3A0.m3u?mode=local');let text=await r.text();
 assert(r.ok&&text.includes(`${up}/movies/Sample/Sample.Movie.2025.mkv`),'guest local single-movie playlist contains direct link');
 r=await fetch(base+'/api/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Test User',mobile:'01700000000',password:'secret123'})});
 assert(r.status===201,'user registration works');
 r=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mobile:'01700000000',password:'secret123'})});
 data=await r.json();assert(r.ok&&data.user.remoteActive===false,'new user has no remote access before manual activation');
 const userCookie=r.headers.get('set-cookie').split(';')[0];
 r=await fetch(base+'/admin/playlist/all-movies.m3u?token=bad');assert(r.status===403,'overall playlist rejects non-admin token');
 r=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mobile:'admin',password:'AdminPass123!'})});
 data=await r.json();assert(r.ok&&data.user.role==='admin','admin login works');
 const adminCookie=r.headers.get('set-cookie').split(';')[0];
 r=await fetch(base+'/api/admin/users',{headers:{Cookie:adminCookie}});data=await r.json();
 const user=data.users.find(u=>u.mobile==='01700000000');assert(user,'admin can list users');
 r=await fetch(`${base}/api/admin/users/${user.id}/activate`,{method:'POST',headers:{'Content-Type':'application/json',Cookie:adminCookie},body:JSON.stringify({days:30,streamLimit:1})});
 assert(r.ok,'admin manually activates remote subscription');
 r=await fetch(base+'/api/me',{headers:{Cookie:userCookie}});data=await r.json();
 assert(data.user.remoteActive&&data.user.token,'activated user receives active token');
 const token=data.user.token;
 r=await fetch(`${base}/playlist/series/tv-series%3A0.m3u?token=${encodeURIComponent(token)}`);text=await r.text();
 assert(r.ok&&text.includes('/stream/e%3Atv-series%3A0%3A0%3A0'),'remote single-series playlist contains proxy episode link');
 r=await fetch(`${base}/stream/m%3Aenglish-movies%3A0%3A0?token=${encodeURIComponent(token)}`,{headers:{Range:'bytes=10-19'}});
 const buf=Buffer.from(await r.arrayBuffer());
 assert(r.status===206&&buf.length===10,'proxy stream supports HTTP range requests');
 r=await fetch(`${base}/api/admin/users/${user.id}/token-disable`,{method:'POST',headers:{'Content-Type':'application/json',Cookie:adminCookie},body:'{}'});
 assert(r.ok,'admin disables user token');
 r=await fetch(`${base}/playlist/movie/english-movies%3A0.m3u?token=${encodeURIComponent(token)}`);
 assert(r.status===403,'disabled token cannot fetch remote playlist');
 r=await fetch(base+'/api/admin/stats',{headers:{Cookie:adminCookie}});data=await r.json();
 const overall=await fetch(`${base}/admin/playlist/all-movies.m3u?token=${encodeURIComponent(data.adminPlaylistToken)}`);
 text=await overall.text();assert(overall.ok&&text.includes('/stream/m%3Aenglish-movies%3A0%3A0'),'admin overall playlist works with admin token');
 // Disabling the admin's own token must stop admin remote playlists too
 r=await fetch(base+'/api/admin/users',{headers:{Cookie:adminCookie}});data=await r.json();
 const adminRow=data.users.find(u=>u.role==='admin');
 await fetch(`${base}/api/admin/users/${adminRow.id}/token-disable`,{method:'POST',headers:{'Content-Type':'application/json',Cookie:adminCookie},body:'{}'});
 r=await fetch(`${base}/playlist/movie/english-movies%3A0.m3u?token=${encodeURIComponent(adminRow.token)}`);
 assert(r.status===403,'disabled admin token cannot fetch remote playlist');
 await fetch(`${base}/api/admin/users/${adminRow.id}/token-enable`,{method:'POST',headers:{'Content-Type':'application/json',Cookie:adminCookie},body:'{}'});
 // Poster fallback must not build inline JS strings from titles
 // (apostrophe titles such as "Ocean's Eleven" broke the old handler)
 const appJs=fs.readFileSync(path.join(root,'public','app.js'),'utf8');
 assert(appJs.includes('onerror="posterFallback(this)"')&&!appJs.includes("outerHTML='<div"),'poster fallback handles apostrophe titles');
 // Home API + kind filter
 r=await fetch(base+'/api/home');data=await r.json();
 assert(r.ok&&data.total===2&&Array.isArray(data.rails)&&data.rails.length>=3,'home API returns rails');
 assert(data.categories.length===4&&data.categories[0].name==='English Movies'&&data.categories[0].count===1,'home API returns full category names with grouped counts');
 assert(data.rails.some(x=>x.id==='latest-movies')&&data.rails.some(x=>x.id==='latest-series'),'home API has latest movies/series rails');
 r=await fetch(base+'/api/catalog?kind=series');data=await r.json();
 assert(data.total===1&&data.items[0].kind==='series','catalog kind=series filter works');
 r=await fetch(base+'/api/catalog?kind=movie');data=await r.json();
 assert(data.total===1&&data.items[0].kind==='movie','catalog kind=movie filter works');
 // Duplicate grouping: canonical, qualities, membership, search, detail
 const grouped=data.items[0];
 assert(grouped.id==='english-movies-1080p:0'&&grouped.title==='Sample Movie','canonical version is newest 1080p with poster, numeric prefix stripped');
 assert(grouped.versionCount===3&&grouped.qualities.join(',')==='1080p,720p','card summary lists version count and qualities');
 assert(grouped.poster.includes(encodeURIComponent('english-movies-1080p:0')),'card poster comes from canonical version');
 r=await fetch(base+'/api/catalog?category=english-movies');data=await r.json();
 assert(data.total===1&&data.items[0].versionCount===3,'group appears once on a category page of any of its versions');
 r=await fetch(base+'/api/catalog?category=imdb-top-250');data=await r.json();
 assert(data.total===1,'group appears on IMDb category page too');
 r=await fetch(base+'/api/catalog?q='+encodeURIComponent('sample movie'));data=await r.json();
 assert(data.total===1,'search returns one grouped result');
 r=await fetch(base+'/api/item/english-movies%3A0');data=await r.json();
 assert(data.item.id==='english-movies-1080p:0'&&data.item.versions.length===3,'detail via old version id resolves to group with all versions');
 assert(data.item.versions[0].isCanonical&&data.item.versions.some(v=>v.id==='english-movies:0'),'detail versions include canonical flag and per-version ids');
 r=await fetch(base+'/playlist/movie/english-movies%3A0.m3u?mode=local');text=await r.text();
 assert(r.ok&&text.includes('Sample.Movie.2025.mkv'),'per-version playlist still works for non-canonical version');
 r=await fetch(base+'/api/config');data=await r.json();
 assert(data.totalTitles===2&&data.totalEntries===4,'config counts grouped titles and raw entries');
 r=await fetch(base+'/api/home');data=await r.json();
 const latestIds=data.rails.find(x=>x.id==='latest').items.map(i=>i.id);
 assert(new Set(latestIds).size===latestIds.length&&data.total===2&&data.totalEntries===4,'home rails contain no duplicate titles');
 r=await fetch(base+'/health');data=await r.json();
 assert(data.catalogRefresh&&data.catalogRefresh.intervalHours===0,'health exposes catalog refresh state (disabled in test)');
 // Catalog refresh: failure keeps old catalog, success picks up new upload
 async function waitRefresh(){for(let i=0;i<60;i++){const rr=await fetch(base+'/api/admin/stats',{headers:{Cookie:adminCookie}});const dd=await rr.json();if(!dd.catalogRefresh.running)return dd;await new Promise(r2=>setTimeout(r2,200));}throw new Error('refresh did not finish');}
 fs.writeFileSync(path.join(tmp,'FAIL_REFRESH'),'1');
 r=await fetch(base+'/api/admin/refresh-catalog',{method:'POST',headers:{'Content-Type':'application/json',Cookie:adminCookie},body:'{}'});
 assert(r.status===202,'admin refresh catalog starts async');
 data=await waitRefresh();
 assert(data.catalogTitles===2&&data.catalogRefresh.lastError,'failed refresh keeps previous catalog and records error');
 fs.rmSync(path.join(tmp,'FAIL_REFRESH'));
 r=await fetch(base+'/api/admin/refresh-catalog',{method:'POST',headers:{'Content-Type':'application/json',Cookie:adminCookie},body:'{}'});
 assert(r.status===202,'admin refresh catalog restarts after failure');
 data=await waitRefresh();
 assert(data.catalogTitles===3&&!data.catalogRefresh.lastError,'successful refresh loads new catalog');
 r=await fetch(base+'/api/catalog?sort=recent&limit=1');data=await r.json();
 assert(data.items[0].title==='Brand New Upload','new upload appears first after refresh');
 // ---- Second instance: default-admin password gate, Windows Python
 // stub fallback, partial-crawl shrink guard, stale stream restart ----
 const tmp2=fs.mkdtempSync(path.join(os.tmpdir(),'dfh-test2-'));
 const catalog2=path.join(tmp2,'catalog');fs.mkdirSync(path.join(catalog2,'eps'),{recursive:true});
 const movies100=Array.from({length:100},(_,i)=>({t:`Movie ${i}`,y:'2025',d:`M${i}/`,f:[[`M${i}/m.mkv`,16384]],ts:i,n:`Movie ${i}`}));
 fs.writeFileSync(path.join(catalog2,'meta.json'),JSON.stringify({generatedAt:'2099-01-01 00:00 UTC',totalMovies:100,categories:[{id:'english-movies',name:'English Movies',shortName:'English',kind:'movie',count:100}]}));
 fs.writeFileSync(path.join(catalog2,'english-movies.json'),JSON.stringify({id:'english-movies',kind:'movie',host:up,base:'/movies/',movies:movies100}));
 const bin2=path.join(tmp2,'bin');fs.mkdirSync(bin2);
 // Microsoft Store-style stub: exists, exits non-zero (not ENOENT)
 fs.writeFileSync(path.join(bin2,'python3'),`#!/bin/sh\necho "Python was not found; run without arguments to install from the Microsoft Store" >&2\nexit 49\n`,{mode:0o755});
 fs.writeFileSync(path.join(bin2,'python'),`#!/usr/bin/env node
const fs=require('fs'),path=require('path');
if(process.argv.includes('--version')){console.log('Python 3.12.0');process.exit(0);}
if(path.basename(process.argv[2])==='update-catalog.py'){
 const dir=process.env.CATALOG_DIR;const shrink=fs.existsSync(path.join(dir,'..','..','SHRINK'));
 const n=shrink?1:100;
 const movies=Array.from({length:n},(_,i)=>({t:'Movie '+i,y:'2025',d:'M'+i+'/',f:[['M'+i+'/m.mkv',16384]],ts:i,n:'Movie '+i}));
 fs.writeFileSync(path.join(dir,'meta.json'),JSON.stringify({generatedAt:'2099-01-01 00:00 UTC',totalMovies:n,categories:[{id:'english-movies',name:'English Movies',shortName:'English',kind:'movie',count:n}]}));
 fs.writeFileSync(path.join(dir,'english-movies.json'),JSON.stringify({id:'english-movies',kind:'movie',host:process.env.FAKE_UPSTREAM,base:'/movies/',movies}));
}
`,{mode:0o755});
 const port2=port+2000;const base2=`http://127.0.0.1:${port2}`;
 const env2={...process.env,PATH:bin2+path.delimiter+process.env.PATH,PORT:String(port2),HOST:'127.0.0.1',DB_PATH:path.join(tmp2,'app.db'),CATALOG_DIR:catalog2,CATALOG_REFRESH_HOURS:'0',FAKE_UPSTREAM:up};
 delete env2.CATALOG_PYTHON;delete env2.ADMIN_USERNAME;delete env2.ADMIN_PASSWORD;
 let app2=null;
 const start2=()=>{app2=spawn(process.execPath,['server.js'],{cwd:root,env:env2,stdio:['ignore','pipe','pipe']});};
 const wait2=async()=>{for(let i=0;i<80;i++){try{const rr=await fetch(base2+'/health');if(rr.ok)return;}catch{}await new Promise(r2=>setTimeout(r2,150));}throw new Error('second app did not start');};
 const login2=async(mobile,password)=>{const rr=await fetch(base2+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mobile,password})});return {r:rr,d:await rr.json(),cookie:(rr.headers.get('set-cookie')||'').split(';')[0]};};
 try{
  start2();await wait2();
  let a2=await login2('admin','admin12345');
  assert(a2.d.user.mustChangePassword===true&&a2.d.user.token===null,'default admin must change password and gets no token before that');
  r=await fetch(base2+'/admin/playlist/all-movies.m3u',{headers:{Cookie:a2.cookie}});
  assert(r.status===403,'overall playlist blocked before default password change');
  await fetch(base2+'/api/change-password',{method:'POST',headers:{'Content-Type':'application/json',Cookie:a2.cookie},body:JSON.stringify({currentPassword:'admin12345',newPassword:'NewAdminPass123'})});
  a2=await login2('admin','NewAdminPass123');
  const refresh2=async()=>{await fetch(base2+'/api/admin/refresh-catalog',{method:'POST',headers:{'Content-Type':'application/json',Cookie:a2.cookie},body:'{}'});
   for(let i=0;i<60;i++){const rr=await fetch(base2+'/api/admin/stats',{headers:{Cookie:a2.cookie}});const dd=await rr.json();if(!dd.catalogRefresh.running)return dd;await new Promise(r2=>setTimeout(r2,200));}throw new Error('refresh2 did not finish');};
  data=await refresh2();
  assert(data.catalogTitles===100&&!data.catalogRefresh.lastError,'refresh falls back to working python when python3 is a stub');
  fs.writeFileSync(path.join(tmp2,'SHRINK'),'1');
  data=await refresh2();
  assert(data.catalogTitles===100&&/smaller|partial/i.test(data.catalogRefresh.lastError||''),'partial crawl with far fewer titles is rejected, old catalog kept');
  fs.rmSync(path.join(tmp2,'SHRINK'));
  // Stale stream session left by a killed server must not block restart
  await fetch(base2+'/api/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Restart User',mobile:'01800000000',password:'secret123'})});
  r=await fetch(base2+'/api/admin/users',{headers:{Cookie:a2.cookie}});data=await r.json();
  const user2=data.users.find(u=>u.mobile==='01800000000');
  await fetch(`${base2}/api/admin/users/${user2.id}/activate`,{method:'POST',headers:{'Content-Type':'application/json',Cookie:a2.cookie},body:JSON.stringify({days:30,streamLimit:1})});
  const u2=await login2('01800000000','secret123');
  app2.kill('SIGKILL');await new Promise(r2=>setTimeout(r2,400));
  const {DatabaseSync}=await import('node:sqlite');
  const db2=new DatabaseSync(path.join(tmp2,'app.db'));
  db2.prepare('INSERT INTO stream_sessions(id,user_id,title,ip,started_at) VALUES(?,?,?,?,?)').run('stale-session',user2.id,'Old Movie','127.0.0.1',new Date().toISOString());
  db2.close();
  start2();await wait2();
  r=await fetch(`${base2}/stream/m%3Aenglish-movies%3A0%3A0?token=${encodeURIComponent(u2.d.user.token)}`,{headers:{Range:'bytes=0-9'}});
  assert(r.status===206,'stale stream session from previous run does not block streaming after restart');
 }finally{if(app2)app2.kill('SIGKILL');fs.rmSync(tmp2,{recursive:true,force:true});}
 console.log('\nAll smoke tests passed.');
}catch(e){console.error(logs);throw e;}finally{app.kill('SIGTERM');upstream.close();fs.rmSync(tmp,{recursive:true,force:true});}
