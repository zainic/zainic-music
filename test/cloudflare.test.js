import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {createWorker} from '../worker/index.js';
import {DriveClient} from '../worker/drive.js';
import {demoAudioResponse} from '../public/demo-audio.js';
import {DemoSource} from '../src/drive.js';

// D1-compatible binding backed by SQLite, exercising real SQL and batch atomicity.
// Separately, README documents the Wrangler/workerd smoke test.
function adapter(){
 const raw=new DatabaseSync(':memory:');raw.exec('PRAGMA foreign_keys=ON');
 raw.exec(migration);raw.exec(lyricMigration);
 function query(sql,parameters=[]){
  const q=raw.prepare(sql);
  const execute=()=>{if(q.columns().length)return {results:q.all(...parameters),meta:{changes:0},success:true};const r=q.run(...parameters);return {results:[],meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)},success:true}};
  return {bind:(...values)=>query(sql,values),first:async()=>q.get(...parameters)||null,all:async()=>execute(),run:async()=>execute(),execute};
 }
 return {raw,prepare:sql=>query(sql),batch:async statements=>{raw.exec('BEGIN');try{const results=statements.map(s=>s.execute());raw.exec('COMMIT');return results}catch(e){raw.exec('ROLLBACK');throw e}}};
}
const migration=await readFile(new URL('../migrations/0001_initial.sql',import.meta.url),'utf8');
const lyricMigration=await readFile(new URL('../migrations/0002_drive_lyrics.sql',import.meta.url),'utf8');
const auth='Basic '+Buffer.from('zainic:private-test').toString('base64');
function setup({demo=true,drive}={}){
 const DB=adapter(),env={DB,DEMO_MODE:String(demo),APP_USER:'zainic',APP_PASSWORD:'private-test',ASSETS:{fetch:async()=>new Response('<html>player</html>',{headers:{'Content-Type':'text/html'}})}};
 const worker=createWorker({driveFactory:()=>drive});
 const request=(path,opts={})=>worker.fetch(new Request('https://zainic.test'+path,{...opts,headers:{Authorization:auth,...opts.headers}}),env);
 const call=async(path,method='GET',body,expected=200)=>{
  const r=await request('/api/'+path,{method,headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  assert.equal(r.status,expected,await r.clone().text());return r.json();
 };
 return {DB,env,worker,request,call};
}
const track=(id,folder='root')=>({id,title:'Track '+id,artist:'Artist',mime:'audio/mpeg',size:12,folder,modified:'1'});
test('Cloudflare Worker fails closed, challenges unauthorized users, protects write requests and serves HTML',async()=>{
 const {DB,env,request,worker}=setup();
 try{
  const un=await worker.fetch(new Request('https://zainic.test/api/library'),env);assert.equal(un.status,401);assert.match(un.headers.get('WWW-Authenticate'),/Basic/);
  const missing=await worker.fetch(new Request('https://zainic.test/'),{...env,APP_PASSWORD:''});assert.equal(missing.status,503);
  const page=await request('/');assert.equal(page.status,200);assert.match(page.headers.get('Content-Security-Policy'),/blob:/);assert.match(await page.text(),/player/);
  const cross=await request('/api/favorites',{method:'POST',headers:{Origin:'https://untrusted.test','Content-Type':'application/json'},body:'{"id":"midnight","favorite":true}'});assert.equal(cross.status,403);
 }finally{DB.raw.close()}
});
test('D1 demo library, lyrics, favorites, playlists, order, removal, and demo endpoint',async()=>{
 const {DB,call}=setup();
 try{
  const library=await call('library');assert.equal(library.tracks.length,4);assert.equal(library.clientDemo,true);
  assert.equal((await call('lyrics/midnight')).length,6);
  await call('lyrics/midnight','PUT',{text:'{}',format:'json'},405);
  await call('favorites','POST',{id:'midnight',favorite:true});assert.equal((await call('library')).tracks.find(t=>t.id==='midnight').favorite,1);
  const playlist=await call('playlists','POST',{name:'Test list'},201);
  await call('playlists/'+playlist.id,'PUT',{tracks:['rain','midnight','rain','horizon']});
  assert.deepEqual(await call('playlists/'+playlist.id),['rain','midnight','rain','horizon']);
  await call('playlists/'+playlist.id,'PUT',{tracks:['memory','rain']});
  assert.deepEqual(await call('playlists/'+playlist.id),['memory','rain']);
  await call('playlists/'+playlist.id,'PUT',{tracks:['missing']},400);
  await call('audio/midnight','GET',undefined,409);
  await call('playlists/'+playlist.id,'DELETE',{});
  assert.equal(DB.raw.prepare('SELECT COUNT(*) AS n FROM playlist_tracks').get().n,0);
 }finally{DB.raw.close()}
});
test('Drive sync paginates, traverses nested folders, publishes atomically and ignores old manually uploaded lyrics',async()=>{
 const drive={listPage:async(folder,page)=>folder==='root'&&!page?{tracks:[track('a')],folders:['child'],pageToken:'p2'}:folder==='root'?{tracks:[track('b')],folders:[],pageToken:null}:{tracks:[track('c','child')],folders:[],pageToken:null}};
 const {DB,call}=setup({demo:false,drive});
 try{
  DB.raw.prepare('INSERT INTO tracks VALUES(?,?,?,?,?,?,?,1)').run('old','Old','Artist','audio/mpeg',12,'root','1');
  DB.raw.prepare('INSERT INTO tracks VALUES(?,?,?,?,?,?,?,1)').run('a','Old name','Artist','audio/mpeg',12,'root','0');
  DB.raw.prepare('INSERT INTO lyrics VALUES(?,?)').run('a','[{"time":0,"text":"Keep me"}]');
  let d=await call('admin/sync','POST',{folders:['root']});assert.equal(d.done,false);
  const stale={runId:d.runId,step:d.step};
  d=await call('admin/sync','POST',stale);assert.equal(d.done,false);
  assert.deepEqual((await call('library')).tracks.map(t=>t.id),['a','old']); // staged data not visible
  await call('admin/sync','POST',stale,409);
  d=await call('admin/sync','POST',{runId:d.runId,step:d.step});assert.equal(d.done,false);
  d=await call('admin/sync','POST',{runId:d.runId,step:d.step});assert.deepEqual(d,{done:true,count:3});
  assert.deepEqual((await call('library')).tracks.map(t=>t.id),['a','b','c']);
  assert.deepEqual(await call('lyrics/a'),[]);
  assert.equal(DB.raw.prepare('SELECT body FROM lyrics WHERE track_id=?').get('a').body,'[{"time":0,"text":"Keep me"}]');
  assert.deepEqual((await call('admin')).folders,['root']);
  assert.equal(DB.raw.prepare('SELECT available FROM tracks WHERE id=?').get('old').available,0);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) AS n FROM sync_tracks').get().n,0);
 }finally{DB.raw.close()}
});
test('failed or superseded scan cannot remove the active library',async()=>{
 const drive={listPage:async()=>{throw Error('Drive unavailable')}};
 const {DB,call}=setup({demo:false,drive});
 try{
  DB.raw.prepare('INSERT INTO tracks VALUES(?,?,?,?,?,?,?,1)').run('old','Old','Artist','audio/mpeg',12,'root','1');
  const one=await call('admin/sync','POST',{folders:['root']});
  const two=await call('admin/sync','POST',{folders:['next']});
  await call('admin/sync','POST',{runId:one.runId,step:one.step},409);
  await call('admin/sync','POST',{runId:two.runId,step:two.step},502);
  assert.equal((await call('library')).tracks[0].id,'old');
 }finally{DB.raw.close()}
});
test('library cursor returns all tracks without duplicates',async()=>{
 const {DB,call}=setup({demo:false});
 try{
  const ins=DB.raw.prepare('INSERT INTO tracks VALUES(?,?,?,?,?,?,?,1)');
  for(let i=0;i<205;i++)ins.run('id'+String(i).padStart(3,'0'),'Song','Artist','audio/mpeg',10,'root','1');
  const p1=await call('library'),p2=await call('library?cursor='+p1.nextCursor);
  assert.equal(p1.tracks.length,200);assert.equal(p2.tracks.length,5);assert.equal(p2.nextCursor,null);
  assert.equal(new Set([...p1.tracks,...p2.tracks].map(x=>x.id)).size,205);
 }finally{DB.raw.close()}
});
test('audio uses an authorized indexed ID, returns a stream, bypasses caching, and never stores bytes',async()=>{
 let requested=[];
 const drive={download:async id=>{requested.push(id);return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array([1,2,3]));c.enqueue(new Uint8Array([4,5]));c.close()}}),{headers:{Authorization:'Bearer should-not-leak','Set-Cookie':'secret=1'}})}};
 const {DB,request,call}=setup({demo:false,drive});
 try{
  DB.raw.prepare('INSERT INTO tracks VALUES(?,?,?,?,?,?,?,1)').run('a','A','Artist','audio/mpeg',5,'root','1');
  await call('audio/missing','GET',undefined,404);
  const res=await request('/api/audio/a');assert.equal(res.status,200);assert.equal(res.headers.get('Cache-Control'),'private, no-store');
  assert.equal(res.headers.get('CDN-Cache-Control'),'no-store');assert.equal(res.headers.get('Authorization'),null);assert.equal(res.headers.get('Set-Cookie'),null);
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())],[1,2,3,4,5]);assert.deepEqual(requested,['a']);
  assert.deepEqual(DB.raw.prepare('SELECT id,size FROM tracks').all().filter(x=>x.id==='a').map(x=>({...x})),[{id:'a',size:5}]);
 }finally{DB.raw.close()}
});
test('Workers Drive auth signs a verifiable read-only service account JWT and reuses its token',async()=>{
 const keys=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
 const pk=Buffer.from(await crypto.subtle.exportKey('pkcs8',keys.privateKey)).toString('base64');
 let authCalls=0,mediaCalls=0;
 const fetcher=async(url,opts)=>{
  assert.equal(opts.cache,'no-store');assert.equal(opts.redirect,'error');
  if(url.includes('oauth2.googleapis.com')){
   authCalls++;
   const [head,body,sig]=opts.body.get('assertion').split('.');
   const claims=JSON.parse(Buffer.from(body,'base64url').toString());assert.equal(claims.scope,'https://www.googleapis.com/auth/drive.readonly');
   assert.ok(await crypto.subtle.verify('RSASSA-PKCS1-v1_5',keys.publicKey,Buffer.from(sig,'base64url'),Buffer.from(head+'.'+body)));
   return Response.json({access_token:'test-token',expires_in:3600});
  }
  assert.equal(opts.headers.Authorization,'Bearer test-token');
  const u=new URL(url);
  if(u.searchParams.get('alt')==='media'){mediaCalls++;return new Response('audio')}
  return Response.json({nextPageToken:'next',files:[{id:'song',name:'Artist - Title.mp3',mimeType:'application/octet-stream',size:'5'},{id:'child',name:'Child',mimeType:'application/vnd.google-apps.folder'}]});
 };
 const d=new DriveClient({GOOGLE_SERVICE_ACCOUNT_JSON:JSON.stringify({client_email:'test@example.invalid',private_key:'-----BEGIN PRIVATE KEY-----\n'+pk+'\n-----END PRIVATE KEY-----'})},fetcher,new Map());
 const page=await d.listPage('root');assert.equal(page.tracks[0].title,'Title');assert.equal(page.tracks[0].mime,'audio/mpeg');assert.deepEqual(page.folders,['child']);assert.equal(page.pageToken,'next');
 assert.equal(await (await d.download('song')).text(),'audio');assert.equal(authCalls,1);assert.equal(mediaCalls,1);
});
test('browser demo is the same local WAV as v1.1, with no server request',async()=>{
 const r=await demoAudioResponse('midnight');const bytes=Buffer.from(await r.arrayBuffer());
 const chunks=[];for await(const c of await new DemoSource().download('midnight'))chunks.push(c);
 assert.equal(bytes.length,3528044);assert.equal(bytes.subarray(0,4).toString(),'RIFF');assert.deepEqual(bytes,Buffer.concat(chunks));
});

test('Drive sidecars match across pages in the same folder, with fresh lyrics and no manual upload',async()=>{
 const {classifyDrivePage}=await import('../src/drive-files.js');
 const file=(id,name,modifiedTime='2026-01-01T00:00:00Z')=>({id,name,mimeType:'application/octet-stream',size:'8',modifiedTime});
 let removed=false,invalid=false,oversized=false;
 let downloads=[];
 const drive={
  listPage:async(folder,page)=>{
   let files;
   if(folder==='root'&&!page)files=[file('song','The Weeknd — Gone.MP3'),file('other','C418 — Sweden.m4a'),file('plain','No lyrics.mp3'),{id:'child',name:'Nested',mimeType:'application/vnd.google-apps.folder'}];
   else if(folder==='root')files=[file('older','The Weeknd — Gone.json'),file('txt','The Weeknd — Gone.txt'),...(removed?[]:[file('newer','the weeknd  —  gone.JSON','2026-02-01T00:00:00Z')]),file('sweden','C418 — Sweden.txt'),file('unmatched','No corresponding audio.json')];
   else files=[file('wrong','No lyrics.json'),file('childSong','Alan Walker — Alone.m4a'),file('childLyrics','Alan Walker — Alone.lrc')];
   if(removed&&folder==='root'&&page)files=files.filter(f=>!['older','txt'].includes(f.id));
   return {...classifyDrivePage(files,folder),pageToken:folder==='root'&&!page?'p2':null};
  },
  download:async id=>{
   downloads.push(id);
   if(id==='newer')return new Response(oversized?'x'.repeat(256*1024+1):invalid?'invalid json':'{"00:03.500":"Second","0":"First"}');
   if(id==='sweden')return new Response('[00:01.5] Sidecar text');
   if(id==='childLyrics')return new Response('[00:00] Nested lyrics');
   if(id==='other')return new Response(new Uint8Array([0,1,2,3]));
   throw Error('Unexpected media ID: '+id);
  }
 };
 const {DB,call,request}=setup({demo:false,drive});
 const refresh=async()=>{
  let d=await call('admin/sync','POST',{folders:['root']});
  while(!d.done)d=await call('admin/sync','POST',{runId:d.runId,step:d.step});
  return d;
 };
 try{
  assert.deepEqual(await refresh(),{done:true,count:4});
  assert.deepEqual(downloads,[]); // indexing never downloads song or lyric contents
  const library=await call('library'),byId=Object.fromEntries(library.tracks.map(t=>[t.id,t]));
  assert.equal(byId.song.title,'Gone');assert.equal(byId.song.artist,'The Weeknd');
  assert.equal(byId.song.mime,'audio/mpeg');assert.equal(byId.other.mime,'audio/mp4');
  assert.equal(byId.song.hasLyrics,1);assert.equal(byId.other.hasLyrics,1);
  assert.equal(byId.plain.hasLyrics,0);assert.equal(byId.childSong.hasLyrics,1);
  assert.deepEqual(await call('lyrics/song'),[{time:0,text:'First'},{time:3.5,text:'Second'}]);
  assert.deepEqual(await call('lyrics/other'),[{time:1.5,text:'Sidecar text'}]);
  assert.deepEqual(await call('lyrics/plain'),[]);
  assert.deepEqual(await call('lyrics/childSong'),[{time:0,text:'Nested lyrics'}]);
  await call('lyrics/newer','GET',undefined,404); // sidecars cannot be requested as track IDs
  await call('audio/newer','GET',undefined,404);
  await call('lyrics/song','PUT',{text:'{}'},405);
  await call('lyrics/song','DELETE',{},405);
  assert.deepEqual(downloads,['newer','sweden','childLyrics']);
  invalid=true;await call('lyrics/song','GET',undefined,422);
  invalid=false;oversized=true;await call('lyrics/song','GET',undefined,413);
  // A lyric failure must not block audio.
  const audio=await request('/api/audio/other');
  assert.equal(audio.status,200);assert.equal(audio.headers.get('Content-Type'),'audio/mp4');
  assert.deepEqual([...new Uint8Array(await audio.arrayBuffer())],[0,1,2,3]);
  await call('favorites','POST',{id:'song',favorite:true});
  removed=true;await refresh();
  const after=(await call('library')).tracks.find(t=>t.id==='song');
  assert.equal(after.hasLyrics,0);assert.equal(after.favorite,1);
  assert.deepEqual(await call('lyrics/song'),[]);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM lyrics WHERE track_id='song'").get().n,0);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) AS n FROM sync_file_names').get().n,0);
 }finally{DB.raw.close()}
});

test('v2.1 migration is safe to repeat and retains existing user data',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(migration);
  db.exec("INSERT INTO favorites VALUES('midnight'); INSERT INTO playlists(name) VALUES('My list');");
  db.exec(lyricMigration);db.exec(lyricMigration);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM favorites').get().n,1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM playlists').get().n,1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM lyrics').get().n,4);
 }finally{db.close()}
});
