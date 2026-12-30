import {createServer} from 'node:http';
import {existsSync} from 'node:fs';
import {mkdir,readFile,readdir,unlink} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {timingSafeEqual} from 'node:crypto';
import {openDB,indexTracks,getTrack} from './db.js';
import {DriveSource,DemoSource,demoLyrics} from './drive.js';
import {readDriveLyrics} from './lyrics.js';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const json=(res,data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data))};
async function body(req){let parts=[],size=0;for await(const c of req){size+=c.length;if(size>1024*1024)throw fail('Request exceeds 1 MB',413);parts.push(c)}try{return JSON.parse(Buffer.concat(parts).toString()||'{}')}catch{throw fail('Invalid JSON')}}
// Upgrade from v1.0: remove only the app's old, hashed temporary audio files.
async function removeLegacyCache(dir) {
 const old = join(dir, 'cache');
 let entries;
 try { entries = await readdir(old, {withFileTypes:true}); }
 catch (err) { if(err.code==='ENOENT')return; throw err; }
 for(const entry of entries) if(entry.isFile() && /^[a-f0-9]{64}\.(audio|part)$/.test(entry.name)) await unlink(join(old,entry.name));
}
export async function createApp(env=process.env,overrideSource){
 const dir=resolve(env.DATA_DIR||join(root,'storage'));await mkdir(dir,{recursive:true});const db=openDB(join(dir,'zainic.sqlite'));const demo=env.DEMO_MODE!=='false';const source=overrideSource||(demo?new DemoSource():new DriveSource(env));await removeLegacyCache(dir);
 const getFolders=()=>JSON.parse(db.prepare('SELECT value FROM config WHERE key=?').get('folders')?.value||JSON.stringify((env.DRIVE_FOLDER_IDS||'').split(',').map(s=>s.trim()).filter(Boolean)));
 let syncing=null;async function sync(folders=getFolders()){if(syncing)throw fail('Library sync already running',409);syncing=(async()=>{if(!demo&&!folders.length)throw fail('Add a Google Drive folder ID first');const tracks=await source.list(folders);indexTracks(db,tracks);if(demo)for(const t of tracks)db.prepare('INSERT OR IGNORE INTO lyrics(track_id,body) VALUES(?,?)').run(t.id,JSON.stringify(demoLyrics));return tracks.length})();try{return await syncing}finally{syncing=null}}
 if(demo||getFolders().length){try{await sync()}catch(err){console.error('Initial library sync:',err.message)}}
 const password=env.APP_PASSWORD||'',user=env.APP_USER||'zainic';if(!password&&env.HOST&&env.HOST!=='127.0.0.1'&&env.HOST!=='localhost'&&env.HOST!=='::1')console.warn('WARNING: No APP_PASSWORD; do not expose this server publicly.');
 function auth(req){if(!password)return true;const provided=Buffer.from(req.headers.authorization||'');const expected=Buffer.from('Basic '+Buffer.from(user+':'+password).toString('base64'));return provided.length===expected.length&&timingSafeEqual(provided,expected)}
 const track=id=>{const t=getTrack(db,id);if(!t)throw fail('Track not found',404);return t};
 const server=createServer(async(req,res)=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; media-src 'self' blob:; connect-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'");try{
  if(!auth(req)){res.writeHead(401,{'WWW-Authenticate':'Basic realm="Zainic Music", charset="UTF-8"'});return res.end('Authentication required')}
  const url=new URL(req.url,'http://localhost');const p=url.pathname,m=req.method;
  if(!['GET','HEAD'].includes(m)&&req.headers['sec-fetch-site']==='cross-site')throw fail('Cross-site request rejected',403);
  if(!['GET','HEAD'].includes(m)&&!String(req.headers['content-type']||'').startsWith('application/json'))throw fail('Expected application/json',415);
  if(p==='/api/library'&&m==='GET')return json(res,{demo,tracks:db.prepare('SELECT t.*, CASE WHEN t.folder=\'demo\' THEN EXISTS(SELECT 1 FROM lyrics l WHERE l.track_id=t.id) ELSE EXISTS(SELECT 1 FROM drive_lyrics l WHERE l.track_id=t.id) END AS hasLyrics, EXISTS(SELECT 1 FROM favorites f WHERE f.track_id=t.id) AS favorite FROM tracks t WHERE available=1 ORDER BY artist,title').all(),playlists:db.prepare('SELECT * FROM playlists ORDER BY name').all()});
  if(p==='/api/admin'&&m==='GET')return json(res,{demo,folders:getFolders(),audioStorage:"browser"});
  if(p==='/api/admin/sync'&&m==='POST'){const b=await body(req);const folders=b.folders??getFolders();if(!Array.isArray(folders)||folders.length>100||folders.some(f=>typeof f!=='string'||!/^[\w-]+$/.test(f)))throw fail('Enter valid folder IDs');let count;try{count=await sync(folders)}catch(e){throw fail(e.message,e.status||502)}db.prepare('INSERT INTO config(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('folders',JSON.stringify(folders));return json(res,{count})}
  // Relay authorized Drive bytes directly to the browser, with backpressure.
  // No file writes, server audio cache, or full-track buffer for Drive media.
  const audio=p.match(/^\/api\/audio\/([^/]+)$/);
  if(audio&&m==='GET'){
   const t=track(decodeURIComponent(audio[1]));
   const controller=new AbortController();
   const abort=()=>controller.abort();
   res.once('close',abort);
   try {
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(10*60*1000)]);
    const stream=await source.download(t.id,signal);
    if(signal.aborted){stream.destroy();return;}
    res.writeHead(200,{'Content-Type':t.mime,'Cache-Control':'private, no-store','X-Accel-Buffering':'no','Accept-Ranges':'none'});
    await pipeline(stream,res,{signal});
   } catch(e) {
    if(controller.signal.aborted||res.destroyed)return;
    if(res.headersSent)return res.destroy();
    throw fail('Audio source unavailable: '+e.message,502);
   } finally {res.removeListener('close',abort);}
   return;
  }
  const lyric=p.match(/^\/api\/lyrics\/([^/]+)$/);
  if(lyric){
   if(m!=='GET')throw fail('Lyrics are managed in Google Drive',405);
   const t=track(decodeURIComponent(lyric[1]));
   if(demo)return json(res,JSON.parse(db.prepare('SELECT body FROM lyrics WHERE track_id=?').get(t.id)?.body||'[]'));
   const sidecar=db.prepare('SELECT file_id,format FROM drive_lyrics WHERE track_id=?').get(t.id);
   if(!sidecar)return json(res,[]);
   try{
    const response=await source.downloadLyrics(sidecar.file_id,AbortSignal.timeout(60000));
    return json(res,await readDriveLyrics(response,sidecar.format));
   }catch(e){throw fail(e.status?e.message:'Unable to load lyrics from Google Drive. Refresh the library and try again.',e.status||502)}
  }
  if(p==='/api/favorites'&&m==='POST'){const b=await body(req);const id=track(b.id).id;if(b.favorite)db.prepare('INSERT OR IGNORE INTO favorites VALUES(?)').run(id);else db.prepare('DELETE FROM favorites WHERE track_id=?').run(id);return json(res,{ok:true})}
  if(p==='/api/playlists'&&m==='POST'){const b=await body(req);if(typeof b.name!=='string'||!b.name.trim()||b.name.length>100)throw fail('Enter a playlist name');const r=db.prepare('INSERT INTO playlists(name) VALUES(?)').run(b.name.trim());return json(res,{id:Number(r.lastInsertRowid),name:b.name.trim()},201)}
  const playlist=p.match(/^\/api\/playlists\/(\d+)$/);if(playlist){const id=Number(playlist[1]);if(!db.prepare('SELECT id FROM playlists WHERE id=?').get(id))throw fail('Playlist not found',404);if(m==='GET')return json(res,db.prepare('SELECT pt.track_id AS id FROM playlist_tracks pt JOIN tracks t ON t.id=pt.track_id WHERE pt.playlist_id=? AND t.available=1 ORDER BY pt.position').all(id).map(x=>x.id));if(m==='PUT'){const b=await body(req);if(!Array.isArray(b.tracks)||b.tracks.length>10000)throw fail('Invalid playlist');b.tracks.forEach(track);db.exec('BEGIN');try{db.prepare('DELETE FROM playlist_tracks WHERE playlist_id=?').run(id);const ins=db.prepare('INSERT INTO playlist_tracks VALUES(?,?,?)');b.tracks.forEach((t,i)=>ins.run(id,t,i));db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}return json(res,{ok:true})}if(m==='DELETE'){db.prepare('DELETE FROM playlists WHERE id=?').run(id);return json(res,{ok:true})}}
  const staticFiles={'/':'index.html','/app.js':'app.js','/local-cache.js':'local-cache.js','/demo-audio.js':'demo-audio.js','/style.css':'style.css'};if(staticFiles[p]&&['GET','HEAD'].includes(m)){const f=staticFiles[p],content=await readFile(join(root,'public',f));res.writeHead(200,{'Content-Type':f.endsWith('.js')?'text/javascript; charset=utf-8':f.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8','Cache-Control':'no-cache'});return res.end(m==='HEAD'?undefined:content)}
  throw fail('Not found',404);
 }catch(e){if(res.headersSent)return res.destroy();if(!e.status)console.error(e);return json(res,{error:e.status?e.message:'Internal server error'},e.status||500)}});
 server.on('close',()=>db.close());return {server,db};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){if(existsSync('.env'))process.loadEnvFile('.env');const {server}=await createApp();const port=Number(process.env.PORT||3000),host=process.env.HOST||'127.0.0.1';server.listen(port,host,()=>console.log(`Zainic-Music listening on http://${host}:${port}`));}
