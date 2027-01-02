import {LocalAudioCache} from './local-cache.js';
import {demoAudioResponse} from './demo-audio.js';
import {PlaybackQueue,normalizePrefs} from './queue.js';
import {setArt} from './artwork.js';
import {createVisualizer} from './visualizers.js';
import {sortTracks,artistGroups,filenameFields,lyricsJSON,SORTS} from './library-tools.js';
import {setupInstall} from './mobile.js';
import {readResume,saveResume} from './resume.js';
const $=id=>document.getElementById(id),audio=$('audio');
let tracks=[],trackMap=new Map(),clientDemo=false,visibleLimit=200,playlists=[],current=null,page='player',playlistIds=[],cache={},lyrics=[],activeLine=-2,revision=0,pageRevision=0,loading=false,toastTimer,context,analyser,drag=null;
const queue=new PlaybackQueue();
const mobileLayout=matchMedia('(max-width: 760px)');
const appleMobile=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const devicePrefKey='zainic.mobile.v1';
let devicePrefs={batterySaver:mobileLayout.matches,backgroundAudio:appleMobile};
try{const saved=JSON.parse(localStorage.getItem(devicePrefKey)||'{}');for(const key of Object.keys(devicePrefs))if(typeof saved[key]==='boolean')devicePrefs[key]=saved[key]}catch{}
const nativeAudio=devicePrefs.backgroundAudio;
let pendingResume=null,initialRestore=true,lastResumeWrite=0;
function remember(force=false){
 if(initialRestore||(!force&&Date.now()-lastResumeWrite<5000))return;
 lastResumeWrite=Date.now();
 try{saveResume(localStorage,queue,find(current),pendingResume?.id===current?pendingResume.time:playbackState==='● QUEUE FINISHED'?0:audio.currentTime)}catch{}
}
function updateMediaPosition(){
 if(!('mediaSession' in navigator)||!navigator.mediaSession.setPositionState)return;
 try{
  if(Number.isFinite(audio.duration)&&audio.duration>0)navigator.mediaSession.setPositionState({duration:audio.duration,position:Math.max(0,Math.min(audio.duration,audio.currentTime)),playbackRate:audio.playbackRate||1});
  else navigator.mediaSession.setPositionState();
 }catch{}
}
function saveDevicePrefs(){try{localStorage.setItem(devicePrefKey,JSON.stringify(devicePrefs))}catch{}}

let librarySort='artist-asc',artistSelection=null;
try{const saved=localStorage.getItem('zainic.library.sort');if(SORTS.includes(saved))librarySort=saved}catch{}
let lyricController=null,lyricState='idle',lyricError='',playbackState='● IDLE';
const prefKey='zainic.playback.v2';
let prefs=normalizePrefs();
try{prefs=normalizePrefs(JSON.parse(localStorage.getItem(prefKey)||'{}')||{})}catch{}
let {shuffle,repeat,follow}=prefs;
function savePrefs(){try{localStorage.setItem(prefKey,JSON.stringify({shuffle,repeat,follow,volume:audio.volume,mode:$('mode').value}))}catch{}}
const find=id=>trackMap.get(id),fmt=n=>Number.isFinite(n)?`${Math.floor(n/60)}:${String(Math.floor(n%60)).padStart(2,'0')}`:'0:00';
async function api(path,method='GET',data,signal){
 const r=await fetch('/api/'+path,{method,signal,headers:{'Content-Type':'application/json'},...(data!==undefined?{body:JSON.stringify(data)}:{})});
 let out;try{out=await r.json()}catch{throw Error(r.status===401?'Authentication required':'Server returned an unexpected response ('+r.status+')')}
 if(!r.ok)throw Error(out.error||'Request failed');return out;
}
function toast(msg){$('toast').textContent=msg;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,4500)}
function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e}
function button(text,title,fn,cls=''){const b=el('button',cls,text);b.type='button';b.title=title;b.setAttribute('aria-label',title);b.onclick=fn;return b}
// Keep identical icons in static and dynamically generated controls.
const SVG_NS='http://www.w3.org/2000/svg';
function icon(name){
 const svg=document.createElementNS(SVG_NS,'svg');
 svg.setAttribute('class','ui-icon');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
 const use=document.createElementNS(SVG_NS,'use');use.setAttribute('href','#icon-'+name);svg.append(use);return svg;
}
function setIcon(b,name,label){
 const use=b.querySelector('.ui-icon use');
 if(use)use.setAttribute('href','#icon-'+name);else b.replaceChildren(icon(name));
 if(label!==undefined){b.title=label;b.setAttribute('aria-label',label)}
}
function iconButton(name,title,fn,cls=''){
 const b=button('',title,fn,cls);b.append(icon(name));return b;
}
function iconLabel(b,name,label){b.replaceChildren(icon(name),el('span','button-label',label))}
function updateRange(input){
 const min=Number(input.min)||0,max=Number(input.max),value=Number(input.value);
 const percent=max>min?Math.max(0,Math.min(100,(value-min)/(max-min)*100)):0;
 input.style.setProperty('--range-fill',percent+'%');
}
function syncVolume(){
 const muted=audio.muted||audio.volume===0,slider=$('volume');
 const name=muted?'volume-off':audio.volume<=.4?'volume-low':'volume-high';
 setIcon($('mute'),name,muted?'Unmute':'Mute');
 $('mute').setAttribute('aria-pressed',String(muted));
 $('mute').classList.toggle('on',muted);
 slider.value=audio.volume;slider.classList.toggle('muted',muted);updateRange(slider);
 slider.setAttribute('aria-valuetext',muted?'Muted, '+Math.round(audio.volume*100)+'%':Math.round(audio.volume*100)+'%');
}
function syncPlay(){const playing=!audio.paused&&!audio.ended;setIcon($('play'),playing?'pause':'play',playing?'Pause':'Play');$('play').classList.toggle('playing',playing)}
function resetSeek(){const seek=$('seek');seek.max=1;seek.value=0;seek.setAttribute('aria-valuetext','0:00 of 0:00');updateRange(seek);$('elapsed').textContent=$('duration').textContent='0:00'}
function kind(t){return ({'audio/mpeg':'MP3','audio/mp4':'M4A','audio/wav':'WAV','audio/flac':'FLAC','audio/aac':'AAC','audio/ogg':'OGG','audio/webm':'WEBM'})[t?.mime]||'AUDIO'}
function upcoming(){return repeat||!current?null:queue.nextId}
const localCache=new LocalAudioCache({onChange:()=>scheduleCacheUpdate(),fetcher:(url,options)=>clientDemo?demoAudioResponse(decodeURIComponent(url.split('/').pop()),options.signal):fetch(url,options)});
let cacheUpdatePending=false;
function scheduleCacheUpdate(){if(cacheUpdatePending)return;cacheUpdatePending=true;requestAnimationFrame(()=>{cacheUpdatePending=false;pollCache()})}
let prefetchKey=null;
function refreshPrefetch(){
 const t=find(current),next=find(upcoming());localCache.retain(t,next);
 const key=t&&next?JSON.stringify([t.id,next.id,next.modified]):null;
 if(!t||loading||!next||localCache.status(t)!=='ready'){prefetchKey=null;return}
 if(prefetchKey===key)return;
 prefetchKey=key;
 localCache.ensure(next).catch(e=>{if(e.name!=='AbortError'&&upcoming()===next.id&&current===t.id)toast('Next track will download when selected: '+e.message)});
}
function queueChanged(){cancelDrag();renderList();refreshPrefetch();remember(true)}
function addQueue(id){queue.append(id);queueChanged();toast('Added to queue')}
function startCollection(ids,index){
 if(!ids[index]||!find(ids[index]))return;
 cancelDrag();if(queue.start(ids,index,shuffle))selectTrack(queue.currentId);
}
async function loadLibrary(){
 const d=await api('library'),old=find(current);let rows=[...d.tracks],cursor=d.nextCursor,pages=0;
 while(cursor){if(++pages>100)throw Error('Library exceeds the supported page count');const part=await api('library?cursor='+encodeURIComponent(cursor));rows.push(...part.tracks);cursor=part.nextCursor}
 rows.sort((a,b)=>a.artist.localeCompare(b.artist)||a.title.localeCompare(b.title));
 tracks=rows;trackMap=new Map(rows.map(t=>[t.id,t]));playlists=d.playlists;clientDemo=!!d.clientDemo;
 if(current&&(!find(current)||old?.modified!==find(current)?.modified))stopPlayback();
 if(initialRestore){
  initialRestore=false;
  if(!current&&!queue.length){
   try{pendingResume=readResume(localStorage,queue,find)}catch{}
   if(pendingResume){
    current=pendingResume.id;state('● SAVED — PRESS PLAY');
    $('elapsed').textContent=fmt(pendingResume.time);
    void loadLyrics();
   }
  }
 }
 queue.filter(id=>!!find(id));playlistIds=playlistIds.filter(id=>find(id));
 $('sourceName').textContent=d.demo?'Demo library':'Google Drive';
 $('sourceState').textContent=d.demo?'Local generated audio':tracks.length+' indexed tracks';
 $('adminMode').textContent=d.demo?'DEMO MODE':'DRIVE MODE';
 renderPlaylists();renderArtists();renderList();renderTrack();refreshPrefetch();
}
function renderPlaylists(){
 const root=$('playlists');root.replaceChildren();
 for(const p of playlists){const b=button('','Open '+p.name,()=>setPage('playlist:'+p.id));iconLabel(b,'music',p.name);b.classList.toggle('active',page==='playlist:'+p.id);root.append(b)}
}
async function setPage(p,{keepSearch=false,artist=null}={}){
 const rev=++pageRevision;cancelDrag();page=p;artistSelection=p==='artists'?artist:null;visibleLimit=200;if(!keepSearch)$('search').value='';
 document.body.dataset.page=p;
 document.querySelectorAll('[data-page]').forEach(b=>{if(b===document.body)return;const on=b.dataset.page===p;b.classList.toggle('active',on);if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});
 renderPlaylists();$('stage').hidden=p!=='player';$('collection').hidden=p==='admin'||(p==='artists'&&!artistSelection);$('artistsPage').hidden=p!=='artists'||!!artistSelection;$('uploadMusic').hidden=!['library','artists'].includes(p);$('admin').hidden=p!=='admin';$('pageHeader').hidden=p==='player';
 const name=playlists.find(x=>p==='playlist:'+x.id)?.name;
 const group=p==='artists'&&artistSelection?artistGroups(tracks).find(x=>x.key===artistSelection):null;
 $('heading').textContent=p==='library'?'Library':p==='liked'?'Liked songs':p==='admin'?'Settings':p==='queue'?'Play queue':p==='artists'?(group?.name||'Artists'):name||'Playlist';
 $('subtitle').textContent=p==='admin'?'Manage your Google Drive library and device buffer.':p==='library'?'Find and play music from your collection.':p==='liked'?'Your saved favorites.':p==='queue'?'Drag tracks to reorder your queue.':p==='artists'?(group?group.tracks.length+' tracks by this artist':'Browse music by artist.'):'Your saved playlist.';
 $('listTitle').textContent=(p==='player'||p==='queue')?'Play queue':p==='library'?'All tracks':p==='liked'?'Favorites':p==='artists'?(group?.name||'Tracks'):name||'Playlist';
 $('listDesc').textContent=(p==='player'||p==='queue')?'Select any track to play. Drag a handle to reorder.':'Select a track to start playing this collection.';
 $('listToggle').replaceChildren(el('span','button-label',(p==='player'||p==='queue')?'Library':'Now playing'),icon('arrow-up-right'));$('playAll').hidden=p==='player'||p==='queue'||p==='admin';$('deletePlaylist').hidden=!p.startsWith('playlist:');
 if(p.startsWith('playlist:')){
  playlistIds=[];renderList();
  try{const ids=await api('playlists/'+p.split(':')[1]);if(rev!==pageRevision)return;playlistIds=ids.filter(id=>find(id))}catch(e){if(rev===pageRevision)toast(e.message)}
 }
 if(p==='admin'){try{const d=await api('admin');if(rev!==pageRevision)return;$('folders').value=d.folders.join('\n');pollCache()}catch(e){if(rev===pageRevision)toast(e.message)}}
 if(rev===pageRevision){renderArtists();renderList();if(!keepSearch)window.scrollTo({top:0,behavior:'auto'})}
}
function renderArtists(){
 if(page!=='artists'||artistSelection)return;
 const groups=artistGroups(tracks),root=$('artistGrid');root.replaceChildren();
 $('artistCount').textContent=groups.length+' artists';
 for(const group of groups){
  const card=el('button','artist-card'),art=el('div','art artist-art'),meta=el('div','artist-meta');setArt(art,group.key);
  meta.append(el('strong','',group.name),el('span','',group.tracks.length+(group.tracks.length===1?' track':' tracks')));
  card.append(art,meta,icon('arrow-up-right'));card.onclick=()=>setPage('artists',{artist:group.key});root.append(card);
 }
 if(!groups.length)root.append(el('p','empty','No artists found.'));
}
function displayed(){
 const q=$('search').value.trim().toLowerCase();
 if(q)return sortTracks(tracks.filter(t=>(t.title+' '+t.artist).toLowerCase().includes(q)),librarySort).map(t=>t.id);
 if(page==='player'||page==='queue')return queue.ids;if(page==='liked')return tracks.filter(t=>t.favorite).map(t=>t.id);
 if(page==='artists')return sortTracks(artistGroups(tracks).find(g=>g.key===artistSelection)?.tracks||[],librarySort).map(t=>t.id);
 if(page.startsWith('playlist:'))return playlistIds.slice();return sortTracks(tracks,librarySort).map(t=>t.id);
}
function isQueueView(){return (page==='player'||page==='queue')&&!$('search').value.trim()}
function rowStatus(id,isCurrent,earlier=false){
 const s=cache[id];
 if(isCurrent){
  if(playbackState.includes('DOWNLOADING'))return ['active loading','↓ Fetching'];
  if(playbackState.includes('FAILED')||playbackState.includes('ERROR'))return ['active error','● Error'];
  if(playbackState.includes('FINISHED'))return ['active','● Finished'];
  if(playbackState.includes('PLAYING'))return ['active','● Playing'];
  if(playbackState.includes('PAUSED'))return ['active','● Paused'];
  return ['active','● Ready'];
 }
 return s==='ready'?['ready','● Buffered']:s==='loading'?['loading','↓ Fetching']:earlier?['earlier','Earlier']:['','☁ Drive'];
}
function updateCurrentRowStatus(){
 const root=$('trackList');
 for(const row of root.querySelectorAll('.song.current')){
  const status=row.querySelector('.songstatus');
  if(status){const [cls,label]=rowStatus(current,true);status.className='songstatus '+cls;status.textContent=label}
 }
}
function renderList({preserveDrag=false}={}){
 if(drag){if(preserveDrag)return;cancelDrag()}
 const root=$('trackList'),ids=displayed(),isQueue=isQueueView(),activeIndex=isQueue?queue.index:-1;
 // Keep a selected track visible even in a very long (e.g. 790-song) queue.
 if(activeIndex>=visibleLimit)visibleLimit=Math.ceil((activeIndex+1)/200)*200;
 const focusIndex=preserveDrag&&document.activeElement?.classList.contains('handle')?document.activeElement.closest('.song')?.dataset.index:null;root.replaceChildren();
 $('listTitle').textContent=$('search').value.trim()?'Search results':isQueue?'Play queue':page==='library'?'All tracks':page==='liked'?'Favorites':page==='artists'?(artistGroups(tracks).find(g=>g.key===artistSelection)?.name||'Tracks'):playlists.find(x=>page==='playlist:'+x.id)?.name||'Playlist';
 $('listCount').textContent=ids.length+(ids.length===1?' track':' tracks');
 $('sortWrap').hidden=!(page==='library'||(page==='artists'&&artistSelection));$('backArtists').hidden=!(page==='artists'&&artistSelection);
 $('clearQueue').hidden=!isQueue||ids.length<=(activeIndex>=0?1:0);$('orderLabel').textContent=isQueue?'ORDER':'#';
 $('playAll').hidden=isQueue||page==='admin';$('playAll').disabled=!ids.length;
 ids.slice(0,visibleLimit).forEach((id,i)=>{
  const t=find(id);if(!t)return;
  const isCurrent=!!current&&(isQueue?i===activeIndex:id===current),earlier=activeIndex>=0&&i<activeIndex;
  const row=el('div','song'+(isCurrent?' current':'')+(earlier?' earlier':''));row.dataset.index=String(i);
  const index=el('div','songindex');
  if(isQueue){
   const handle=iconButton('grip','Drag to reorder queue item '+(i+1),null,'handle');
   handle.setAttribute('aria-description','Use arrow up or down to reorder with keyboard');
   handle.addEventListener('pointerdown',e=>beginDrag(e,i,handle,row));
   handle.addEventListener('keydown',e=>{if(e.key!=='ArrowUp'&&e.key!=='ArrowDown')return;e.preventDefault();const to=Math.max(0,Math.min(queue.length-1,i+(e.key==='ArrowUp'?-1:1)));if(to!==i){queue.move(i,to);queueChanged();$('trackList').querySelector('[data-index="'+to+'"] .handle')?.focus();toast('Moved to queue position '+(to+1))}});
   index.append(handle,el('span','number',String(i+1).padStart(2,'0')));
  }else if(isCurrent)index.append(icon('music'));else index.textContent=String(i+1).padStart(2,'0');
  const main=el('button','songmain'),art=el('div','art'),text=el('div');setArt(art,id);art.setAttribute('aria-hidden','true');
  text.append(el('div','songname',t.title),el('div','songartist',t.artist+' · '+kind(t)+(t.hasLyrics?' · Lyrics':'')));main.append(art,text);main.title='Play '+t.title;
  if(isCurrent)main.setAttribute('aria-current','true');
  main.onclick=()=>{if(isQueue)playQueueAt(i);else startCollection(ids,i)};
  const [statusClass,statusText]=rowStatus(id,isCurrent,earlier),status=el('span','songstatus '+statusClass,statusText);
  const actions=el('div','songactions');
  if(isQueue){
   const remove=iconButton('close',isCurrent?'Current track stays in the queue':'Remove from queue',()=>{if(queue.remove(i))queueChanged()});
   remove.disabled=isCurrent;actions.append(remove);
  }
  else {
   const like=iconButton(t.favorite?'heart-filled':'heart',t.favorite?'Unlike track':'Like track',()=>toggleFavorite(id),t.favorite?'liked':'');like.setAttribute('aria-pressed',String(!!t.favorite));
   actions.append(iconButton('plus','Add to end of queue',()=>addQueue(id)),like,iconButton('more','Track options',()=>openAdd(id)));
  }
  row.append(index,main,status,actions);root.append(row);
 });
 if(ids.length>visibleLimit){const more=button('Show more · '+Math.min(visibleLimit,ids.length)+' of '+ids.length,'Show more tracks',()=>{visibleLimit+=200;renderList()},'secondary moretracks');root.append(more)}
 if(!ids.length)root.append(el('p','empty',isQueue?'Your queue is empty. Choose any song from the library to start a session.':'No matching tracks.'));
 if(focusIndex!=null)root.querySelector('[data-index="'+focusIndex+'"] .handle')?.focus({preventScroll:true});
}
// Pointer-based sorting works for mouse, touch, and pen. Keyboard sorting uses
// the same occurrence-preserving move operation.
function beginDrag(e,index,handle,row){
 if(e.button!==0||!e.isPrimary||drag||!isQueueView())return;
 e.preventDefault();handle.focus({preventScroll:true});handle.setPointerCapture(e.pointerId);
 drag={index,target:index,handle,row,pointer:e.pointerId,y:e.clientY,drop:null,raf:0,moved:false,startY:e.clientY};
 row.classList.add('dragging');document.body.classList.add('reordering');
 handle.addEventListener('pointermove',moveDrag);handle.addEventListener('pointerup',endDrag);handle.addEventListener('pointercancel',abortDrag);handle.addEventListener('lostpointercapture',abortDrag);
 drag.raf=requestAnimationFrame(dragTick);
}
function moveDrag(e){if(!drag||e.pointerId!==drag.pointer)return;drag.y=e.clientY;if(Math.abs(drag.y-drag.startY)>4)drag.moved=true;updateDrop()}
function updateDrop(){
 if(!drag||!drag.moved)return;
 const rows=[...$('trackList').querySelectorAll('.song')],y=drag.y;
 let nearest=null,dist=Infinity;
 for(const row of rows){const r=row.getBoundingClientRect(),d=Math.abs(y-(r.top+r.height/2));if(d<dist){dist=d;nearest=row}}
 if(!nearest)return;
 drag.target=Number(nearest.dataset.index);
 if(drag.drop!==nearest){drag.drop?.classList.remove('drop-before','drop-after');drag.drop=nearest}
 nearest.classList.remove('drop-before','drop-after');
 if(drag.target!==drag.index)nearest.classList.add(drag.target<drag.index?'drop-before':'drop-after');
}
function dragTick(){
 if(!drag)return;const y=drag.y,limit=$('nowPlayingLink').closest('footer').getBoundingClientRect().top;
 if(drag.moved&&y<65)window.scrollBy(0,-Math.min(20,(65-y)/3));else if(drag.moved&&y>limit-65)window.scrollBy(0,Math.min(20,(y-limit+65)/3));
 if(drag.moved)updateDrop();drag.raf=requestAnimationFrame(dragTick);
}
function cancelDrag(){
 if(!drag)return;const d=drag;drag=null;cancelAnimationFrame(d.raf);
 d.handle.removeEventListener('pointermove',moveDrag);d.handle.removeEventListener('pointerup',endDrag);d.handle.removeEventListener('pointercancel',abortDrag);d.handle.removeEventListener('lostpointercapture',abortDrag);
 if(d.handle.hasPointerCapture(d.pointer))d.handle.releasePointerCapture(d.pointer);
 d.row.classList.remove('dragging');d.drop?.classList.remove('drop-before','drop-after');document.body.classList.remove('reordering');
}
function abortDrag(){cancelDrag();renderList()}
function endDrag(e){
 if(!drag||e.pointerId!==drag.pointer)return;const {index,target,moved}=drag;cancelDrag();
 if(moved&&index!==target){queue.move(index,target);queueChanged();$('trackList').querySelector('[data-index="'+target+'"] .handle')?.focus({preventScroll:true});toast('Moved to queue position '+(target+1))}
 else renderList();
}
function renderTrack(){
 const t=find(current);$('trackTitle').textContent=t?.title||'Choose a track';$('trackArtist').textContent=t?.artist||'Your library is ready';$('trackFormat').textContent=t?kind(t)+' · '+(t.hasLyrics?'SYNCED LYRICS':'AUDIO'): 'NOW PLAYING';
 $('miniTitle').textContent=t?.title||'Nothing playing';$('miniArtist').textContent=t?.artist||'Select a song';
 setIcon($('favorite'),t?.favorite?'heart-filled':'heart',t?.favorite?'Unlike track':'Like track');$('favorite').classList.toggle('on',!!t?.favorite);$('favorite').disabled=!t;$('editLyrics').disabled=!t;$('favorite').setAttribute('aria-pressed',String(!!t?.favorite));$('reloadLyrics').disabled=!t?.hasLyrics||lyricState==='loading';setArt($('mainArt'),current);setArt($('miniArt'),current);
 updateFloating();
 if('mediaSession' in navigator&&typeof MediaMetadata==='function'){try{navigator.mediaSession.metadata=t?new MediaMetadata({title:t.title,artist:t.artist,artwork:[{src:location.origin+'/pwa-icon-192.png',sizes:'192x192',type:'image/png'},{src:location.origin+'/pwa-icon-512.png',sizes:'512x512',type:'image/png'}]}):null}catch{}}
}
function state(text){playbackState=text;$('playStatus').textContent=text;$('vizState').textContent=text.replace(/^● /,'');updateCurrentRowStatus();updateFloating()}
function setupAudio(){
 if(nativeAudio)return;
 if(!context){const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;context=new AC();const source=context.createMediaElementSource(audio);analyser=context.createAnalyser();analyser.fftSize=2048;analyser.smoothingTimeConstant=.78;source.connect(analyser);analyser.connect(context.destination)}
 if(context.state==='suspended'||context.state==='interrupted')context.resume().catch(()=>{});
}
async function playAudio(){setupAudio();const rev=revision;try{await audio.play()}catch(e){if(rev===revision&&e.name!=='AbortError'){state('● READY — PRESS PLAY');toast('Press play to start audio.')}}}
async function selectTrack(id,{resume=false}={}){
 const track=find(id);if(!track)return;
 const saved=resume&&pendingResume?.id===id?pendingResume:null;
 pendingResume=saved;
 cancelDrag();setupAudio();const rev=++revision;
 loading=true;audio.pause();audio.removeAttribute('src');audio.load();current=id;lyrics=[];activeLine=-2;lyricState='idle';prefetchKey=null;
 localCache.retain(track,find(upcoming()));state(localCache.status(track)==='ready'?'● BUFFER READY':'↓ DOWNLOADING');renderTrack();renderList();void loadLyrics();
 resetSeek();remember(true);
 try{const url=await localCache.ensure(track);if(rev!==revision)return;
  if(saved)audio.addEventListener('loadedmetadata',()=>{
   if(rev!==revision||pendingResume!==saved)return;
   if(Number.isFinite(audio.duration)&&audio.duration>0)audio.currentTime=Math.min(saved.time,Math.max(0,audio.duration-.1));
   pendingResume=null;remember(true);
  },{once:true});
  audio.src=url;loading=false;state('● BUFFER READY');void playAudio();refreshPrefetch();pollCache()
 }
 catch(e){if(rev===revision){loading=false;state('● DOWNLOAD FAILED');toast(e.message);pollCache()}}
}
function stopPlayback(){
 pendingResume=null;queue.deselect();cancelDrag();++revision;lyricController?.abort();lyricController=null;lyricState='idle';audio.pause();audio.removeAttribute('src');audio.load();current=null;loading=false;lyrics=[];prefetchKey=null;localCache.clear();renderTrack();renderLyrics();renderList();state('● IDLE');resetSeek();pollCache();remember(true);
}
function playQueueAt(index){
 const same=index===queue.index&&!!current,id=queue.select(index);
 if(!id||!find(id))return;
 if(same&&loading)return;
 if(same&&audio.getAttribute('src')&&!audio.error){
  if(audio.ended)audio.currentTime=0;
  if(audio.paused||audio.ended)void playAudio();
  return;
 }
 void selectTrack(id,{resume:same});
}
function finishQueue(){
 // Release audio bytes at the end, but leave the selected row, title and queue
 // intact so previous or any manually selected item can be played again.
 ++revision;loading=false;audio.pause();audio.removeAttribute('src');audio.load();
 prefetchKey=null;localCache.clear();resetSeek();syncPlay();state('● QUEUE FINISHED');pollCache();
}
function nextTrack(manual=true){
 if(!manual&&repeat&&current){audio.currentTime=0;playAudio();return}
 if(queue.nextIndex>=0){playQueueAt(queue.nextIndex);return}
 if(manual){toast(queue.length?'End of queue':'Queue is empty');return}
 if(current)finishQueue();
}
function previous(){
 if(audio.getAttribute('src')&&audio.currentTime>3){audio.currentTime=0;return}
 if(queue.previousIndex>=0)playQueueAt(queue.previousIndex);
 else if(current&&audio.getAttribute('src'))audio.currentTime=0;
 else if(current&&queue.index>=0)playQueueAt(queue.index);
}
async function toggleFavorite(id){const t=find(id);if(!t)return;try{await api('favorites','POST',{id,favorite:!t.favorite});t.favorite=t.favorite?0:1;renderList();renderTrack()}catch(e){toast(e.message)}}
async function loadLyrics(){
 lyricController?.abort();const id=current,t=find(id);lyrics=[];lyricError='';lyricState=t?.hasLyrics?'loading':'idle';renderLyrics();
 if(!t?.hasLyrics)return;const controller=new AbortController();lyricController=controller;
 try{const lines=await api('lyrics/'+encodeURIComponent(id),'GET',undefined,controller.signal);if(controller.signal.aborted||current!==id)return;lyrics=lines;lyricState='ready';renderLyrics()}
 catch(e){if(controller.signal.aborted||current!==id)return;lyricState='error';lyricError=e.message;renderLyrics()}
}
function renderLyrics(){
 const root=$('lyrics');root.replaceChildren();root.scrollTop=0;activeLine=-2;updateFloating();
 $('lyricStatus').textContent=lyricState==='loading'?'LOADING':lyricState==='error'?'UNAVAILABLE':lyrics.length?'SYNCED':'NO LYRICS';
 $('reloadLyrics').disabled=!find(current)?.hasLyrics||lyricState==='loading';
 if(!lyrics.length){root.append(el('p','empty',!current?'Select a track to see its lyrics.':lyricState==='loading'?'Loading lyrics from Google Drive…':lyricState==='error'?lyricError:'No lyrics available. Play in instrumental mode, or use Edit lyrics to add timed lyrics.'));return}
 for(const line of lyrics){const b=el('button','lyric',line.text||'♪');b.title=fmt(line.time);b.onclick=()=>{if(Number.isFinite(audio.duration))audio.currentTime=Math.min(line.time,audio.duration)};root.append(b)}
 syncLyrics(true);
}
function syncLyrics(force=false){
 updateFloating();
 let i=-1;for(let n=0;n<lyrics.length&&lyrics[n].time<=audio.currentTime;n++)i=n;if(i===activeLine&&!force)return;activeLine=i;
 const root=$('lyrics'),nodes=root.children;
 for(let n=0;n<nodes.length;n++){nodes[n].classList.toggle('active',n===i);nodes[n].classList.toggle('near',i>=0&&Math.abs(n-i)===1)}
 if(i>=0&&follow&&!$('stage').hidden){const node=nodes[i];root.scrollTo({top:node.offsetTop-root.clientHeight/2+node.offsetHeight/2,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})}
}
function pollCache(){
 const d=localCache.report(),nextCache=Object.fromEntries(d.tracks.map(t=>[t.id,t.state]));
 const changed=JSON.stringify(cache)!==JSON.stringify(nextCache);cache=nextCache;
 $('cacheSize').textContent=(d.bytes/1048576).toFixed(1)+' MB';$('cacheMeter').style.width=Math.min(100,d.bytes/d.maxBytes*100)+'%';$('cacheCount').textContent=d.tracks.length+' local tracks';
 if(page==='admin'){const root=$('cacheDetails');root.replaceChildren(el('p','',`${(d.bytes/1048576).toFixed(1)} / ${(d.maxBytes/1048576).toFixed(0)} MB · This browser tab`));for(const t of d.tracks)root.append(el('div','cacheitem',`${find(t.id)?.title||t.id} · ${t.state} · ${(t.bytes/1048576).toFixed(1)} MB`))}
 if(changed)renderList({preserveDrag:true});
}
function openAdd(id){
 const root=$('addOptions');root.replaceChildren();
 const edit=button('Edit / replace lyrics','Edit lyrics',()=>{$('addDialog').close();void openEditor(id)});root.append(edit);
 if(page.startsWith('playlist:'))root.append(button('Remove from this playlist','Remove track',async()=>{try{const p=page.split(':')[1];await api('playlists/'+p,'PUT',{tracks:playlistIds.filter(x=>x!==id)});$('addDialog').close();await setPage(page)}catch(e){toast(e.message)}}));
 for(const p of playlists)root.append(button(p.name,'Add to '+p.name,async()=>{try{const ids=await api('playlists/'+p.id);await api('playlists/'+p.id,'PUT',{tracks:[...ids,id]});$('addDialog').close();toast('Added to '+p.name);if(page==='playlist:'+p.id)setPage(page)}catch(e){toast(e.message)}}));
 if(!playlists.length)root.append(el('p','','Create a playlist using the + in the sidebar first.'));$('addDialog').showModal();
}
function togglePlay(){
 if(loading)return;if(!current){if(queue.length)playQueueAt(queue.index>=0?queue.index:0);else if(tracks.length)startCollection(tracks.map(t=>t.id),0);else toast('No music available');return}
 if(!audio.getAttribute('src')||audio.error){selectTrack(current,{resume:true});return}
 if(audio.paused)playAudio();else audio.pause();
}
function goPlayer(scrollQueue=false){if(scrollQueue&&mobileLayout.matches){void setPage('queue');return}void setPage('player').then(()=>{syncLyrics(true);if(scrollQueue)($('trackList').querySelector('.song.current')||$('collection')).scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'})})}
function syncButtons(){
 $('shuffle').classList.toggle('on',shuffle);$('shuffle').setAttribute('aria-pressed',String(shuffle));$('shuffle').title=shuffle?'Shuffle on':'Shuffle off';
 $('repeat').classList.toggle('on',repeat);$('repeat').setAttribute('aria-pressed',String(repeat));$('repeat').title=repeat?'Repeat track on':'Repeat track off';setIcon($('repeat'),repeat?'repeat-one':'repeat');
 $('followLyrics').setAttribute('aria-pressed',String(follow));$('followLyrics').querySelector('span').textContent=follow?'Follow lyrics':'Follow off';
}
$('librarySort').value=librarySort;$('librarySort').onchange=()=>{librarySort=$('librarySort').value;try{localStorage.setItem('zainic.library.sort',librarySort)}catch{}visibleLimit=200;renderList()};
$('backArtists').onclick=()=>setPage('artists');
$('home').onclick=()=>goPlayer();$('nowPlayingLink').onclick=()=>goPlayer();$('queueButton').onclick=()=>goPlayer(true);
document.querySelectorAll('nav [data-page]').forEach(b=>b.onclick=()=>b.dataset.page==='player'?goPlayer():setPage(b.dataset.page));
$('listToggle').onclick=()=>page==='player'||page==='queue'?setPage('library'):goPlayer();
$('mobileSettings').onclick=()=>setPage('admin');
// A horizontal swipe on the now-playing title/art advances or goes back.
// Keep scrolling, dialogs, and the favorite button native.
let trackSwipe=null;
const trackSwipeArea=document.querySelector('.trackinfo');
trackSwipeArea.addEventListener('pointerdown',e=>{
 if(mobileLayout.matches&&e.pointerType==='touch'&&!e.target.closest('button'))
  trackSwipe={id:e.pointerId,x:e.clientX,y:e.clientY};
});
trackSwipeArea.addEventListener('pointerup',e=>{
 const gesture=trackSwipe;trackSwipe=null;
 if(!gesture||gesture.id!==e.pointerId||!current)return;
 const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;
 if(Math.abs(dx)>65&&Math.abs(dx)>Math.abs(dy)*1.6){dx<0?nextTrack():previous()}
});
trackSwipeArea.addEventListener('pointercancel',()=>{trackSwipe=null});
$('search').oninput=()=>{visibleLimit=200;if(page!=='library'){void setPage('library',{keepSearch:true});return}renderList()};
$('playAll').onclick=()=>startCollection(displayed(),0);$('clearQueue').onclick=()=>{queue.retainCurrent();queueChanged();toast('Queue cleared')};
$('favorite').onclick=()=>toggleFavorite(current);$('play').onclick=togglePlay;$('next').onclick=()=>nextTrack();$('prev').onclick=previous;
$('shuffle').onclick=()=>{shuffle=!shuffle;queue.resetOrder(shuffle);syncButtons();savePrefs();queueChanged();toast(shuffle?'Queue reshuffled':'Original queue order restored')};
$('repeat').onclick=()=>{repeat=!repeat;syncButtons();savePrefs();refreshPrefetch()};
$('followLyrics').onclick=()=>{follow=!follow;syncButtons();savePrefs();if(follow)syncLyrics(true)};
$('mode').value=prefs.mode;$('mode').onchange=savePrefs;$('stop').onclick=()=>{queue.reset();stopPlayback()};
$('seek').oninput=()=>{if(Number.isFinite(audio.duration))audio.currentTime=Number($('seek').value);updateRange($('seek'));updateMediaPosition();remember(true)};
audio.volume=prefs.volume;syncVolume();$('volume').oninput=()=>{audio.volume=Number($('volume').value);audio.muted=false;syncVolume();savePrefs()};
$('mute').onclick=()=>{if(audio.volume===0){audio.volume=.5;audio.muted=false;savePrefs()}else audio.muted=!audio.muted;syncVolume()};
function syncMobileVolume(){
 $('mobileVolume').value=audio.volume;
 $('mobileMute').textContent=audio.muted||audio.volume===0?'Unmute':'Mute';
}
$('mobileVolume').oninput=()=>{audio.volume=Number($('mobileVolume').value);audio.muted=false;syncVolume();syncMobileVolume();savePrefs()};
$('mobileMute').onclick=()=>{$('mute').click();syncMobileVolume()};
audio.onvolumechange=()=>{syncVolume();syncMobileVolume()};
syncMobileVolume();
audio.onplay=()=>{syncPlay();state('● PLAYING LOCALLY');if('mediaSession' in navigator)navigator.mediaSession.playbackState='playing';updateMediaPosition()};
audio.onpause=()=>{syncPlay();if(current&&!loading&&audio.getAttribute('src')&&!audio.ended)state('● PAUSED');if('mediaSession' in navigator)navigator.mediaSession.playbackState='paused';if(!loading)remember(true)};
audio.onended=()=>{syncPlay();nextTrack(false);if(!audio.getAttribute('src')&&!loading){pendingResume=null;remember(true);updateMediaPosition()}};audio.ontimeupdate=()=>{$('elapsed').textContent=fmt(audio.currentTime);$('seek').value=audio.currentTime;updateRange($('seek'));$('seek').setAttribute('aria-valuetext',fmt(audio.currentTime)+' of '+fmt(audio.duration));syncLyrics();updateMediaPosition();if(!loading&&audio.getAttribute('src'))remember()};
audio.ondurationchange=()=>{if(Number.isFinite(audio.duration)){$('seek').max=audio.duration;$('duration').textContent=fmt(audio.duration);updateRange($('seek'))}updateMediaPosition()};
audio.onseeked=()=>{updateMediaPosition();if(!loading&&audio.getAttribute('src'))remember(true)};
audio.onerror=()=>{if(audio.getAttribute('src')&&!loading){state('● AUDIO ERROR');toast('Audio unavailable or format not supported by this browser.')}};
$('reloadLyrics').onclick=()=>void loadLyrics();$('closeAdd').onclick=()=>$('addDialog').close();$('newPlaylist').onclick=()=>{$('playlistName').value='';$('playlistDialog').showModal()};
$('cancelPlaylist').onclick=()=>$('playlistDialog').close();$('playlistForm').onsubmit=async e=>{e.preventDefault();try{const p=await api('playlists','POST',{name:$('playlistName').value});$('playlistDialog').close();await loadLibrary();setPage('playlist:'+p.id)}catch(e){toast(e.message)}};
$('sync').onclick=async()=>{
 $('sync').disabled=true;$('syncStatus').textContent='Refreshing library…';
 try{const folders=$('folders').value.split(/[\n,]+/).map(x=>x.trim()).filter(Boolean).map(x=>x.match(/\/folders\/([\w-]+)/)?.[1]||x);let d=await api('admin/sync','POST',{folders});while(d.done===false){$('syncStatus').textContent=`Scanning music and lyrics… ${d.count} audio entries found`;d=await api('admin/sync','POST',{runId:d.runId,step:d.step})}
 $('syncStatus').textContent=`Indexed ${d.count} tracks.`;await loadLibrary();if(current)void loadLyrics();
 }catch(e){$('syncStatus').textContent=e.message}finally{$('sync').disabled=false}
};
$('deletePlaylist').onclick=async()=>{if(!page.startsWith('playlist:')||!confirm('Delete this playlist? Music files are not affected.'))return;try{await api('playlists/'+page.split(':')[1],'DELETE',{});await loadLibrary();setPage('library')}catch(e){toast(e.message)}};
const fullscreen=async e=>{try{if(document.fullscreenElement)await document.exitFullscreen();else if(e.requestFullscreen)await e.requestFullscreen();else toast('Fullscreen is not supported on this device.')}catch(err){toast(err.message)}};
$('fullscreen').onclick=()=>fullscreen($('visual'));$('fullLyrics').onclick=()=>fullscreen(document.querySelector('.lyricpanel'));
document.addEventListener('fullscreenchange',()=>{
 const visual=document.fullscreenElement===$('visual'),lyric=document.fullscreenElement===document.querySelector('.lyricpanel');
 setIcon($('fullscreen'),visual?'fullscreen-exit':'fullscreen',visual?'Exit fullscreen visualizer':'Fullscreen visualizer');
 setIcon($('fullLyrics'),lyric?'fullscreen-exit':'fullscreen',lyric?'Exit fullscreen lyrics':'Fullscreen lyrics');
});
document.addEventListener('keydown',e=>{
 if(e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey||e.target.closest('input,textarea,select,button,dialog,[contenteditable]'))return;
 if(e.key==='/'){e.preventDefault();$('search').focus();return}
 if(e.code==='Space'){e.preventDefault();togglePlay();return}
 if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();if(e.shiftKey){e.key==='ArrowLeft'?previous():nextTrack()}else if(Number.isFinite(audio.duration)){audio.currentTime=Math.max(0,Math.min(audio.duration,audio.currentTime+(e.key==='ArrowLeft'?-5:5)))}}
});
if('mediaSession' in navigator){for(const [action,handler] of Object.entries({play:()=>{if(current&&!loading&&audio.getAttribute('src')&&!audio.error)playAudio();else togglePlay()},pause:()=>audio.pause(),nexttrack:()=>nextTrack(),previoustrack:previous,seekto:e=>{if(Number.isFinite(audio.duration)&&Number.isFinite(e.seekTime))audio.currentTime=Math.max(0,Math.min(audio.duration,e.seekTime))},seekbackward:e=>{if(Number.isFinite(audio.duration))audio.currentTime=Math.max(0,audio.currentTime-(e.seekOffset||10))},seekforward:e=>{if(Number.isFinite(audio.duration))audio.currentTime=Math.min(audio.duration,audio.currentTime+(e.seekOffset||10))},stop:()=>audio.pause()})){try{navigator.mediaSession.setActionHandler(action,handler)}catch{}}}
// Drive upload and lyric editing are owner-only, and are enabled separately
// from read-only playback. Music is sent in bounded binary chunks.
let uploadSession=null,uploadBusy=false,uploadController=null,uploadConfig=null,editorTrack=null,editorBusy=false;
async function lyricFile(file){
 if(!file)return null;
 const format=file.name.split('.').pop().toLowerCase();
 if(!['json','lrc','txt'].includes(format)||file.size>256*1024)throw Error('Choose a JSON, LRC or TXT file under 256 KiB.');
 return {format,text:await file.text()};
}
function writeHelp(config){return config?.demo?'Demo mode is read-only. Configure your Google Drive library first.':config?.runtime!=='cloudflare'?'Drive writing is supported by the Cloudflare deployment.':'Enable DRIVE_WRITE_ENABLED=true in Cloudflare and configure Drive write credentials. See the upgrade guide.'}
function setUploadBusy(value){
 uploadBusy=value;$('submitUpload').disabled=value||!uploadConfig?.writeEnabled;
 for(const id of ['uploadAudio','uploadArtist','uploadTitle','uploadFolder','uploadLyric'])$(id).disabled=value||!!uploadSession;
 $('cancelUpload').textContent=value?'Cancel transfer':uploadSession?'Discard session':'Cancel';
 $('closeUpload').disabled=value;
}
async function openUpload(){
 if(uploadBusy)return;
 $('uploadForm').reset();uploadSession=null;uploadConfig=null;$('uploadProgress').value=0;$('uploadStatus').textContent='Checking Drive configuration…';$('submitUpload').disabled=true;
 $('uploadFolder').replaceChildren();$('uploadDialog').showModal();
 try{
  uploadConfig=await api('admin');
  for(const id of uploadConfig.folders||[]){const o=el('option','',id);o.value=id;$('uploadFolder').append(o)}
  $('uploadStatus').textContent=!uploadConfig.writeEnabled?writeHelp(uploadConfig):!uploadConfig.folders?.length?'Add a Drive folder in Settings first.':'Ready to upload.';
  setUploadBusy(false);$('submitUpload').disabled=!uploadConfig.writeEnabled||!uploadConfig.folders?.length;
 }catch(e){$('uploadStatus').textContent=e.message}
}
$('uploadMusic').onclick=()=>void openUpload();
$('uploadAudio').onchange=()=>{
 const file=$('uploadAudio').files[0],parts=file&&filenameFields(file.name);
 if(parts){$('uploadArtist').value=parts.artist;$('uploadTitle').value=parts.title}
};
async function sendChunk(id,file,offset,chunkSize,signal){
 const r=await fetch('/api/music/uploads/'+encodeURIComponent(id),{method:'PUT',credentials:'same-origin',headers:{'Content-Type':'application/octet-stream','X-Upload-Offset':String(offset)},body:file.slice(offset,offset+chunkSize),signal});
 let d;try{d=await r.json()}catch{throw Error('Cloudflare returned an invalid upload response ('+r.status+')')}
 if(!r.ok)throw Error(d.error||'Upload failed');return d;
}
$('uploadForm').onsubmit=async e=>{
 e.preventDefault();if(uploadBusy||!uploadConfig?.writeEnabled)return;
 const file=$('uploadAudio').files[0],parts=file&&filenameFields(file.name);
 if(!parts||!file.size||file.size>100*1024*1024){$('uploadStatus').textContent='Choose a non-empty MP3 or M4A under 100 MiB.';return}
 const artist=$('uploadArtist').value.trim(),title=$('uploadTitle').value.trim();
 if(!artist||!title){$('uploadStatus').textContent='Enter the artist and title.';return}
 const controller=uploadController=new AbortController();let savedTrack=null;
 setUploadBusy(true);
 try{
  const supplied=await lyricFile($('uploadLyric').files[0]);
  let d;
  if(uploadSession){
   $('uploadStatus').textContent='Checking previous upload progress…';
   d=await api('music/uploads/'+uploadSession.id,'POST',{},controller.signal);
  }else{
   $('uploadStatus').textContent='Creating Drive upload session…';
   d=await api('music/uploads','POST',{folder:$('uploadFolder').value,name:artist+' — '+title+'.'+parts.extension,size:file.size,...(supplied?{lyrics:supplied}:{})},controller.signal);
   uploadSession={id:d.uploadId,chunkSize:d.chunkSize};
  }
  while(!d.done){
   const before=d.offset;$('uploadProgress').value=Math.round(before/file.size*100);$('uploadStatus').textContent='Uploading '+$('uploadProgress').value.toFixed(0)+'% to Google Drive…';
   d=await sendChunk(uploadSession.id,file,before,uploadSession.chunkSize,controller.signal);
   if(!d.done&&d.offset<=before)throw Error('Drive made no progress. Retry to resume.');
  }
  savedTrack=d.trackId;uploadSession=null;$('uploadProgress').value=100;
  if(supplied){$('uploadStatus').textContent='Saving optional lyrics as JSON…';await api('lyrics/'+encodeURIComponent(savedTrack),'PUT',supplied,controller.signal)}
  await loadLibrary();$('uploadDialog').close();toast('Music uploaded to Google Drive'+(supplied?' with JSON lyrics':''));
 }catch(e){
  if(savedTrack){$('uploadStatus').textContent='Music saved, but lyrics or library refresh failed. Edit the song lyrics later or refresh Library. '+e.message;try{await loadLibrary()}catch{}}
  else $('uploadStatus').textContent=(e.name==='AbortError'?'Transfer paused.':e.message)+(uploadSession?' Click Upload to Drive to resume.':'');
 }finally{uploadController=null;setUploadBusy(false);if(savedTrack)$('submitUpload').disabled=true}
};
async function closeUpload(){
 if(uploadBusy){uploadController?.abort();return}
 if(uploadSession){
  if(!confirm('Discard this incomplete upload session?'))return;
  try{await api('music/uploads/'+uploadSession.id,'DELETE',{})}catch(e){$('uploadStatus').textContent=e.message;return}
  uploadSession=null;
 }
 $('uploadDialog').close();
}
$('cancelUpload').onclick=()=>void closeUpload();$('closeUpload').onclick=()=>void closeUpload();
$('uploadDialog').addEventListener('cancel',e=>{e.preventDefault();void closeUpload()});
function setEditorBusy(value){editorBusy=value;$('saveLyrics').disabled=value||!editorTrack?.canWrite;$('replaceLyrics').disabled=value;$('editFormat').disabled=value;$('editText').disabled=value;$('closeEditor').disabled=value;$('cancelEditor').disabled=value}
async function openEditor(id){
 const t=find(id);if(!t||editorBusy)return;
 const token={id,canWrite:false};editorTrack=token;$('editTrackName').textContent=t.artist+' — '+t.title;
 $('editText').value='';$('editFormat').value='json';$('replaceLyrics').value='';$('editStatus').textContent='Loading lyrics…';setEditorBusy(true);$('lyricEditor').showModal();
 try{
  const config=await api('admin');if(editorTrack!==token)return;token.canWrite=!!config.writeEnabled;
  try{const lines=await api('lyrics/'+encodeURIComponent(id));if(editorTrack!==token)return;$('editText').value=lyricsJSON(lines)}
  catch(e){$('editText').value='';$('editStatus').textContent='Existing lyrics could not be loaded. Import a replacement file. '+e.message;return}
  $('editStatus').textContent=token.canWrite?'Ready to edit.':writeHelp(config);
 }catch(e){$('editStatus').textContent=e.message}
 finally{if(editorTrack===token)setEditorBusy(false)}
}
$('editLyrics').onclick=()=>void openEditor(current);
$('replaceLyrics').onchange=async()=>{
 try{const imported=await lyricFile($('replaceLyrics').files[0]);if(imported){$('editFormat').value=imported.format;$('editText').value=imported.text;$('editStatus').textContent='Imported. Save to convert and write JSON to Drive.'}}
 catch(e){$('editStatus').textContent=e.message}
};
$('lyricForm').onsubmit=async e=>{
 e.preventDefault();if(!editorTrack?.canWrite||editorBusy)return;
 const id=editorTrack.id;setEditorBusy(true);$('editStatus').textContent='Saving JSON to Drive…';
 try{
  await api('lyrics/'+encodeURIComponent(id),'PUT',{text:$('editText').value,format:$('editFormat').value});
  const t=find(id);if(t)t.hasLyrics=1;renderList();renderTrack();if(current===id)void loadLyrics();
  $('lyricEditor').close();toast('Lyrics saved as JSON in Google Drive');
 }catch(e){$('editStatus').textContent=e.message}
 finally{setEditorBusy(false)}
};
function closeEditor(){if(!editorBusy){editorTrack=null;$('lyricEditor').close()}}
$('closeEditor').onclick=closeEditor;$('cancelEditor').onclick=closeEditor;
$('lyricEditor').addEventListener('cancel',e=>{e.preventDefault();closeEditor()});

// Floating lyrics: native Document Picture-in-Picture where supported,
// otherwise a draggable mini-window inside this tab. Never duplicate audio.
const floating={panel:$('floatingLyrics'),header:$('floatingHeader'),title:$('floatingTitle'),artist:$('floatingArtist'),previous:$('floatingPrevious'),line:$('floatingCurrent'),next:$('floatingNext'),time:$('floatingTime'),play:$('floatingPlay'),window:null};
function updateFloating(){
 if(floating.panel.hidden)return;
 const t=find(current);floating.title.textContent=t?.title||'Lyrics';floating.artist.textContent=t?.artist||'';
 let index=-1;for(let i=0;i<lyrics.length&&lyrics[i].time<=audio.currentTime;i++)index=i;
 floating.previous.textContent=index>0?lyrics[index-1].text:'';
 floating.line.textContent=index>=0?(lyrics[index].text||'♪'):lyrics.length?'♪':!t?'Select a track':lyricState==='loading'?'Loading lyrics…':lyricState==='error'?'Lyrics unavailable':'Instrumental / no lyrics';
 floating.next.textContent=lyrics[index+1]?.text||'';
 floating.time.textContent=fmt(audio.currentTime);floating.play.textContent=audio.paused?'Play':'Pause';
}
function closeFloating(){
 const win=floating.window;floating.window=null;if(win&&!win.closed)win.close();
 if(floating.panel.ownerDocument!==document)document.body.append(floating.panel);
 floating.panel.hidden=true;floating.panel.classList.remove('native-pip');
 $('popLyrics').setAttribute('aria-pressed','false');
}
$('closeFloating').onclick=closeFloating;
$('floatingPlay').onclick=togglePlay;$('floatingNextTrack').onclick=()=>nextTrack();
$('popLyrics').onclick=async()=>{
 if(!floating.panel.hidden){closeFloating();return}
 if(window.documentPictureInPicture?.requestWindow){
  try{
   const win=await window.documentPictureInPicture.requestWindow({width:440,height:245});
   floating.window=win;const link=win.document.createElement('link');link.rel='stylesheet';link.href=new URL('/style.css',location.href).href;win.document.head.append(link);
   win.document.title='Zainic-Music · Floating lyrics';win.document.body.className='pip-body';win.document.body.append(floating.panel);
   floating.panel.classList.add('native-pip');win.addEventListener('pagehide',()=>{if(floating.window===win)closeFloating()},{once:true});
  }catch{toast('Native picture-in-picture unavailable. Using floating lyrics in this tab.')}
 }
 floating.panel.hidden=false;$('popLyrics').setAttribute('aria-pressed','true');updateFloating();
};
let floatingDrag=null;
floating.header.addEventListener('pointerdown',e=>{
 if(floating.window||e.target.closest('button')||e.button!==0)return;
 const r=floating.panel.getBoundingClientRect();floatingDrag={x:e.clientX-r.left,y:e.clientY-r.top,id:e.pointerId};floating.header.setPointerCapture(e.pointerId);
});
floating.header.addEventListener('pointermove',e=>{
 if(floatingDrag?.id!==e.pointerId)return;
 const r=floating.panel.getBoundingClientRect();floating.panel.style.left=Math.max(0,Math.min(innerWidth-r.width,e.clientX-floatingDrag.x))+'px';
 floating.panel.style.top=Math.max(0,Math.min(innerHeight-r.height,e.clientY-floatingDrag.y))+'px';floating.panel.style.right='auto';floating.panel.style.bottom='auto';
});
for(const event of ['pointerup','pointercancel','lostpointercapture'])floating.header.addEventListener(event,()=>{floatingDrag=null});
window.addEventListener('resize',()=>{if(!floating.window){floating.panel.style.left='';floating.panel.style.top='';floating.panel.style.right='';floating.panel.style.bottom=''}});
$('batterySaver').checked=devicePrefs.batterySaver;
 $('batterySaver').onchange=()=>{devicePrefs.batterySaver=$('batterySaver').checked;saveDevicePrefs()};
 $('backgroundAudio').checked=devicePrefs.backgroundAudio;
 function backgroundStatus(){$('backgroundStatus').textContent=devicePrefs.backgroundAudio!==nativeAudio?'Reopen the app to apply the audio engine change.':nativeAudio?'Native audio active · ambient visuals (not audio-reactive).':'Reactive audio active · background playback depends on your browser.'}
 $('backgroundAudio').onchange=()=>{devicePrefs.backgroundAudio=$('backgroundAudio').checked;saveDevicePrefs();backgroundStatus()};backgroundStatus();
 setupInstall({button:$('installApp'),status:$('installStatus'),dialog:$('installDialog'),close:$('closeInstall'),ios:$('installIOS'),android:$('installAndroid'),desktop:$('installDesktop')});
 if('audioSession' in navigator){try{navigator.audioSession.type='playback'}catch{}}
 document.addEventListener('visibilitychange',()=>{if(document.hidden){if(current&&!loading)remember(true)}else if(!audio.paused&&context?.state==='interrupted')context.resume().catch(()=>{})});
 setInterval(()=>{if(!document.hidden)pollCache()},1000);
 window.addEventListener('pagehide',e=>{if(current)remember(true);if(!e.persisted){audio.onpause=null;audio.pause();audio.removeAttribute('src');audio.load();localCache.clear()}});

createVisualizer({canvas:$('canvas'),mode:()=>$('mode').value,isPlaying:()=>!audio.paused&&!audio.ended,getAnalyser:()=>analyser,batterySaver:()=>devicePrefs.batterySaver,onBands:(low,mid,high,playing)=>{$('bassMeter').style.width=Math.round(low*100)+'%';$('midMeter').style.width=Math.round(mid*100)+'%';$('highMeter').style.width=Math.round(high*100)+'%';$('visualSignal').textContent=playing?(nativeAudio?'Ambient':'Live signal'):'Standby'}});
syncButtons();syncPlay();updateRange($('seek'));renderTrack();renderLyrics();loadLibrary().then(()=>pollCache()).catch(e=>toast(e.message));
