// Manage only Drive metadata and bounded upload chunks. No audio files in D1.
import {filenameParts,classifyDrivePage,matchLyrics,validDriveId} from '../src/drive-files.js';
import {parseLyrics} from '../src/lyrics.js';
import {first,run,stmt,getFolders} from './sync.js';
const err=(message,status=400)=>Object.assign(Error(message),{status});
export const CHUNK=4*1024*1024,MAX_AUDIO=100*1024*1024;
const LIMIT=256*1024,TTL=60*60*1000;
const MIME={mp3:'audio/mpeg',m4a:'audio/mp4'};
const encoder=new TextEncoder();
export const writeEnabled=(env,demo)=>!demo&&String(env.DRIVE_WRITE_ENABLED).toLowerCase()==='true';
function enabled(env,demo){if(!writeEnabled(env,demo))throw err('Enable Drive writing in Cloudflare (DRIVE_WRITE_ENABLED=true). Demo mode cannot write.',403)}
const upstream=async fn=>{try{return await fn()}catch(e){if(e.status)throw e;throw err(e.message||'Google Drive write failed',502)}};
function nameInfo(name){
 if(typeof name!=='string'||name.length>240||/[\u0000-\u001f\u007f/\\]/u.test(name))throw err('Invalid filename');
 const parts=filenameParts(name);
 if(!name.includes(' — ')||!parts.artist||!parts.title||!MIME[parts.ext])throw err('Use Artist — Title.mp3 or Artist — Title.m4a');
 return {...parts,name,mime:MIME[parts.ext]};
}
export function normalizeLyrics(text,format){
 if(typeof text!=='string'||!['json','txt','lrc'].includes(format)||encoder.encode(text).length>LIMIT)throw err('Use a JSON, LRC or TXT file up to 256 KiB',413);
 let rows;try{rows=parseLyrics(text,format)}catch(e){throw err('Invalid lyrics: '+e.message,422)}
 const result={};
 for(const line of rows)result[String(line.time)]=line.text;
 const json=JSON.stringify(result,null,2)+'\n';
 if(encoder.encode(json).length>LIMIT)throw err('Converted JSON exceeds 256 KiB',413);
 return {json,rows};
}
async function writableFolder(drive,env,folder,signal,create=true){
 const meta=await upstream(()=>drive.metadata(folder,signal));
 if(meta.trashed||meta.mimeType!=='application/vnd.google-apps.folder')throw err('Drive folder is missing or unavailable',409);
 if(create&&!env.GOOGLE_REFRESH_TOKEN&&!meta.driveId)throw err('Service accounts cannot create files in personal My Drive. Configure user OAuth or use a Google Shared Drive.',403);
 if(create&&meta.capabilities?.canAddChildren!==true)throw err('The Drive credential cannot add files to this folder. Grant write access.',403);
 return meta;
}
async function session(db,id){
 if(!/^[a-f0-9-]{36}$/i.test(id))throw err('Invalid upload ID',404);
 const row=await first(db,'SELECT value FROM config WHERE key=?','upload:'+id);
 if(!row)throw err('Upload session expired. Start again, or refresh the library if the final chunk was sent.',404);
 const s=JSON.parse(row.value);if(s.expires<=Date.now()){await run(db,'DELETE FROM config WHERE key=?','upload:'+id);throw err('Upload session expired',410)}
 return s;
}
export async function startUpload(db,drive,env,demo,b,signal){
 enabled(env,demo);
 const info=nameInfo(b.name),folder=b.folder,size=b.size;
 if(b.lyrics!==undefined)normalizeLyrics(b.lyrics?.text,b.lyrics?.format);
 if(!validDriveId(folder)||!(await getFolders(db,env)).includes(folder))throw err('Select a configured Drive root folder',403);
 if(!Number.isSafeInteger(size)||size<1||size>MAX_AUDIO)throw err('Music must be between 1 byte and 100 MiB',413);
 if(await first(db,'SELECT slot FROM sync_state WHERE slot=1'))throw err('Finish refreshing the library before uploading',409);
 await writableFolder(drive,env,folder,signal);
 const matches=await upstream(()=>drive.siblings(folder,info.stemKey,signal));
 if(matches.tracks.length||matches.lyrics.length)throw err('A matching song or lyric already exists in this folder. Choose a different title or folder.',409);
 await run(db,"DELETE FROM config WHERE key LIKE 'upload:%' AND CAST(json_extract(value,'$.expires') AS INTEGER) <= ?",Date.now());
 const locked=await first(db,"SELECT key FROM config WHERE key LIKE 'upload:%' AND json_extract(value,'$.folder')=? AND json_extract(value,'$.stemKey')=? LIMIT 1",folder,info.stemKey);
 if(locked)throw err('An upload for this title is already in progress. Resume it or wait for expiry.',409);
 const uploadId=crypto.randomUUID(),location=await upstream(()=>drive.beginUpload({folder,name:info.name,mime:info.mime,size},signal));
 const s={folder,name:info.name,mime:info.mime,stemKey:info.stemKey,size,location,offset:0,expires:Date.now()+TTL};
 const reserved=await run(db,"INSERT INTO config(key,value) SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM config WHERE key LIKE 'upload:%' AND json_extract(value,'$.folder')=? AND json_extract(value,'$.stemKey')=?)",'upload:'+uploadId,JSON.stringify(s),folder,info.stemKey);
 if(!reserved.meta.changes)throw err('Another upload for this title started. Retry after it finishes.',409);
 return {uploadId,offset:0,chunkSize:CHUNK,size};
}
async function boundedChunk(request,expected){
 const size=Number(request.headers.get('Content-Length')||0);
 if(size&&size!==expected)throw err('Chunk length mismatch',400);
 if(expected<=0||expected>CHUNK||!request.body)throw err('Invalid chunk length',400);
 const buffer=new Uint8Array(expected),reader=request.body.getReader();let at=0;
 try{
  while(true){const {value,done}=await reader.read();if(done)break;if(at+value.byteLength>expected){await reader.cancel();throw err('Chunk exceeds expected size',413)}buffer.set(value,at);at+=value.byteLength}
 }finally{reader.releaseLock()}
 if(at!==expected)throw err('Incomplete audio chunk',400);return buffer;
}
async function publish(db,id,s,file){
 if(!validDriveId(file?.id)||file.name!==s.name||!file.parents?.includes(s.folder)||Number(file.size)!==s.size)throw err('Drive saved a file but returned unexpected metadata. Refresh the library.',502);
 const t=classifyDrivePage([file],s.folder).tracks[0];if(!t)throw err('Drive returned an unsupported audio file. Refresh library.',502);
 await db.batch([
  stmt(db,'INSERT INTO tracks(id,title,artist,mime,size,folder,modified,available) VALUES(?,?,?,?,?,?,?,1) ON CONFLICT(id) DO UPDATE SET title=excluded.title,artist=excluded.artist,mime=excluded.mime,size=excluded.size,folder=excluded.folder,modified=excluded.modified,available=1',t.id,t.title,t.artist,t.mime,t.size,t.folder,t.modified),
  stmt(db,'DELETE FROM config WHERE key=?','upload:'+id)
 ]);
 return {done:true,offset:s.size,trackId:t.id};
}
export async function musicChunk(db,drive,env,demo,id,request){
 enabled(env,demo);const s=await session(db,id);
 if(!(await getFolders(db,env)).includes(s.folder))throw err('Upload folder is no longer configured',403);
 const offset=Number(request.headers.get('X-Upload-Offset'));
 if(!request.headers.has('X-Upload-Offset')||!Number.isSafeInteger(offset)||offset!==s.offset)throw err('Upload offset changed. Check the upload status.',409);
 if(request.headers.get('Content-Type')!=='application/octet-stream')throw err('Expected binary audio chunk',415);
 const n=Math.min(CHUNK,s.size-offset),bytes=await boundedChunk(request,n);
 const result=await upstream(()=>drive.putChunk(s.location,bytes,offset,s.size,s.mime,request.signal));
 if(result.done)return publish(db,id,s,result.file);
 if(!Number.isSafeInteger(result.offset)||result.offset<offset||result.offset>offset+n||result.offset>=s.size)throw err('Invalid confirmed Drive upload offset',502);
 s.offset=result.offset;s.expires=Date.now()+TTL;await run(db,'UPDATE config SET value=? WHERE key=?',JSON.stringify(s),'upload:'+id);
 return {done:false,offset:s.offset};
}
export async function uploadStatus(db,drive,env,demo,id,signal){
 enabled(env,demo);const s=await session(db,id);
 if(!(await getFolders(db,env)).includes(s.folder))throw err('Upload folder is no longer configured',403);
 const result=await upstream(()=>drive.putChunk(s.location,new Uint8Array(0),0,s.size,s.mime,signal));
 if(result.done)return publish(db,id,s,result.file);
 if(!Number.isSafeInteger(result.offset)||result.offset<0||result.offset>=s.size)throw err('Invalid Drive upload offset',502);
 s.offset=result.offset;s.expires=Date.now()+TTL;await run(db,'UPDATE config SET value=? WHERE key=?',JSON.stringify(s),'upload:'+id);
 return {done:false,offset:s.offset,chunkSize:CHUNK,size:s.size};
}
export async function cancelUpload(db,env,demo,id){
 enabled(env,demo);await session(db,id);await run(db,'DELETE FROM config WHERE key=?','upload:'+id);
 return {ok:true};
}
export async function saveLyrics(db,drive,env,demo,t,b,signal){
 enabled(env,demo);
 const {json,rows}=normalizeLyrics(b.text,b.format);
 if(await first(db,'SELECT slot FROM sync_state WHERE slot=1'))throw err('Finish refreshing the library before editing lyrics',409);
 const meta=await upstream(()=>drive.metadata(t.id,signal));
 if(meta.trashed||!meta.parents?.includes(t.folder)||!meta.name)throw err('Track moved or removed. Refresh library first.',409);
 const parts=filenameParts(meta.name),name=meta.name.slice(0,meta.name.lastIndexOf('.'))+'.json';
 if(!validDriveId(t.folder)||!name||!parts.ext)throw err('Track naming or folder is invalid',409);
 const matches=await upstream(()=>drive.siblings(t.folder,parts.stemKey,signal));
 // The metadata lookup already confirms the track. Drive listing can lag a just-completed upload.
 const selected=matchLyrics([{...t,stemKey:parts.stemKey}],matches.lyrics)[0].lyricFile;
 if(selected){
  const existing=await upstream(()=>drive.metadata(selected.id,signal));
  if(existing.trashed||!existing.parents?.includes(t.folder)||filenameParts(existing.name||'').stemKey!==parts.stemKey||existing.capabilities?.canEdit!==true)throw err('Existing lyric file cannot be edited. Grant write access and refresh.',403);
 }else await writableFolder(drive,env,t.folder,signal);
 // Updating the selected legacy TXT/LRC also renames it to JSON without
 // deleting any other Drive files. The normal JSON-preferred scanner agrees.
 const written=await upstream(()=>drive.saveJSON({name,folder:t.folder,text:json,id:selected?.id},signal));
 if(!validDriveId(written.id)||written.name!==name||!written.parents?.includes(t.folder))throw err('Drive saved lyrics but returned unexpected metadata. Refresh library.',502);
 const ids=[...new Set([t.id,...matches.tracks.map(x=>x.id)])];
 await run(db,`INSERT INTO drive_lyrics(track_id,file_id,format,modified)
  SELECT t.id,?,'json',? FROM tracks t JOIN json_each(?) j ON t.id=j.value WHERE t.available=1 AND t.folder=?
  ON CONFLICT(track_id) DO UPDATE SET file_id=excluded.file_id,format='json',modified=excluded.modified`,written.id,written.modifiedTime||null,JSON.stringify(ids),t.folder);
 return {ok:true,lines:rows};
}
