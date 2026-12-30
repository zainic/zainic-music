import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm,readdir,mkdir,writeFile} from 'node:fs/promises';import {join} from 'node:path';import {Readable} from 'node:stream';import {setTimeout as sleep} from 'node:timers/promises';import {parseLyrics} from '../src/lyrics.js';import {LocalAudioCache} from '../public/local-cache.js';import {DriveSource} from '../src/drive.js';import {createApp} from '../src/server.js';
const t=(id)=>({id,title:id,artist:'Test',mime:'audio/mpeg',size:12,modified:'1'});const wait=async f=>{for(let i=0;i<100;i++){if(await f())return;await sleep(15)}throw Error('Condition not reached')};
test('JSON and TXT lyrics sort timestamps, preserve blanks and reject invalid input',()=>{assert.deepEqual(parseLyrics('{"00:12.5":"second","1":"first"}'),[{time:1,text:'first'},{time:12.5,text:'second'}]);assert.deepEqual(parseLyrics('[00:02.50][00:04] line\n[00:05]','txt'),[{time:2.5,text:'line'},{time:4,text:'line'},{time:5,text:''}]);assert.throws(()=>parseLyrics('{"00:70":"bad"}'));assert.throws(()=>parseLyrics('{"1":12}'))});
test('browser cache reuses the next track, releases finished tracks, and revokes Blob URLs',async()=>{
 const calls=[],revoked=[];
 const c=new LocalAudioCache({maxBytes:40,fetcher:async url=>{calls.push(url);return new Response(new Uint8Array(12))},createURL:blob=>'blob:test-'+calls.length,revokeURL:url=>revoked.push(url)});
 c.retain(t('one'),t('two'));
 const [one,duplicate]=await Promise.all([c.ensure(t('one')),c.ensure(t('one'))]);
 assert.equal(one,duplicate);
 const two=await c.ensure(t('two'));
 assert.equal(c.report().bytes,24);
 c.retain(t('two'),t('three'));
 assert.deepEqual(revoked,[one]);
 assert.equal(await c.ensure(t('two')),two);
 assert.equal(calls.length,2);
 await c.ensure(t('three'));
 c.clear();
 assert.equal(c.report().bytes,0);
 assert.equal(c.report().tracks.length,0);
 assert.equal(revoked.length,3);
});
test('browser cache rejects over-limit downloads, including unknown-size streams',async()=>{
 const c=new LocalAudioCache({maxBytes:10,fetcher:async()=>new Response(new Uint8Array(12))});
 const x={...t('x'),size:null};
 c.retain(x);
 await assert.rejects(c.ensure(x),/cache is full/);
 assert.equal(c.report().bytes,0);
 assert.equal(c.report().tracks.length,0);
});
test('browser cache cancels stale prefetch and supports retry',async()=>{
 let signals=[],calls=0;
 const c=new LocalAudioCache({maxBytes:100,fetcher:async(url,{signal})=>{
  calls++;signals.push(signal);
  if(calls===1)return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}));
  return new Response(new Uint8Array(12));
 }});
 c.retain(t('old'));
 const pending=c.ensure(t('old'));
 c.retain(t('new'));
 await assert.rejects(pending,/Aborted/);
 assert.ok(signals[0].aborted);
 await c.ensure(t('new'));
 assert.equal(c.status(t('old')),'cloud');
 assert.equal(c.status(t('new')),'ready');
 c.clear();
});
test('promoting an unfinished prefetch uses its original request',async()=>{
 let finish,calls=0;
 const c=new LocalAudioCache({maxBytes:40,fetcher:async()=>{calls++;return new Promise(r=>{finish=()=>r(new Response(new Uint8Array(12)))})}});
 const a=t('next');
 c.retain(a);
 const prefetch=c.ensure(a);
 c.retain(a,t('later'));
 const playing=c.ensure(a);
 assert.strictEqual(prefetch,playing);
 finish();
 assert.equal(await playing,await prefetch);
 assert.equal(calls,1);
 c.clear();
});
test('when two tracks exceed the budget, next can download after current is released',async()=>{
 const c=new LocalAudioCache({maxBytes:20,fetcher:async()=>new Response(new Uint8Array(12))});
 const a=t('one'),b=t('two');
 c.retain(a,b);await c.ensure(a);await assert.rejects(c.ensure(b),/Not enough space/);
 c.retain(b);await c.ensure(b);
 assert.equal(c.status(b),'ready');assert.equal(c.report().bytes,12);c.clear();
});
test('browser cache invalidates a track when indexed version changes',async()=>{
 let calls=0;
 const c=new LocalAudioCache({fetcher:async()=>{calls++;return new Response(new Uint8Array(12))}});
 const a=t('same'),b={...a,modified:'2'};
 c.retain(a);await c.ensure(a);
 c.retain(b);await c.ensure(b);
 assert.equal(calls,2);assert.equal(c.report().tracks.length,1);c.clear();
});
test('Drive client handles paginated recursive listing and media download with OAuth',async()=>{let calls=[];const fetcher=async(url,opts)=>{const u=new URL(url);calls.push([u.pathname,u.searchParams.get('pageToken')]);if(u.hostname==='oauth2.googleapis.com')return Response.json({access_token:'test',expires_in:3600});assert.equal(opts.headers.Authorization,'Bearer test');if(u.searchParams.get('alt')==='media')return new Response(Buffer.from('audio'));const q=u.searchParams.get('q');if(q.includes("'child'"))return Response.json({files:[{id:'two',name:'Other.wav',mimeType:'audio/wav',size:'5'}]});if(u.searchParams.get('pageToken'))return Response.json({files:[{id:'one',name:'Artist - Song.mp3',mimeType:'application/octet-stream',size:'5'}]});return Response.json({nextPageToken:'next',files:[{id:'child',name:'Sub',mimeType:'application/vnd.google-apps.folder'}]})};const d=new DriveSource({GOOGLE_REFRESH_TOKEN:'x',GOOGLE_CLIENT_ID:'x',GOOGLE_CLIENT_SECRET:'x'},fetcher);const list=await d.list(['root']);assert.equal(list.length,2);assert.equal(list.find(x=>x.id==='one').artist,'Artist');const stream=await d.download('one');const chunks=[];for await(const c of stream)chunks.push(c);assert.equal(Buffer.concat(chunks).toString(),'audio');assert.equal(calls.filter(x=>x[0]==='/token').length,1)});
test('API relays audio; next track is fetched once; metadata persists; no server music files',async()=>{
 const dir=await mkdtemp(join(process.cwd(),'.test-zm-'));
 let server;
 const names=[];
 try{
  // Simulate a v1.0 cache and verify selective migration.
  const old=join(dir,'cache');await mkdir(old);
  const stale='a'.repeat(64)+'.audio';await writeFile(join(old,stale),'old audio');
  await writeFile(join(old,'readme.txt'),'keep this');
  const source={list:async()=>[t('one'),t('two'),t('three')],download:async id=>{names.push(id);return Readable.from([Buffer.from('0123456789ab')])}};
  ({server}=await createApp({DATA_DIR:dir,DEMO_MODE:'true'},source));
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const url='http://127.0.0.1:'+server.address().port;
  const call=async(path,method='GET',body)=>{const r=await fetch(url+'/api/'+path,{method,headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});assert.ok(r.ok,`${method} ${path}: ${r.status}`);return r.json()};
  const library=await call('library');assert.equal(library.tracks.length,3);
  assert.equal((await call('admin')).audioStorage,'browser');
  const tracks=Object.fromEntries(library.tracks.map(t=>[t.id,t]));
  const c=new LocalAudioCache({maxBytes:100,fetcher:(path,options)=>fetch(url+path,options)});
  c.retain(tracks.one,tracks.two);
  const one=await c.ensure(tracks.one);await c.ensure(tracks.two);
  assert.equal(await (await fetch(one)).text(),'0123456789ab');
  c.retain(tracks.two,tracks.three);
  await c.ensure(tracks.two);await c.ensure(tracks.three);
  assert.deepEqual(names,['one','two','three']);
  assert.equal(c.report().tracks.length,2);
  c.clear();assert.equal(c.report().tracks.length,0);
  const invalid=await fetch(url+'/api/audio/not-indexed');assert.equal(invalid.status,404);
  const lines=await call('lyrics/one');assert.equal(lines.length,6);
  assert.equal((await fetch(url+'/api/lyrics/one',{method:'PUT',headers:{'Content-Type':'application/json'},body:'{}'})).status,405);
  const p=await call('playlists','POST',{name:'Test'});await call('playlists/'+p.id,'PUT',{tracks:['one','two']});assert.deepEqual(await call('playlists/'+p.id),['one','two']);
  await call('favorites','POST',{id:'two',favorite:true});assert.equal((await call('library')).tracks.find(t=>t.id==='two').favorite,1);
  assert.deepEqual(await readdir(old),['readme.txt']);
  const files=await readdir(dir);assert.ok(files.every(f=>f==='cache'||f.startsWith('zainic.sqlite')));
  const headers=await fetch(url+'/api/audio/one');assert.equal(headers.headers.get('cache-control'),'private, no-store');assert.equal(headers.headers.get('x-accel-buffering'),'no');await headers.arrayBuffer();
 }finally{if(server)await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true})}
});
test('relay aborts upstream after client disconnect',async()=>{
 const dir=await mkdtemp(join(process.cwd(),'.test-zm-'));let server,upstream;
 try{
  const source={list:async()=>[t('one')],download:async(id,signal)=>{upstream=signal;return Readable.from((async function*(){while(!signal.aborted){yield Buffer.alloc(1024);await sleep(10)}})())}};
  ({server}=await createApp({DATA_DIR:dir,DEMO_MODE:'true'},source));
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const controller=new AbortController();
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/audio/one',{signal:controller.signal});
  const reader=res.body.getReader();await reader.read();controller.abort();await wait(()=>upstream.aborted);
  assert.ok((await readdir(dir)).every(f=>f.startsWith('zainic.sqlite')));
 }finally{if(server){server.closeAllConnections();await new Promise(r=>server.close(r))}await rm(dir,{recursive:true,force:true})}
});

test('Filename parsing handles the user’s em dash, spacing, uppercase extensions and same-folder matching',async()=>{
 const {classifyDrivePage,matchLyrics,filenameParts}=await import('../src/drive-files.js');
 const f=(id,name)=>({id,name,mimeType:'application/octet-stream',size:'12'});
 const root=classifyDrivePage([f('a','The Weeknd — Gone.mp3'),f('b','The Weeknd  — Gone.JSON'),f('c','Alan Walker — Alone.mp3'),f('d','Coldplay — Viva la Vida.mp3'),f('e','C418 — Sweden.M4A'),f('f','C418 — Sweden.txt'),f('g','Untagged.mp3')],'root');
 const other=classifyDrivePage([f('x','Alan Walker — Alone.json')],'other');
 const matches=matchLyrics(root.tracks,[...root.lyricFiles,...other.lyricFiles]);
 assert.deepEqual(matches.map(t=>[t.artist,t.title,t.mime,t.lyricFile?.id]),[
  ['The Weeknd','Gone','audio/mpeg','b'],
  ['Alan Walker','Alone','audio/mpeg',undefined],
  ['Coldplay','Viva la Vida','audio/mpeg',undefined],
  ['C418','Sweden','audio/mp4','f'],
  ['Unknown artist','Untagged','audio/mpeg',undefined]
 ]);
 assert.equal(filenameParts('Artist - Title — Remix.m4a').title,'Title — Remix');
 assert.equal(filenameParts('Beyonce\u0301 — Song.mp3').stemKey,filenameParts('Beyoncé – Song.JSON').stemKey);
});
test('Self-hosted Drive listing and lyrics API use sidecars without storing the lyric text',async()=>{
 const dir=await mkdtemp(join(process.cwd(),'.test-zm-'));let server;
 const fetcher=async(url)=>{
  const u=new URL(url);
  if(u.hostname==='oauth2.googleapis.com')return Response.json({access_token:'test',expires_in:3600});
  if(u.searchParams.get('alt')==='media')return new Response('{"0":"Sample"}');
  if(u.searchParams.get('pageToken'))return Response.json({files:[{id:'lyric',name:'Artist  — Title.json',mimeType:'application/json'}]});
  return Response.json({nextPageToken:'next',files:[{id:'song',name:'Artist — Title.m4a',mimeType:'application/octet-stream',size:'4'}]});
 };
 try{
  const source=new DriveSource({GOOGLE_REFRESH_TOKEN:'x',GOOGLE_CLIENT_ID:'x',GOOGLE_CLIENT_SECRET:'x'},fetcher);
  const {server:s,db}=await createApp({DATA_DIR:dir,DEMO_MODE:'false',DRIVE_FOLDER_IDS:'root'},source);server=s;
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const url='http://127.0.0.1:'+server.address().port;
  const library=await (await fetch(url+'/api/library')).json();
  assert.equal(library.tracks[0].hasLyrics,1);assert.equal(library.tracks[0].title,'Title');
  assert.equal(library.tracks[0].mime,'audio/mp4');
  assert.deepEqual(await (await fetch(url+'/api/lyrics/song')).json(),[{time:0,text:'Sample'}]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM lyrics").get().n,0);
  assert.equal(db.prepare("SELECT file_id FROM drive_lyrics WHERE track_id='song'").get().file_id,'lyric');
 }finally{if(server)await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true})}
});
test('M4A and MP3 browser Blob cache retains correct MIME types',async()=>{
 const seen=[];
 const c=new LocalAudioCache({fetcher:async()=>new Response(new Uint8Array(12)),createURL:blob=>{seen.push(blob.type);return 'blob:test-'+seen.length},revokeURL:()=>{}});
 const a=t('mp3'),b={...t('m4a'),mime:'audio/mp4'};
 c.retain(a,b);await c.ensure(a);await c.ensure(b);
 assert.deepEqual(seen,['audio/mpeg','audio/mp4']);c.clear();
});
