import {DriveClient,validId} from './drive.js';
import {readDriveLyrics} from '../src/lyrics.js';
import {writeEnabled,startUpload,musicChunk,uploadStatus,cancelUpload,saveLyrics} from './music-write.js';
import {getFolders,startScan,scanStep,stmt,first,all,run} from './sync.js';

const enc=new TextEncoder();
const CSP="default-src 'self'; script-src 'self'; style-src 'self'; media-src 'self' blob:; connect-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'";
const MAX_BODY=512*1024;
const PAGE=200;
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const safeHeaders={'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':CSP,'Cache-Control':'private, no-store'};
function json(data,status=200,headers={}) {
  return new Response(JSON.stringify(data),{status,headers:{...safeHeaders,'Content-Type':'application/json; charset=utf-8',...headers}});
}
async function authorized(request,env){
  const raw=request.headers.get('Authorization')||'';
  if(!raw.startsWith('Basic ')||raw.length>4096)return false;
  let expected='';
  for(const b of enc.encode((env.APP_USER||'zainic')+':'+env.APP_PASSWORD))expected+=String.fromCharCode(b);
  expected='Basic '+btoa(expected);
  // Compare fixed-size hashes without early exits.
  const [a,b]=await Promise.all([raw,expected].map(x=>crypto.subtle.digest('SHA-256',enc.encode(x))));
  const aa=new Uint8Array(a),bb=new Uint8Array(b);let diff=0;for(let i=0;i<aa.length;i++)diff|=aa[i]^bb[i];return diff===0;
}
async function readJSON(request) {
  if(!String(request.headers.get('Content-Type')||'').toLowerCase().startsWith('application/json'))throw fail('Expected application/json',415);
  if(Number(request.headers.get('Content-Length'))>MAX_BODY)throw fail('Request exceeds 512 KiB',413);
  const reader=request.body?.getReader();if(!reader)return {};
  const chunks=[];let size=0;
  try {
    while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY){await reader.cancel();throw fail('Request exceeds 512 KiB',413)}chunks.push(value)}
  }finally{reader.releaseLock()}
  const bytes=new Uint8Array(size);let n=0;for(const c of chunks){bytes.set(c,n);n+=c.byteLength}
  try {const obj=JSON.parse(new TextDecoder().decode(bytes)||'{}');if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error();return obj}catch{throw fail('Invalid JSON object')}
}
const trackFilter=demo=>demo?"t.folder='demo'":"t.folder IS NOT 'demo'";
const validPlaylistId=id=>Number.isSafeInteger(id)&&id>0;
const lookup=async(db,id,demo)=>{
  if(!validId(id))throw fail('Track not found',404);
  const t=await first(db,`SELECT t.* FROM tracks t WHERE t.id=? AND t.available=1 AND ${trackFilter(demo)}`,id);
  if(!t)throw fail('Track not found',404);return t;
};
function secureAsset(res) {
  const headers=new Headers(res.headers);
  for(const [k,v] of Object.entries(safeHeaders))headers.set(k,v);
  return new Response(res.body,{status:res.status,statusText:res.statusText,headers});
}
export function createWorker({driveFactory=env=>new DriveClient(env)}={}) {
  return {async fetch(request,env) {
    const url=new URL(request.url),p=url.pathname,m=request.method;
    try {
      // This also protects the first deployment before an owner password is set.
      if(!env.APP_PASSWORD)return json({error:'Set APP_PASSWORD in Cloudflare Worker secrets before using this app.'},503);
      if(!await authorized(request,env))return new Response('Authentication required',{status:401,headers:{...safeHeaders,'WWW-Authenticate':'Basic realm="Zainic Music", charset="UTF-8"'}});
      if(p!=='/api'&&!p.startsWith('/api/')){
        if(!['GET','HEAD'].includes(m))throw fail('Method not allowed',405);
        return secureAsset(await env.ASSETS.fetch(request));
      }
      const db=env.DB;if(!db)throw fail('Configure the D1 DB binding',503);
      const demo=env.DEMO_MODE!=='false';
      if(!['GET','HEAD'].includes(m)){
        const origin=request.headers.get('Origin');
        if((origin&&origin!==url.origin)||request.headers.get('Sec-Fetch-Site')==='cross-site')throw fail('Cross-site request rejected',403);
      }
      if(p==='/api/library'&&m==='GET'){
        const after=url.searchParams.get('cursor')||'';
        if(after&&!validId(after))throw fail('Invalid library cursor');
        const rows=await all(db,`SELECT t.*, CASE WHEN t.folder='demo' THEN EXISTS(SELECT 1 FROM lyrics l WHERE l.track_id=t.id)
          ELSE EXISTS(SELECT 1 FROM drive_lyrics l WHERE l.track_id=t.id) END AS hasLyrics,
          EXISTS(SELECT 1 FROM favorites f WHERE f.track_id=t.id) AS favorite FROM tracks t
          WHERE t.available=1 AND ${trackFilter(demo)} AND t.id>? ORDER BY t.id LIMIT ?`,after,PAGE+1);
        const more=rows.length>PAGE,tracks=rows.slice(0,PAGE);
        const playlists=after?[]:await all(db,'SELECT id,name FROM playlists ORDER BY name');
        return json({demo,clientDemo:demo,tracks,playlists,nextCursor:more?tracks.at(-1).id:null});
      }
      if(p==='/api/admin'&&m==='GET')return json({demo,folders:await getFolders(db,env),audioStorage:'browser',runtime:'cloudflare',writeEnabled:writeEnabled(env,demo)});
      if(p==='/api/admin/sync'&&m==='POST'){
        const b=await readJSON(request);
        if(demo)return json({done:true,count:4});
        if(b.runId)return json(await scanStep(db,driveFactory(env),b,request.signal));
        return json(await startScan(db,b.folders??await getFolders(db,env)));
      }
      if(p==='/api/music/uploads'&&m==='POST')return json(await startUpload(db,driveFactory(env),env,demo,await readJSON(request),request.signal),201);
      const upload=p.match(/^\/api\/music\/uploads\/([a-f0-9-]+)$/i);
      if(upload){
        if(m==='PUT')return json(await musicChunk(db,driveFactory(env),env,demo,upload[1],request));
        if(m==='POST'){await readJSON(request);return json(await uploadStatus(db,driveFactory(env),env,demo,upload[1],request.signal))}
        if(m==='DELETE'){await readJSON(request);return json(await cancelUpload(db,env,demo,upload[1]))}
      }
      const audio=p.match(/^\/api\/audio\/([^/]+)$/);
      if(audio&&m==='GET'){
        const t=await lookup(db,decodeURIComponent(audio[1]),demo);
        if(demo)throw fail('Demo audio is generated in the browser',409);
        let upstream;
        try{upstream=await driveFactory(env).download(t.id,request.signal)}catch(e){throw fail(e.message,502)}
        if(!upstream.body)throw fail('Empty audio response',502);
        // Stream Drive bytes through the Worker: no arrayBuffer(), Blob, KV, R2,
        // D1 audio writes or cache API. No upstream credential or URL is returned.
        return new Response(upstream.body,{status:200,headers:{...safeHeaders,'Content-Type':/^audio\/[a-z0-9.+-]+$/i.test(t.mime)?t.mime:'application/octet-stream','Accept-Ranges':'none','CDN-Cache-Control':'no-store'}});
      }
      const lyric=p.match(/^\/api\/lyrics\/([^/]+)$/);
      if(lyric){
        if(m==='PUT'){
          if(demo)throw fail('Demo lyrics are read-only',405);
          const t=await lookup(db,decodeURIComponent(lyric[1]),demo);
          return json(await saveLyrics(db,driveFactory(env),env,demo,t,await readJSON(request),request.signal));
        }
        if(m!=='GET')throw fail('Method not allowed',405);
        const t=await lookup(db,decodeURIComponent(lyric[1]),demo);
        if(demo)return json(JSON.parse((await first(db,'SELECT body FROM lyrics WHERE track_id=?',t.id))?.body||'[]'));
        const sidecar=await first(db,'SELECT file_id,format FROM drive_lyrics WHERE track_id=?',t.id);
        if(!sidecar)return json([]);
        try{
          const response=await driveFactory(env).download(sidecar.file_id,request.signal);
          return json(await readDriveLyrics(response,sidecar.format));
        }catch(e){throw fail(e.status?e.message:'Unable to load lyrics from Google Drive. Refresh the library and try again.',e.status||502)}
      }
      if(p==='/api/favorites'&&m==='POST'){
        const b=await readJSON(request),id=(await lookup(db,b.id,demo)).id;
        if(typeof b.favorite!=='boolean')throw fail('Expected favorite boolean');
        await run(db,b.favorite?'INSERT OR IGNORE INTO favorites(track_id) VALUES(?)':'DELETE FROM favorites WHERE track_id=?',id);
        return json({ok:true});
      }
      if(p==='/api/playlists'&&m==='POST'){
        const b=await readJSON(request);if(typeof b.name!=='string'||!b.name.trim()||b.name.length>100)throw fail('Enter a playlist name (1–100 characters)');
        const name=b.name.trim();
        const result=await run(db,'INSERT INTO playlists(name) VALUES(?)',name);
        return json({id:Number(result.meta.last_row_id),name},201);
      }
      const playlist=p.match(/^\/api\/playlists\/(\d+)$/);
      if(playlist){
        const id=Number(playlist[1]);
        if(!validPlaylistId(id)||!await first(db,'SELECT id FROM playlists WHERE id=?',id))throw fail('Playlist not found',404);
        if(m==='GET')return json((await all(db,`SELECT pt.track_id AS id FROM playlist_tracks pt JOIN tracks t ON t.id=pt.track_id WHERE pt.playlist_id=? AND t.available=1 AND ${trackFilter(demo)} ORDER BY pt.position`,id)).map(x=>x.id));
        if(m==='PUT'){
          const b=await readJSON(request);
          if(!Array.isArray(b.tracks)||b.tracks.length>2000||b.tracks.some(t=>!validId(t)))throw fail('Invalid playlist (maximum 2,000 tracks)');
          const ids=JSON.stringify(b.tracks);
          const valid=await first(db,`SELECT COUNT(*) AS count FROM json_each(?) j JOIN tracks t ON t.id=j.value WHERE t.available=1 AND ${trackFilter(demo)}`,ids);
          if(valid.count!==b.tracks.length)throw fail('One or more playlist tracks are unavailable');
          // Keep entries from the other mode. New entries keep the requested order.
          await db.batch([
            stmt(db,`DELETE FROM playlist_tracks WHERE playlist_id=? AND track_id IN (SELECT t.id FROM tracks t WHERE ${trackFilter(demo)})`,id),
            stmt(db,'INSERT INTO playlist_tracks(playlist_id,track_id,position) SELECT ?,value,CAST(key AS INTEGER)+COALESCE((SELECT max(position)+1 FROM playlist_tracks WHERE playlist_id=?),0) FROM json_each(?)',id,id,ids)
          ]);
          return json({ok:true});
        }
        if(m==='DELETE'){
          await readJSON(request);await run(db,'DELETE FROM playlists WHERE id=?',id);
          return json({ok:true});
        }
      }
      throw fail('Not found',404);
    }catch(e){
      if(e instanceof URIError)return json({error:'Invalid URL'},400);
      if(e.status)return json({error:e.message},e.status);
      // Avoid writing credentials, request bodies, or private Drive URLs to logs.
      console.error('Zainic-Music Worker error',e.name||'Error');
      return json({error:'Request failed. Check the D1 migration and Worker configuration.'},500);
    }
  }};
}
export default createWorker();
