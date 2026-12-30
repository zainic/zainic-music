import {LocalAudioCache} from './local-cache.js';
import {demoAudioResponse} from './demo-audio.js';
const $=id=>document.getElementById(id),audio=$('audio');
let tracks=[],trackMap=new Map(),clientDemo=false,visibleLimit=200,playlists=[],queue=[],history=[],current=null,page='player',playlistIds=[],cache={},lyrics=[],activeLine=-2,revision=0,shuffle=false,repeat=false,loading=false,toastTimer,context,analyser,frequency,wave;
let lyricController=null,lyricState='idle',lyricError='';
const find=id=>trackMap.get(id),fmt=n=>Number.isFinite(n)?`${Math.floor(n/60)}:${String(Math.floor(n%60)).padStart(2,'0')}`:'0:00';
async function api(path,method='GET',data,signal){const r=await fetch('/api/'+path,{method,signal,headers:{'Content-Type':'application/json'},...(data!==undefined?{body:JSON.stringify(data)}:{})});let out;try{out=await r.json()}catch{throw Error(r.status===401?'Authentication required':'Server returned an unexpected response ('+r.status+')')}if(!r.ok)throw Error(out.error||'Request failed');return out}
function toast(msg){$('toast').textContent=msg;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,5000)}
function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e}
function button(text,title,fn){const b=el('button','',text);b.title=title;b.setAttribute('aria-label',title);b.onclick=fn;return b}
function artClass(id){return 'v'+([...String(id||'')].reduce((n,c)=>n+c.charCodeAt(0),0)%4)}
function setArt(e,id){e.classList.remove('v0','v1','v2','v3');e.classList.add(artClass(id))}
function upcoming(){return repeat?null:queue[0]||null}
const localCache = new LocalAudioCache({
  onChange:()=>scheduleCacheUpdate(),
  fetcher:(url,options)=>clientDemo?demoAudioResponse(decodeURIComponent(url.split('/').pop()),options.signal):fetch(url,options)
});
let cacheUpdatePending=false;
function scheduleCacheUpdate(){
 if(cacheUpdatePending)return;
 cacheUpdatePending=true;
 requestAnimationFrame(()=>{cacheUpdatePending=false;pollCache()});
}
function refreshPrefetch(){
 const t=find(current),next=find(upcoming());
 localCache.retain(t,next);
 if(!t||loading||!next||localCache.status(t)!=='ready')return;
 localCache.ensure(next).catch(e=>{if(e.name!=='AbortError'&&upcoming()===next.id&&current===t.id)toast('Next track will download when selected: '+e.message)});
}
function addQueue(id){queue.push(id);if(shuffle)shuffleTail();renderList();refreshPrefetch();toast('Added to queue')}
function shuffleTail(){for(let i=queue.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[queue[i],queue[j]]=[queue[j],queue[i]]}}
async function loadLibrary(){
 const d=await api('library'),old=find(current);
 let rows=[...d.tracks],cursor=d.nextCursor,pages=0;
 while(cursor){
   if(++pages>100)throw Error('Library exceeds the supported page count');
   const part=await api('library?cursor='+encodeURIComponent(cursor));
   rows.push(...part.tracks);cursor=part.nextCursor;
 }
 rows.sort((a,b)=>a.artist.localeCompare(b.artist)||a.title.localeCompare(b.title));
 tracks=rows;trackMap=new Map(rows.map(t=>[t.id,t]));playlists=d.playlists;clientDemo=!!d.clientDemo;
 if(current&&(!find(current)||old?.modified!==find(current)?.modified))stopPlayback();
 queue=queue.filter(id=>find(id));
 $('sourceName').textContent=d.demo?'Demo library':'Google Drive';$('sourceState').textContent=d.demo?'Local generated audio':`${tracks.length} indexed tracks`; $('adminMode').textContent=d.demo?'DEMO MODE':'DRIVE MODE';renderPlaylists();renderList();renderTrack();refreshPrefetch();
}
function renderPlaylists(){const root=$('playlists');root.replaceChildren();for(const p of playlists){const b=button('♫  '+p.name,'Open '+p.name,()=>setPage('playlist:'+p.id));b.classList.toggle('active',page==='playlist:'+p.id);root.append(b)}}
async function setPage(p){page=p;visibleLimit=200;$('search').value='';document.querySelectorAll('[data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===p));renderPlaylists();$('stage').hidden=p!=='player';$('collection').hidden=p==='admin';$('admin').hidden=p!=='admin';$('eyebrow').textContent=p==='player'?'THE LISTENING ROOM':p==='admin'?'ZAINIC CONTROL CENTER':'YOUR COLLECTION';let name=playlists.find(x=>p==='playlist:'+x.id)?.name;$('heading').textContent=p==='player'?'Feel every frequency.':p==='library'?'Your music library.':p==='liked'?'Your favorites.':p==='admin'?'Settings.':name||'Playlist';$('subtitle').textContent=p==='player'?'Your music. Your cloud. Your atmosphere.':p==='admin'?'Manage your cloud library and browser cache.':'Discover, organize, and listen to your collection.';$('listTitle').textContent=p==='player'?'Up next / QUEUE':p==='library'?'All tracks':p==='liked'?'Liked songs':name||'Playlist';$('listDesc').textContent=p==='player'?'The next track is buffered on this device while you listen.':'Select a track to play, or add it to your queue.';$('listToggle').textContent=p==='player'?'View library ↗':'Back to player';$('playAll').hidden=p==='player'||p==='admin';$('deletePlaylist').hidden=!p.startsWith('playlist:');if(p.startsWith('playlist:')){try{playlistIds=await api('playlists/'+p.split(':')[1]);if(page!==p)return}catch(e){toast(e.message);playlistIds=[]}}if(p==='admin'){try{const d=await api('admin');$('folders').value=d.folders.join('\n');await pollCache()}catch(e){toast(e.message)}}renderList()}
function displayed(){const q=$('search').value.trim().toLowerCase();if(q)return tracks.filter(t=>(t.title+' '+t.artist).toLowerCase().includes(q)).map(t=>t.id);if(page==='player')return queue;if(page==='liked')return tracks.filter(t=>t.favorite).map(t=>t.id);if(page.startsWith('playlist:'))return playlistIds;return tracks.map(t=>t.id)}
function renderList(){const root=$('trackList');root.replaceChildren();const ids=displayed(),isQueue=page==='player'&&!$('search').value;ids.slice(0,visibleLimit).forEach((id,i)=>{const t=find(id);if(!t)return;const row=el('div','song'+(id===current?' current':'')),index=el('span','songindex',id===current?'♫':String(i+1)),main=el('button','songmain'),art=el('div','art '+artClass(id)),text=el('div');text.append(el('div','songname',t.title),el('div','songartist',t.artist+(t.hasLyrics?' · Lyrics':'')));main.append(art,text);main.onclick=()=>{if(isQueue)queue.splice(i,1);selectTrack(id)};const state=cache[id],status=el('span','songstatus'+(state==='ready'?' ready':''),id===current?'● Current':state==='ready'?'● Buffered':state==='loading'?'↓ Fetching':'☁ Cloud');const actions=el('div','songactions');if(isQueue){actions.append(button('↑','Move up',()=>{if(i>0){[queue[i-1],queue[i]]=[queue[i],queue[i-1]];renderList();refreshPrefetch()}}),button('↓','Move down',()=>{if(i<queue.length-1){[queue[i+1],queue[i]]=[queue[i],queue[i+1]];renderList();refreshPrefetch()}}),button('×','Remove from queue',()=>{queue.splice(i,1);renderList();refreshPrefetch()}))}else{actions.append(button('+','Add to queue',()=>addQueue(id)),button(t.favorite?'♥':'♡','Toggle favorite',()=>toggleFavorite(id)),button('⋯','Playlist options',()=>openAdd(id)))}row.append(index,main,status,actions);root.append(row)});if(ids.length>visibleLimit){const more=button('Show more tracks ('+Math.min(visibleLimit,ids.length)+' of '+ids.length+')','Show more tracks',()=>{visibleLimit+=200;renderList()});more.className='textbutton moretracks';root.append(more)}if(!ids.length)root.append(el('p','empty',isQueue?'Queue is empty. Add a few songs from your library.':'No matching tracks.'))}
function renderTrack(){const t=find(current);$('trackTitle').textContent=t?.title||'Choose a track';$('trackArtist').textContent=t?.artist||'Your listening room is ready';$('miniTitle').textContent=t?.title||'Nothing playing';$('miniArtist').textContent=t?.artist||'Select a song';$('favorite').textContent=t?.favorite?'♥':'♡';$('favorite').classList.toggle('on',!!t?.favorite);$('favorite').disabled=!t;$('reloadLyrics').disabled=!t||!t.hasLyrics;setArt($('mainArt'),current);setArt($('miniArt'),current)}
function state(text){$('playStatus').textContent=text;$('vizState').textContent=text.replace('● ','')}
function setupAudio(){if(!context){const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;context=new AC();const source=context.createMediaElementSource(audio);analyser=context.createAnalyser();analyser.fftSize=2048;analyser.smoothingTimeConstant=.82;source.connect(analyser);analyser.connect(context.destination);frequency=new Uint8Array(analyser.frequencyBinCount);wave=new Uint8Array(analyser.fftSize)}if(context.state==='suspended')context.resume().catch(()=>{})}
async function playAudio(){setupAudio();try{await audio.play()}catch(e){if(e.name!=='AbortError'){state('● READY — PRESS PLAY');toast('Press play to start audio.')}}}
async function selectTrack(id,{remember=true}={}){
 const track=find(id);if(!track)return;
 setupAudio();const rev=++revision;if(current&&current!==id&&remember)history.push(current);
 // Detach old audio before revoking its Blob URL.
 audio.pause();audio.removeAttribute('src');audio.load();
 current=id;loading=true;lyrics=[];activeLine=-2;lyricState='idle';
 localCache.retain(track,find(upcoming()));
 renderTrack();renderList();void loadLyrics();
 state(localCache.status(track)==='ready'?'● LOCAL CACHE READY':'↓ DOWNLOADING TO DEVICE');
 $('seek').value=0;$('elapsed').textContent=$('duration').textContent='0:00';setPage('player');
 try{
   const url=await localCache.ensure(track);
   if(rev!==revision)return;
   audio.src=url;state('● CACHED ON DEVICE');loading=false;void playAudio();
   refreshPrefetch();pollCache();
 }catch(e){if(rev===revision){loading=false;state('● DOWNLOAD FAILED');toast(e.message);pollCache()}}
}
function stopPlayback(){
 ++revision;lyricController?.abort();lyricController=null;lyricState='idle';audio.pause();audio.removeAttribute('src');audio.load();current=null;loading=false;lyrics=[];
 localCache.clear();renderTrack();renderLyrics();renderList();state('● IDLE');pollCache();
}
function nextTrack(manual=true){if(!manual&&repeat&&current){audio.currentTime=0;playAudio();return}if(queue.length){const id=queue.shift();selectTrack(id)}else{stopPlayback();if(manual)toast('Queue is empty')}}
function previous(){if(audio.currentTime>3){audio.currentTime=0;return}const id=history.pop();if(id){if(current)queue.unshift(current);selectTrack(id,{remember:false})}else if(current)audio.currentTime=0}
async function toggleFavorite(id){const t=find(id);if(!t)return;try{await api('favorites','POST',{id,favorite:!t.favorite});t.favorite=t.favorite?0:1;renderList();renderTrack()}catch(e){toast(e.message)}}
async function loadLyrics(){
 lyricController?.abort();
 const id=current,t=find(id);
 lyrics=[];lyricError='';lyricState=t?.hasLyrics?'loading':'idle';renderLyrics();
 if(!t?.hasLyrics)return;
 const controller=new AbortController();lyricController=controller;
 try{
  const lines=await api('lyrics/'+encodeURIComponent(id),'GET',undefined,controller.signal);
  if(controller.signal.aborted||current!==id)return;
  lyrics=lines;lyricState='ready';renderLyrics();
 }catch(e){
  if(controller.signal.aborted||current!==id)return;
  lyricState='error';lyricError=e.message;renderLyrics();
 }
}
function renderLyrics(){
 const root=$('lyrics');root.replaceChildren();activeLine=-2;
 $('lyricStatus').textContent=lyricState==='loading'?'LOADING':lyricState==='error'?'UNAVAILABLE':lyrics.length?'SYNCED':'NO LYRICS';
 $('reloadLyrics').disabled=!find(current)?.hasLyrics||lyricState==='loading';
 if(!lyrics.length){
  const message=!current?'Select a track to see its lyrics.':lyricState==='loading'?'Loading lyrics from your library…':lyricState==='error'?lyricError:'No matching lyrics. Add a same-name JSON, TXT or LRC file to the song’s Drive folder, then refresh the library.';
  root.append(el('p','empty',message));return;
 }
 for(const line of lyrics){const b=el('button','lyric',line.text||'♪');b.title=fmt(line.time);b.onclick=()=>{if(Number.isFinite(audio.duration))audio.currentTime=Math.min(line.time,audio.duration)};root.append(b)}
 syncLyrics();
}
function syncLyrics(){let i=-1;for(let n=0;n<lyrics.length&&lyrics[n].time<=audio.currentTime;n++)i=n;if(i===activeLine)return;activeLine=i;const nodes=$('lyrics').children;for(let n=0;n<nodes.length;n++){nodes[n].classList.toggle('active',n===i);nodes[n].classList.toggle('near',Math.abs(n-i)===1)}if(i>=0){const root=$('lyrics'),node=nodes[i];root.scrollTo({top:node.offsetTop-root.clientHeight/2+node.offsetHeight/2,behavior:'smooth'})}}
function pollCache(){
 const d=localCache.report();
 const nextCache=Object.fromEntries(d.tracks.map(t=>[t.id,t.state]));
 const changed=JSON.stringify(cache)!==JSON.stringify(nextCache);cache=nextCache;
 $('cacheSize').textContent=(d.bytes/1048576).toFixed(1)+' MB';
 $('cacheMeter').style.width=Math.min(100,d.bytes/d.maxBytes*100)+'%';
 $('cacheCount').textContent=d.tracks.length+' local tracks';
 const root=$('cacheDetails');root.replaceChildren(el('p','',`${(d.bytes/1048576).toFixed(1)} / ${(d.maxBytes/1048576).toFixed(0)} MB · This browser tab`));
 for(const t of d.tracks)root.append(el('div','cacheitem',`${find(t.id)?.title||t.id} · ${t.state} · ${(t.bytes/1048576).toFixed(1)} MB`));
 if(changed)renderList();
}
function openAdd(id){const root=$('addOptions');root.replaceChildren();if(page.startsWith('playlist:')){root.append(button('Remove from this playlist','Remove track',async()=>{try{const p=page.split(':')[1];await api('playlists/'+p,'PUT',{tracks:playlistIds.filter(x=>x!==id)});$('addDialog').close();await setPage(page)}catch(e){toast(e.message)}}))}for(const p of playlists){root.append(button('＋ '+p.name,'Add to '+p.name,async()=>{try{const ids=await api('playlists/'+p.id);await api('playlists/'+p.id,'PUT',{tracks:[...ids,id]});$('addDialog').close();toast('Added to '+p.name);if(page==='playlist:'+p.id)setPage(page)}catch(e){toast(e.message)}}))}if(!playlists.length)root.append(el('p','','Create a playlist using the + in the sidebar first.'));$('addDialog').showModal()}
$('closeAdd').onclick=()=>$('addDialog').close();$('newPlaylist').onclick=()=>{$('playlistName').value='';$('playlistDialog').showModal()};$('cancelPlaylist').onclick=()=>$('playlistDialog').close();$('playlistForm').onsubmit=async e=>{e.preventDefault();try{const p=await api('playlists','POST',{name:$('playlistName').value});$('playlistDialog').close();await loadLibrary();setPage('playlist:'+p.id)}catch(e){toast(e.message)}};
document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>setPage(b.dataset.page));$('profile').onclick=()=>setPage('admin');$('queueButton').onclick=()=>setPage('player');$('listToggle').onclick=()=>setPage(page==='player'?'library':'player');$('search').oninput=()=>{visibleLimit=200;if(page==='admin'){setPage('library');return}renderList()};$('playAll').onclick=()=>{const ids=[...displayed()];if(!ids.length)return;queue=ids.slice(1);if(shuffle)shuffleTail();selectTrack(ids[0])};$('favorite').onclick=()=>toggleFavorite(current);$('play').onclick=()=>{if(loading)return;if(!current){const id=queue.shift()||tracks[0]?.id;if(id)selectTrack(id);else toast('No music available');return}if(!audio.src){selectTrack(current);return}if(audio.paused)playAudio();else audio.pause()};$('next').onclick=()=>nextTrack();$('prev').onclick=previous;$('shuffle').onclick=()=>{shuffle=!shuffle;$('shuffle').classList.toggle('on',shuffle);$('shuffle').setAttribute('aria-pressed',shuffle);if(shuffle)shuffleTail();renderList();refreshPrefetch()};$('repeat').onclick=()=>{repeat=!repeat;$('repeat').classList.toggle('on',repeat);$('repeat').setAttribute('aria-pressed',repeat);refreshPrefetch()};$('stop').onclick=stopPlayback;$('seek').oninput=()=>{if(Number.isFinite(audio.duration))audio.currentTime=Number($('seek').value)};$('volume').oninput=()=>{audio.volume=Number($('volume').value);audio.muted=false;$('mute').textContent='◖))'};$('mute').onclick=()=>{audio.muted=!audio.muted;$('mute').textContent=audio.muted?'×':'◖))'};audio.volume=.75;
audio.onplay=()=>{$('play').textContent='Ⅱ';state('● PLAYING FROM DEVICE')};audio.onpause=()=>{$('play').textContent='▶';if(current&&!loading)state('● PAUSED')};audio.onended=()=>nextTrack(false);audio.ontimeupdate=()=>{$('elapsed').textContent=fmt(audio.currentTime);$('seek').value=audio.currentTime;syncLyrics()};audio.ondurationchange=()=>{if(Number.isFinite(audio.duration)){$('seek').max=audio.duration;$('duration').textContent=fmt(audio.duration)}};audio.onerror=()=>{if(audio.getAttribute('src')&&!loading){state('● AUDIO ERROR');toast('Audio unavailable or format not supported by this browser.')}};
$('reloadLyrics').onclick=()=>void loadLyrics();
$('sync').onclick=async()=>{
 $('sync').disabled=true;$('syncStatus').textContent='Refreshing library…';
 try{
  const folders=$('folders').value.split(/[\n,]+/).map(x=>x.trim()).filter(Boolean).map(x=>x.match(/\/folders\/([\w-]+)/)?.[1]||x);
  let d=await api('admin/sync','POST',{folders});
  while(d.done===false){
   $('syncStatus').textContent=`Scanning music and lyrics… ${d.count} audio entries found`;
   d=await api('admin/sync','POST',{runId:d.runId,step:d.step});
  }
  $('syncStatus').textContent=`Indexed ${d.count} tracks and matched their available lyrics.`;await loadLibrary();if(current)void loadLyrics();
 }catch(e){$('syncStatus').textContent=e.message}finally{$('sync').disabled=false}
};
$('deletePlaylist').onclick=async()=>{if(!page.startsWith('playlist:')||!confirm('Delete this playlist? Music files are not affected.'))return;try{await api('playlists/'+page.split(':')[1],'DELETE',{});await loadLibrary();setPage('library')}catch(e){toast(e.message)}};
$('fullLyrics').onclick=()=>{if(document.fullscreenElement)document.exitFullscreen();else document.querySelector('.lyricpanel').requestFullscreen?.().catch(e=>toast(e.message))};
$('fullscreen').onclick=()=>{if(document.fullscreenElement)document.exitFullscreen();else $('visual').requestFullscreen?.().catch(e=>toast(e.message))};
setInterval(pollCache,1000);
window.addEventListener('pagehide', e=>{if(!e.persisted){audio.pause();audio.removeAttribute('src');audio.load();localCache.clear()}});
// Canvas visualizer: real FFT spectrum and waveform, plus animated idle ambient mode.
const cv=$('canvas'),ctx=cv.getContext('2d');let frame=0;const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
function draw(){const w=Math.max(1,Math.round(cv.clientWidth* Math.min(devicePixelRatio,2))),h=Math.max(1,Math.round(cv.clientHeight*Math.min(devicePixelRatio,2)));if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h}const cx=w/2,cy=h/2,t=frame*.013;frame+=reduce?.12:audio.paused?.2:1;let bass=0;if(analyser){analyser.getByteFrequencyData(frequency);analyser.getByteTimeDomainData(wave);for(let i=0;i<20;i++)bass+=frequency[i]/255/20}const bg=ctx.createRadialGradient(cx,cy,0,cx,cy,w*.62);bg.addColorStop(0,`rgb(${20+bass*20},${30+bass*12},${54+bass*30})`);bg.addColorStop(.55,'#12132b');bg.addColorStop(1,'#080b15');ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);for(let i=0;i<65;i++){ctx.fillStyle=`rgba(190,210,255,${.1+.13*(.5+.5*Math.sin(i+t))})`;ctx.fillRect((i*139.37)%w,(i*63.71)%h,1.5,1.5)}ctx.globalCompositeOperation='screen';const mode=$('mode').value;const f=i=>analyser&&!audio.paused?frequency[Math.min(frequency.length-1,i)]/255:.1+.08*Math.sin(t+i*.13);if(mode==='spectrum'){const n=56;for(let i=0;i<n;i++){let v=f(Math.floor(Math.pow(i/n,1.9)*400));let bh=Math.max(3,v*h*.8),x=w*.04+i*w*.92/n;ctx.fillStyle=`hsl(${155+i*2.4} 85% 65%)`;ctx.globalAlpha=.8;ctx.fillRect(x,cy-bh/2,w*.62/n,bh);ctx.globalAlpha=.13;ctx.fillRect(x,cy+bh/2+8,w*.62/n,bh*.3)}}else if(mode==='wave'){for(let j=0;j<12;j++){ctx.beginPath();ctx.strokeStyle=`hsl(${155+j*8} 80% 65%)`;ctx.globalAlpha=.35;ctx.lineWidth=1.3;for(let k=0;k<=300;k++){let x=k/300*w;let y=cy+(wave&&!audio.paused?(wave[Math.floor(k/300*(wave.length-1))]-128)/128*h*.55:Math.sin(k*.05+t+j*.1)*h*.08)+Math.sin(k*.024+t+j*.2)*h*(.02+j*.003);k?ctx.lineTo(x,y):ctx.moveTo(x,y)}ctx.stroke()}}else if(mode==='tunnel'){for(let j=0;j<22;j++){const r=((j/22+t*.12)%1)*Math.min(w,h)*.75;ctx.beginPath();ctx.strokeStyle=`hsl(${170+j*5} 85% 68%)`;ctx.globalAlpha=.2+f(j*3)*.5;ctx.lineWidth=1.8;for(let k=0;k<=8;k++){const a=k/8*Math.PI*2+t*.4+r*.004;const x=cx+Math.cos(a)*r*1.4,y=cy+Math.sin(a)*r*.8;k?ctx.lineTo(x,y):ctx.moveTo(x,y)}ctx.stroke()}}else{const g=ctx.createLinearGradient(w*.1,0,w*.9,h);g.addColorStop(0,'#7955ff');g.addColorStop(.48,'#56b7ef');g.addColorStop(1,'#76ffd4');for(let j=0;j<37;j++){ctx.beginPath();ctx.strokeStyle=g;ctx.globalAlpha=.15+j*.009;ctx.lineWidth=1.25;for(let k=0;k<=180;k++){const a=k/180*Math.PI*2,r=Math.min(w,h)*(.23+.07*Math.sin(3*a+t+j*.09)+.035*Math.cos(7*a-t*1.5+j*.12)+.065*f(k*2));let x=cx+Math.cos(a)*r*1.65+Math.sin(a*2+t)*j*.45,y=cy+Math.sin(a)*r*.85+Math.cos(a*3+t)*j*.75;k?ctx.lineTo(x,y):ctx.moveTo(x,y)}ctx.closePath();ctx.stroke()}}ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';requestAnimationFrame(draw)}
loadLibrary().then(()=>pollCache()).catch(e=>toast(e.message));draw();
