'use strict';
const $=s=>document.querySelector(s);
const state={user:null,config:null,local:null,probeDone:false};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// encodeURIComponent leaves apostrophes alone, which breaks inline
// onclick="fn('...')" handlers for searches/seasons like "Ocean's".
const encArg=s=>encodeURIComponent(s).replace(/'/g,'%27');
const fmtBytes=n=>{n=Number(n||0);if(!n)return '';const u=['B','KB','MB','GB','TB'];let i=0;while(n>=1024&&i<u.length-1){n/=1024;i++;}return `${n.toFixed(n>=10?1:2)} ${u[i]}`;};
function toast(msg){const t=$('#toast');t.textContent=msg;t.classList.remove('hidden');clearTimeout(t._timer);t._timer=setTimeout(()=>t.classList.add('hidden'),3200);}
async function api(path,opts={}){const res=await fetch(path,{headers:{'Content-Type':'application/json'},...opts});const data=await res.json().catch(()=>({}));if(!res.ok)throw new Error(data.error||`Request failed (${res.status})`);return data;}
async function probeLocal(){
 if(state.probeDone)return state.local;
 const hosts=state.config?.hosts||[];
 const checks=hosts.map(host=>new Promise(resolve=>{
  const ctrl=new AbortController();const timer=setTimeout(()=>{ctrl.abort();resolve(false);},2600);
  fetch(`${host}/favicon.ico?probe=${Date.now()}`,{mode:'no-cors',cache:'no-store',signal:ctrl.signal})
   .then(()=>{clearTimeout(timer);resolve(true);}).catch(()=>{clearTimeout(timer);resolve(false);});
 }));
 const results=await Promise.all(checks);
 state.local=results.some(Boolean);state.probeDone=true;return state.local;
}
function canPlay(){return state.local||state.user?.remoteActive;}
function accessPill(){
 if(state.local)return '<span class="pill"><i class="dot"></i>DhakaFlix Access Available</span> <span class="pill amber"><i class="dot"></i>Local Free Mode</span>';
 if(state.user?.remoteActive)return '<span class="pill"><i class="dot"></i>Remote Access Active</span>';
 if(!state.probeDone)return '<span class="pill amber"><i class="dot"></i>Checking Network…</span>';
 return '<span class="pill red"><i class="dot"></i>DhakaFlix Unreachable</span>';
}
function renderChrome(){
 const cats=state.config?.categories||[];
 $('#main-nav').innerHTML='<a href="#/">Home</a><a href="#/movies">Movies</a><a href="#/series">Series</a>';
 const strip=$('#category-strip');
 if(strip)strip.innerHTML=cats.map(c=>`<a class="catchip" href="#/category/${encodeURIComponent(c.id)}">${esc(c.name||c.shortName||c.id)}${c.count?` <span>${Number(c.count).toLocaleString()}</span>`:''}</a>`).join('');
 $('#auth-area').innerHTML=state.user
  ? `${state.user.role==='admin'?'<a class="btn ghost" href="#/admin">Admin Panel</a>':''}<a class="btn ghost" href="#/account">${esc(state.user.name)}</a><button class="btn primary" id="logout-btn">Sign Out</button>`
  : '<a class="btn ghost" href="#/login">Sign In</a><a class="btn primary" href="#/register">Create Account</a>';
 const out=$('#logout-btn');if(out)out.onclick=async()=>{await api('/api/logout',{method:'POST'});state.user=null;renderChrome();location.hash='#/';route();};
}
window.posterFallback=img=>{
 const div=document.createElement('div');div.className='poster-fallback';
 div.textContent=img.dataset.title||'';img.replaceWith(div);
};
function posterHtml(item,cls='poster'){
 if(item.poster)return `<img class="${cls}" src="${esc(item.poster)}" alt="${esc(item.title)}" data-title="${esc(item.title)}" loading="lazy" onerror="posterFallback(this)">`;
 return `<div class="poster-fallback">${esc(item.title)}</div>`;
}
function playlistUrl(item,season){
 const kind=item.kind==='series'?'series':'movie';
 const base=`/playlist/${kind}/${encodeURIComponent(item.id)}.m3u`;
 const params=new URLSearchParams();
 if(state.local)params.set('mode','local');else params.set('token',state.user?.token||'');
 if(season)params.set('season',season);
 return `${base}?${params}`;
}
function card(item){
 const disabled=!canPlay();
 const qualities=(item.qualities&&item.qualities.length?item.qualities:(item.tags||[]).filter(t=>/^(2160p|4k|1080p|720p|480p|360p)$/i.test(t)));
 const badges=[...qualities.map(q=>`<span class="qbadge">${esc(q)}</span>`),
  item.versionCount>1?`<span class="qbadge versions">${item.versionCount} versions</span>`:''].join('');
 return `<article class="movie"><a href="#/item/${encodeURIComponent(item.id)}">${posterHtml(item)}</a><div class="moviebody">
 <b title="${esc(item.title)}">${esc(item.title)}</b><div class="meta">${esc(item.year)} · ${esc(item.categoryName)}<br>${item.kind==='series'?`${item.seasonCount} season(s)`:`${fmtBytes(item.size)} · ${(item.tags||[]).filter(t=>!/^(2160p|4k|1080p|720p|480p|360p)$/i.test(t)).slice(0,2).join(' · ')}`}</div>
 ${badges?`<div class="qbadges">${badges}</div>`:''}
 <div class="actions"><button class="btn primary" ${disabled?'disabled':''} onclick="downloadPlaylist('${encodeURIComponent(item.id)}')">▶ Playlist</button>
 <a class="btn" href="#/item/${encodeURIComponent(item.id)}">Details</a></div></div></article>`;
}
window.downloadPlaylist=async(id,season)=>{
 try{
  const data=await api(`/api/item/${id}`);const item=data.item;
  if(!canPlay()){toast('DhakaFlix is not available on your network.');return;}
  location.href=playlistUrl(item,season);
 }catch(e){toast(e.message);}
};
window.copyText=async text=>{try{await navigator.clipboard.writeText(text);toast('Copied to clipboard.');}catch{prompt('Copy this link:',text);}};
let sliderTimer=null;
function stopSlider(){if(sliderTimer){clearInterval(sliderTimer);sliderTimer=null;}}
function railHtml(rail){
 return `<section class="rail"><div class="between railhead"><h2>${esc(rail.title)}</h2>
 <div class="row"><button class="btn small ghost railbtn" onclick="scrollRail('${rail.id}',-1)" aria-label="Scroll left">‹</button>
 <button class="btn small ghost railbtn" onclick="scrollRail('${rail.id}',1)" aria-label="Scroll right">›</button>
 <a class="btn small" href="${esc(rail.href)}">View All</a></div></div>
 <div class="railrow" id="rail-${esc(rail.id)}">${rail.items.map(card).join('')}</div></section>`;
}
window.scrollRail=(id,dir)=>{const el=document.getElementById(`rail-${id}`);if(el)el.scrollBy({left:dir*el.clientWidth*0.85,behavior:'smooth'});};
function sliderHtml(hero,noAccess){
 if(!hero.length)return '';
 const disabled=!canPlay();
 return `<section class="slider" id="hero-slider">${hero.map((item,i)=>`
 <article class="slide ${i===0?'active':''}" data-slide="${i}">
  <div class="slidebg">${item.poster?`<img src="${esc(item.poster)}" alt="" onerror="this.remove()">`:''}</div>
  <div class="slidebody"><div class="eyebrow">Latest Addition · ${esc(item.categoryName)}</div>
  <h1>${esc(item.title)}</h1>
  <p class="muted">${esc(item.year)} · ${item.kind==='series'?`${item.seasonCount} season(s)`:`${fmtBytes(item.size)}`} ${(item.tags||[]).length?'· '+esc(item.tags.slice(0,3).join(' · ')):''}</p>
  <div class="row"><button class="btn primary" ${disabled?'disabled':''} onclick="downloadPlaylist('${encodeURIComponent(item.id)}')">▶ Playlist</button>
  <a class="btn" href="#/item/${encodeURIComponent(item.id)}">Details</a></div></div>
 </article>`).join('')}
 <button class="slidearrow left" onclick="moveSlide(-1)" aria-label="Previous">‹</button>
 <button class="slidearrow right" onclick="moveSlide(1)" aria-label="Next">›</button>
 <div class="slidedots">${hero.map((_,i)=>`<button class="dotbtn ${i===0?'active':''}" onclick="showSlide(${i})" aria-label="Slide ${i+1}"></button>`).join('')}</div>
 </section>`;
}
let slideIndex=0;
window.showSlide=i=>{
 const slides=[...document.querySelectorAll('#hero-slider .slide')];if(!slides.length)return;
 slideIndex=(i+slides.length)%slides.length;
 slides.forEach((el,j)=>el.classList.toggle('active',j===slideIndex));
 document.querySelectorAll('#hero-slider .dotbtn').forEach((el,j)=>el.classList.toggle('active',j===slideIndex));
};
window.moveSlide=dir=>{window.showSlide(slideIndex+dir);restartSlider();};
function restartSlider(){
 stopSlider();
 const el=$('#hero-slider');if(!el)return;
 sliderTimer=setInterval(()=>{if(!document.body.contains(el)){stopSlider();return;}window.showSlide(slideIndex+1);},5500);
 el.onmouseenter=stopSlider;el.onmouseleave=restartSlider;
 el.ontouchstart=stopSlider;
}
async function home(){
 stopSlider();
 $('#app').innerHTML='<div class="loading">Checking your network and loading the catalog…</div>';
 await probeLocal();
 const data=await api('/api/home');
 const noAccess=!state.local&&!state.user?.remoteActive;
 const movieCount=data.movieTitles??data.total;
 const seriesCount=data.seriesTitles??0;
 $('#app').innerHTML=`
 ${sliderHtml(data.hero,noAccess)}
 <div class="between" style="margin:18px 0 4px"><div class="row">${accessPill()}</div>
 <p class="muted" style="margin:0">${state.local?'DhakaFlix is available on your network. Guests receive free local access to all movies and series.':state.user?.remoteActive?'Your remote access is active. Single-title playlists stream securely through the proxy.':'DhakaFlix is not available on your network. Create an account and contact the administrator to request remote access.'}</p></div>
 ${noAccess?`<section class="notice"><div class="bigicon">!</div><h1 style="font-size:38px">DhakaFlix is not available<br>on your network</h1>
 <p class="muted">Your current ISP network cannot reach the DhakaFlix local servers, so direct playback is unavailable.</p>
 <div class="note" style="text-align:left">To watch from outside your local network, create an account and contact the administrator. Once remote access is manually activated, you can stream through the proxy playlist.</div>
 <div class="row" style="justify-content:center;margin-top:26px"><a class="btn primary" href="#/register">Create Account</a><a class="btn" href="#/login">Sign In</a><button class="btn ghost" onclick="retryProbe()">Retry Check</button></div></section>`:''}
 <div class="stats">
  <div class="card"><div class="statnum">${Number(data.total).toLocaleString()}</div><div class="label">Catalog Titles</div></div>
  <div class="card"><div class="statnum">${movieCount.toLocaleString()}</div><div class="label">Movies · ${data.categories.filter(c=>c.kind!=='series').length} Categories</div></div>
  <div class="card"><div class="statnum">${seriesCount.toLocaleString()}</div><div class="label">Series · ${data.categories.filter(c=>c.kind==='series').length} Categories</div></div>
  <div class="card"><div class="statnum">${state.local?'Free':'Remote'}</div><div class="label">${state.local?'Local Access':'Proxy Access'} · VLC Playback</div></div></div>
 ${data.rails.map(railHtml).join('')}`;
 slideIndex=0;restartSlider();
}
window.retryProbe=()=>{state.probeDone=false;state.local=null;home();};
async function categoryPage(catId,query='',page=1){
 await probeLocal();
 const data=await api(`/api/catalog?category=${encodeURIComponent(catId)}&q=${encodeURIComponent(query)}&page=${page}&limit=48`);
 const cat=state.config.categories.find(c=>c.id===catId);
 $('#app').innerHTML=`<div class="between"><div><div class="eyebrow">${query?'Search Results':'Category'}</div><h1 style="font-size:40px">${esc(query?`“${query}”`:(cat?.name||cat?.shortName||catId))}</h1></div>${accessPill()}</div>
 <p class="muted">${data.total.toLocaleString()} title(s) found.</p>
 ${data.items.length?`<section class="grid">${data.items.map(card).join('')}</section>`:'<div class="empty">No titles matched your search.</div>'}
 <div class="row" style="justify-content:center;margin-top:30px">
 ${page>1?`<button class="btn" onclick="goPage('${encArg(catId)}','${encArg(query)}',${page-1})">Previous</button>`:''}
 <span class="muted">Page ${data.page} of ${Math.max(1,data.pages)}</span>
 ${page<data.pages?`<button class="btn" onclick="goPage('${encArg(catId)}','${encArg(query)}',${page+1})">Next</button>`:''}</div>`;
 window.scrollTo(0,0);
}
window.goPage=(cat,q,page)=>categoryPage(decodeURIComponent(cat),decodeURIComponent(q),page);
async function browseKind(kind,page=1){
 await probeLocal();
 const data=await api(`/api/catalog?kind=${kind}&sort=recent&page=${page}&limit=48`);
 const cats=(state.config.categories||[]).filter(c=>kind==='series'?c.kind==='series':c.kind!=='series');
 $('#app').innerHTML=`<div class="between"><div><div class="eyebrow">Browse</div><h1 style="font-size:40px">${kind==='series'?'All Series':'All Movies'}</h1></div>${accessPill()}</div>
 <div class="row" style="margin:14px 0">${cats.map(c=>`<a class="catchip" href="#/category/${encodeURIComponent(c.id)}">${esc(c.name||c.id)} <span>${Number(c.count||0).toLocaleString()}</span></a>`).join('')}</div>
 <p class="muted">${data.total.toLocaleString()} title(s), newest first.</p>
 ${data.items.length?`<section class="grid">${data.items.map(card).join('')}</section>`:'<div class="empty">No titles found.</div>'}
 <div class="row" style="justify-content:center;margin-top:30px">
 ${page>1?`<button class="btn" onclick="location.hash='#/${kind==='series'?'series':'movies'}?page=${page-1}'">Previous</button>`:''}
 <span class="muted">Page ${data.page} of ${Math.max(1,data.pages)}</span>
 ${page<data.pages?`<button class="btn" onclick="location.hash='#/${kind==='series'?'series':'movies'}?page=${page+1}'">Next</button>`:''}</div>`;
 window.scrollTo(0,0);
}
async function itemPage(id,seasonName){
 await probeLocal();
 const {item}=await api(`/api/item/${encodeURIComponent(id)}`);
 const seasons=Object.keys(item.seasons||{});const season=seasonName&&seasons.includes(seasonName)?seasonName:seasons[0];
 const disabled=!canPlay();
 const fileButtons=file=>{
  const localUrl=''; // Direct links are delivered inside the local playlist.
  const remoteDownload=state.user?.token?`/download/${encodeURIComponent(file.id)}?token=${encodeURIComponent(state.user.token)}`:'#';
  const epPlaylist=state.local?`/playlist/episode/${encodeURIComponent(file.id)}.m3u?mode=local`:`/playlist/episode/${encodeURIComponent(file.id)}.m3u?token=${encodeURIComponent(state.user?.token||'')}`;
  return `<div class="row"><button class="btn primary small" ${disabled?'disabled':''} onclick="location.href='${epPlaylist}'">▶ Playlist</button>
  ${state.local?'':`<button class="btn small" ${disabled?'disabled':''} onclick="location.href='${remoteDownload}'">Download</button>`}</div>`;
 };
 $('#app').innerHTML=`<div class="detail">${posterHtml(item,'bigposter')}<section>
 ${accessPill()}<h1>${esc(item.title)} ${item.year?`<span style="color:#8d99ad;font-size:28px">(${esc(item.year)})</span>`:''}</h1>
 <div class="tags"><span class="tag">${esc(item.categoryName)}</span>${(item.tags||[]).map(t=>`<span class="tag">${esc(t)}</span>`).join('')}${item.kind==='series'?`<span class="tag">${item.seasonCount} Season(s)</span>`:''}</div>
 <p class="muted">${item.kind==='series'?'Download the single-series playlist and open it in VLC to stream its episodes.':'Download the single-movie playlist and open it in VLC to stream the original file.'} Overall playlists are restricted to administrators.</p>
 <div class="file"><div><b>${item.kind==='series'?'Single Series Playlist':'Single Movie Playlist'}</b><div class="meta">${state.local?'Direct local link · No proxy load':'Secure proxy link · Administrator-approved access required'}</div></div>
 <div class="row"><button class="btn primary" ${disabled?'disabled':''} onclick="location.href='${playlistUrl(item)}'">▶ Download Playlist</button>
 <button class="btn" ${disabled?'disabled':''} onclick="copyText(location.origin+'${playlistUrl(item)}')">Copy Playlist URL</button></div></div>
 ${(item.versions&&item.versions.length>1)?`<h2 style="margin:26px 0 6px">Versions</h2>
 <p class="muted">This title is available in ${item.versions.length} versions on DhakaFlix. The playlist above uses the best version; choose any version below if you prefer a different quality.</p>
 ${item.versions.map(v=>`<div class="file"><div><b>${esc(v.categoryName)}${v.isCanonical?' · Best Version':''}</b>
 <div class="meta">${esc((v.tags||[]).join(' · '))}${v.kind==='series'?` · ${v.seasonCount} season(s)`:` · ${fmtBytes(v.size)}`}${v.added?` · Added ${new Date(v.added*1000).toLocaleDateString('en-GB')}`:''}</div></div>
 <div class="row"><button class="btn ${v.isCanonical?'primary':''} small" ${disabled?'disabled':''} onclick="downloadPlaylist('${encodeURIComponent(v.id)}')">▶ Playlist</button>
 ${v.isCanonical?'':`<a class="btn small ghost" href="#/item/${encodeURIComponent(v.id)}">Open</a>`}</div></div>`).join('')}`:''}
 ${item.kind!=='series'?(item.files||[]).map(f=>`<div class="file"><div><b>${esc(f.name)}</b><div class="meta">${fmtBytes(f.size)} · Original file · VLC supported</div></div>${fileButtons(f)}</div>`).join(''):`
 <div class="tabs">${seasons.map(s=>`<button class="tab ${s===season?'active':''}" onclick="location.hash='#/item/${encArg(item.id)}?season=${encArg(s)}'">${esc(s)}</button>`).join('')}</div>
 ${(item.seasons[season]||[]).map((ep,i)=>`<div class="ep"><span class="epnum">E${String(i+1).padStart(2,'0')}</span><div style="flex:1;min-width:220px"><b>${esc(ep.name)}</b><div class="meta">${fmtBytes(ep.size)}</div></div>${fileButtons(ep)}</div>`).join('')||'<div class="empty">No episodes are indexed for this season yet.</div>'}`}
 </section></div>`;
}
function authPage(mode){
 const isLogin=mode==='login';
 $('#app').innerHTML=`<div class="auth" style="grid-template-columns:minmax(320px,520px);justify-content:center"><section class="card" style="padding:30px">
 <div class="eyebrow">${isLogin?'Welcome Back':'New User'}</div><h2 style="margin-top:10px">${isLogin?'Sign In':'Create Account'}</h2>
 <form id="auth-form">
 ${isLogin?'':`<div class="field"><label>Full Name</label><input class="input" name="name" required autocomplete="name"></div>`}
 <div class="field"><label>${isLogin?'Mobile Number / Username':'Mobile Number'}</label><input class="input" name="mobile" required autocomplete="username"></div>
 <div class="field"><label>Password</label><input class="input" name="password" type="password" required autocomplete="${isLogin?'current-password':'new-password'}"></div>
 <button class="btn primary" style="width:100%">${isLogin?'Sign In':'Create Free Account'}</button></form>
 <p class="muted">${isLogin?'Guests can access all local content for free without signing in.':'Creating an account does not automatically enable remote access. Remote access must be manually activated by the administrator.'}</p>
 <p class="muted">${isLogin?'New here? <a href="#/register" style="color:#fbbf24">Create an account</a>':'Already registered? <a href="#/login" style="color:#fbbf24">Sign in</a>'}</p>
 </section></div>`;
 $('#auth-form').onsubmit=async e=>{e.preventDefault();const body=Object.fromEntries(new FormData(e.target));
  try{
   if(isLogin){const data=await api('/api/login',{method:'POST',body:JSON.stringify(body)});state.user=data.user;renderChrome();
    if(state.user.mustChangePassword){location.hash='#/change-password';}else{toast(`Welcome, ${state.user.name}.`);location.hash=state.user.role==='admin'?'#/admin':'#/account';}
   }else{await api('/api/register',{method:'POST',body:JSON.stringify(body)});toast('Account created. Please sign in.');location.hash='#/login';}
  }catch(err){toast(err.message);}};
}
function changePasswordPage(){
 if(!state.user)return location.hash='#/login';
 $('#app').innerHTML=`<div class="auth" style="grid-template-columns:minmax(320px,520px);justify-content:center"><section class="card" style="padding:30px">
 <div class="eyebrow">Security</div><h2 style="margin-top:10px">Change Password</h2>
 <p class="muted">Please replace the default password before continuing.</p>
 <form id="pw-form"><div class="field"><label>Current Password</label><input class="input" name="currentPassword" type="password" required></div>
 <div class="field"><label>New Password</label><input class="input" name="newPassword" type="password" required minlength="8"></div>
 <button class="btn primary" style="width:100%">Update Password</button></form></section></div>`;
 $('#pw-form').onsubmit=async e=>{e.preventDefault();try{await api('/api/change-password',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});state.user.mustChangePassword=false;toast('Password updated.');location.hash=state.user.role==='admin'?'#/admin':'#/account';}catch(err){toast(err.message);}};
}
async function accountPage(){
 if(!state.user)return location.hash='#/login';
 await probeLocal();const u=state.user;
 $('#app').innerHTML=`<div class="between"><div><div class="eyebrow">User Dashboard</div><h1 style="font-size:38px">Welcome, ${esc(u.name)}</h1></div>${accessPill()}</div>
 <div class="stats">
 <div class="card"><div class="statnum" style="color:#4ade80">Free</div><div class="label">Local Access</div></div>
 <div class="card"><div class="statnum" style="color:${u.remoteActive?'#4ade80':'#fbbf24'}">${u.remoteActive?'Active':'Pending'}</div><div class="label">Remote Subscription</div></div>
 <div class="card"><div class="statnum" style="font-size:22px;padding-top:8px">${u.expiresAt?new Date(u.expiresAt).toLocaleDateString('en-GB'):'—'}</div><div class="label">Expiry Date</div></div>
 <div class="card"><div class="statnum">${u.streamLimit}</div><div class="label">Concurrent Stream Limit</div></div></div>
 <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:18px">
 <section class="card"><h2>Remote Access</h2><p class="muted">${u.remoteActive?'Your remote access is active. Open any movie or series and download its single-title playlist for VLC.':'Contact the administrator to request access from outside your local network. Proxy playlists will become available after manual activation.'}</p>
 <a class="btn primary" href="#/">Browse Catalog</a></section>
 <section class="card"><h2>My Token</h2><div class="between"><span>Token Status</span><span class="badge ${u.remoteActive&&u.tokenEnabled?'b-green':'b-amber'}">${u.remoteActive&&u.tokenEnabled?'Active':'Waiting Activation'}</span></div>
 <div class="code" style="margin:16px 0">${u.token?esc(u.token):'Your token will appear here after administrator activation.'}</div>
 ${u.token?`<button class="btn" onclick="copyText('${esc(u.token)}')">Copy Token</button>`:''}
 <p class="muted">Regular users can access single-movie and single-series playlists only. Overall playlists are restricted to administrators.</p></section></div>`;
}
function adminShell(active,content){
 return `<div class="layout"><aside class="side">
 <a class="${active==='dashboard'?'active':''}" href="#/admin">Dashboard</a>
 <a class="${active==='users'?'active':''}" href="#/admin/users">Users & Tokens</a>
 <a class="${active==='playlists'?'active':''}" href="#/admin/playlists">Overall Playlists</a>
 <a href="#/">View Site</a></aside><main class="main">${content}</main></div>`;
}
async function adminPage(){
 if(state.user?.role!=='admin')return location.hash='#/login';
 const s=await api('/api/admin/stats');
 $('#app').innerHTML=adminShell('dashboard',`<div class="between"><div><div class="eyebrow">Admin Panel</div><h1 style="font-size:38px">Dashboard</h1></div><span class="pill"><i class="dot"></i>SQLite Connected</span></div>
 <div class="stats">
 <div class="card"><div class="statnum">${s.users}</div><div class="label">Total Users</div></div>
 <div class="card"><div class="statnum">${s.remoteActive}</div><div class="label">Remote Active</div></div>
 <div class="card"><div class="statnum">${s.activeStreams}</div><div class="label">Active Streams</div></div>
 <div class="card"><div class="statnum">${Number(s.catalogTitles).toLocaleString()}</div><div class="label">Catalog Titles${s.catalogEntries?` · ${Number(s.catalogEntries).toLocaleString()} entries grouped`:''}</div></div></div>
 <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:18px">
 <section class="card"><h2>Active Streams</h2>${s.streams.length?s.streams.map(x=>`<div class="between" style="padding:13px 0;border-bottom:1px solid #202a3a"><div><b>${esc(x.mobile||'Unknown')}</b><div class="meta">${esc(x.title||'')} · ${esc(x.ip||'')}</div></div><button class="btn red small" onclick="stopStream('${x.id}')">Stop</button></div>`).join(''):'<p class="muted">No streams are active right now.</p>'}</section>
 <section class="card"><h2>System</h2>
 <div class="between"><span>Database</span><b>SQLite (WAL)</b></div>
 <div class="between" style="margin:14px 0"><span>Catalog Loaded</span><b>${new Date(s.catalogLoadedAt).toLocaleString('en-GB')}</b></div>
 <div class="between" style="margin:14px 0"><span>Catalog Generated</span><b>${esc(s.catalogGeneratedAt||'—')}</b></div>
 <div class="between" style="margin:14px 0"><span>Auto Refresh</span><b>${s.catalogRefresh?.intervalHours>0?`Every ${s.catalogRefresh.intervalHours} hours`:'Disabled'}</b></div>
 <div class="between" style="margin:14px 0"><span>Last Refresh</span><b>${s.catalogRefresh?.running?'Running now…':esc(s.catalogRefresh?.lastResult||'Not run yet')}${s.catalogRefresh?.lastFinishedAt?` · ${new Date(s.catalogRefresh.lastFinishedAt).toLocaleString('en-GB')}`:''}</b></div>
 ${s.catalogRefresh?.lastError?`<div class="note" style="margin:14px 0">Last refresh failed: ${esc(s.catalogRefresh.lastError)}</div>`:''}
 <div class="between"><span>Overall Playlists</span><b>Admin Only</b></div>
 <div class="row" style="margin-top:20px"><button class="btn primary" ${s.catalogRefresh?.running?'disabled':''} onclick="refreshCatalog()">${s.catalogRefresh?.running?'Refreshing…':'Refresh Catalog Now'}</button><button class="btn" onclick="reloadCatalog()">Reload Catalog</button><a class="btn" href="#/admin/playlists">Overall Playlists</a></div></section></div>`);
 if(s.catalogRefresh?.running)setTimeout(()=>{if((location.hash||'').startsWith('#/admin')&&!location.hash.includes('users')&&!location.hash.includes('playlists'))adminPage();},8000);
}
window.stopStream=async id=>{await api('/api/admin/stop-stream',{method:'POST',body:JSON.stringify({sessionId:id})});toast('Stream stopped.');adminPage();};
window.reloadCatalog=async()=>{const d=await api('/api/admin/reload-catalog',{method:'POST',body:'{}'});toast(`Catalog reloaded: ${d.titles.toLocaleString()} titles.`);adminPage();};
window.refreshCatalog=async()=>{try{const d=await api('/api/admin/refresh-catalog',{method:'POST',body:'{}'});toast(d.alreadyRunning?'Catalog refresh is already running.':'Catalog refresh started. New titles will appear when it finishes.');adminPage();}catch(e){toast(e.message);}};
async function adminUsers(){
 if(state.user?.role!=='admin')return location.hash='#/login';
 const {users}=await api('/api/admin/users');
 const badge=(text,cls)=>`<span class="badge ${cls}">${text}</span>`;
 $('#app').innerHTML=adminShell('users',`<div class="between"><div><div class="eyebrow">Admin Panel</div><h1 style="font-size:38px">Users & Tokens</h1></div></div>
 <div class="tablewrap"><table class="table"><tr><th>User</th><th>Local Access</th><th>Remote Subscription</th><th>Token</th><th>Expiry</th><th>Streams</th><th>Activate</th><th>Actions</th></tr>
 ${users.map(u=>`<tr><td><b>${esc(u.name)}</b><div class="meta">${esc(u.mobile)} · ${esc(u.role)}</div></td>
 <td>${badge('Free','b-green')}</td>
 <td>${u.role==='admin'?badge('Administrator','b-blue'):u.status==='active'&&(!u.expires_at||new Date(u.expires_at)>new Date())?badge('Active','b-green'):u.status==='pending'?badge('Pending','b-amber'):badge('Inactive','b-red')}</td>
 <td>${u.token_enabled?badge('Active','b-green'):badge('Disabled','b-red')}<div class="meta">${u.last_used_at?`Last used ${new Date(u.last_used_at).toLocaleString('en-GB')}`:'Never used'}</div></td>
 <td>${u.expires_at?new Date(u.expires_at).toLocaleDateString('en-GB'):'—'}</td><td>${u.active_streams} / ${u.stream_limit||1}</td>
 <td><div class="row"><input class="small-input" id="days-${u.id}" type="number" value="30" min="1" title="Days"><input class="small-input" id="limit-${u.id}" type="number" value="${u.stream_limit||1}" min="1" title="Stream limit"><button class="btn green small" onclick="adminAction(${u.id},'activate')">Activate Manually</button></div></td>
 <td><div class="row">
 <button class="btn red small" onclick="adminAction(${u.id},'token-disable')">Disable Token</button>
 <button class="btn small" onclick="adminAction(${u.id},'token-enable')">Enable</button>
 <button class="btn small" onclick="adminAction(${u.id},'token-regenerate')">Regenerate</button>
 <button class="btn ghost small" onclick="adminAction(${u.id},'deactivate')">Deactivate</button></div></td></tr>`).join('')}
 </table></div>
 <div class="note" style="margin-top:18px">Disabling a token immediately stops the user’s remote playlists and proxy streams. Free local access remains unchanged.</div>`);
}
window.adminAction=async(id,action)=>{
 const body=action==='activate'?{days:Number(document.getElementById(`days-${id}`).value),streamLimit:Number(document.getElementById(`limit-${id}`).value)}:{};
 try{await api(`/api/admin/users/${id}/${action}`,{method:'POST',body:JSON.stringify(body)});toast('Updated successfully.');adminUsers();}catch(e){toast(e.message);}
};
async function adminPlaylists(){
 if(state.user?.role!=='admin')return location.hash='#/login';
 const s=await api('/api/admin/stats');const token=s.adminPlaylistToken;
 const rows=[['all-movies','All Movies','Every movie file in the catalog'],['all-series','All Series','Every episode in the catalog'],
 ...(state.config.categories||[]).map(c=>[c.id,c.name||c.shortName||c.id,`${c.count?.toLocaleString()||''} title(s)`])];
 $('#app').innerHTML=adminShell('playlists',`<div class="between"><div><div class="eyebrow">Admin Only</div><h1 style="font-size:38px">Overall M3U Playlists</h1></div><span class="pill amber"><i class="dot"></i>Auto Update On</span></div>
 <p class="muted">Overall playlists are restricted to administrators and require an admin token. Playlist URLs always return the latest catalog after each update.</p>
 ${rows.map(r=>{const url=`${location.origin}/admin/playlist/${r[0]}.m3u?token=${encodeURIComponent(token)}`;return `<div class="file"><div><b>${esc(r[1])}.m3u</b><div class="meta">${esc(r[2])}</div></div><div class="row"><button class="btn primary" onclick="copyText('${url}')">Copy URL</button><button class="btn" onclick="location.href='${url}'">Download</button></div></div>`;}).join('')}
 <section class="card"><h3>Admin Playlist Token</h3><div class="code">${esc(token)}</div><div class="row" style="margin-top:14px"><button class="btn" onclick="copyText('${esc(token)}')">Copy Token</button><button class="btn red" onclick="regenAdminToken()">Regenerate Token</button></div></section>`);
}
window.regenAdminToken=async()=>{await api('/api/admin/regenerate-playlist-token',{method:'POST',body:'{}'});toast('Admin playlist token regenerated.');adminPlaylists();};
async function route(){
 stopSlider();
 const raw=(location.hash||'#/').slice(1);const [pathPart,queryPart]=raw.split('?');const seg=pathPart.split('/').filter(Boolean).map(decodeURIComponent);const params=new URLSearchParams(queryPart||'');
 if(state.user?.mustChangePassword&&seg[0]!=='change-password'){location.hash='#/change-password';return changePasswordPage();}
 try{
  if(seg.length===0)return home();
  if(seg[0]==='category')return categoryPage(seg[1]||'',params.get('q')||'',Number(params.get('page')||1));
  if(seg[0]==='movies')return browseKind('movie',Number(params.get('page')||1));
  if(seg[0]==='series')return browseKind('series',Number(params.get('page')||1));
  if(seg[0]==='search')return categoryPage('',params.get('q')||'',1);
  if(seg[0]==='item')return itemPage(seg[1],params.get('season'));
  if(seg[0]==='login')return authPage('login');
  if(seg[0]==='register')return authPage('register');
  if(seg[0]==='change-password')return changePasswordPage();
  if(seg[0]==='account')return accountPage();
  if(seg[0]==='admin'&&seg[1]==='users')return adminUsers();
  if(seg[0]==='admin'&&seg[1]==='playlists')return adminPlaylists();
  if(seg[0]==='admin')return adminPage();
  return home();
 }catch(e){$('#app').innerHTML=`<div class="empty"><h2>Something went wrong</h2><p>${esc(e.message)}</p><a class="btn primary" href="#/">Return Home</a></div>`;}
}
$('#search-form').onsubmit=e=>{e.preventDefault();location.hash=`#/search?q=${encodeURIComponent($('#search-input').value.trim())}`;route();};
window.addEventListener('hashchange',route);
(async()=>{
 const [config,me]=await Promise.all([api('/api/config'),api('/api/me')]);
 state.config=config;state.user=me.user;renderChrome();route();
})();
