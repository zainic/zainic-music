import {validId} from './drive.js';

const err=(message,status=400)=>Object.assign(Error(message),{status});
const MAX_FOLDERS=2000, MAX_TRACKS=10000, MAX_STEPS=3000;
const guard='EXISTS (SELECT 1 FROM sync_state WHERE slot=1 AND run_id=? AND step=?)';
export const stmt=(db,sql,...params)=>db.prepare(sql).bind(...params);
export const first=(db,sql,...params)=>stmt(db,sql,...params).first();
export const all=async(db,sql,...params)=>(await stmt(db,sql,...params).all()).results;
export const run=(db,sql,...params)=>stmt(db,sql,...params).run();

export async function getFolders(db, env) {
  const saved=await first(db,'SELECT value FROM config WHERE key=?','folders');
  return saved?JSON.parse(saved.value):Array.from(new Set(String(env.DRIVE_FOLDER_IDS||'').split(',').map(x=>x.trim()).filter(Boolean)));
}
export async function startScan(db, folders) {
  if(!Array.isArray(folders)||!folders.length||folders.length>100||folders.some(f=>!validId(f)))
    throw err('Enter 1–100 valid Google Drive folder IDs');
  folders=[...new Set(folders)];
  const runId=crypto.randomUUID();
  const state={roots:folders,folders:[...folders],index:0,pageToken:null,discovered:0};
  await db.batch([
    stmt(db,'DELETE FROM sync_tracks'),
    stmt(db,'INSERT INTO sync_state(slot,run_id,step,body) VALUES(1,?,0,?) ON CONFLICT(slot) DO UPDATE SET run_id=excluded.run_id,step=0,body=excluded.body',runId,JSON.stringify(state))
  ]);
  return {done:false,runId,step:0,count:0};
}
export async function scanStep(db, drive, body, signal) {
  if(typeof body.runId!=='string'||!Number.isSafeInteger(body.step)||body.step<0)throw err('Invalid sync cursor');
  const row=await first(db,'SELECT run_id,step,body FROM sync_state WHERE slot=1');
  if(!row||row.run_id!==body.runId||row.step!==body.step)throw err('Sync was superseded or already advanced. Refresh the library again.',409);
  if(row.step>=MAX_STEPS)throw err('Folder scan exceeds 3,000 pages; select fewer folders',413);
  const s=JSON.parse(row.body);
  let data;try{data=await drive.listPage(s.folders[s.index],s.pageToken,signal)}catch(e){throw err(e.message,502)}
  const {tracks,folders,pageToken}=data;
  for(const folder of folders)if(!s.folders.includes(folder))s.folders.push(folder);
  s.discovered+=tracks.length;
  if(s.folders.length>MAX_FOLDERS||s.discovered>MAX_TRACKS)throw err('Library scan exceeds 2,000 folders or 10,000 audio entries. Select fewer folders.',413);
  s.pageToken=pageToken;
  if(!pageToken)s.index++;
  const finished=s.index>=s.folders.length;
  const runId=row.run_id,step=row.step,g=[runId,step];
  // One bulk JSON insert avoids a request/query per track. All writes below are
  // conditional on the same scan ID and step; concurrent retries cannot publish stale data.
  const stage=stmt(db,`INSERT INTO sync_tracks(run_id,id,title,artist,mime,size,folder,modified)
    SELECT ?,json_extract(value,'$.id'),json_extract(value,'$.title'),json_extract(value,'$.artist'),
      json_extract(value,'$.mime'),json_extract(value,'$.size'),json_extract(value,'$.folder'),json_extract(value,'$.modified')
    FROM json_each(?) WHERE ${guard}
    ON CONFLICT(run_id,id) DO UPDATE SET title=excluded.title,artist=excluded.artist,mime=excluded.mime,size=excluded.size,folder=excluded.folder,modified=excluded.modified`,runId,JSON.stringify(tracks),...g);
  if(!finished) {
    const result=await db.batch([stage,stmt(db,'UPDATE sync_state SET step=step+1,body=? WHERE slot=1 AND run_id=? AND step=?',JSON.stringify(s),...g)]);
    if(!result[1].meta.changes)throw err('Sync was superseded. Refresh again.',409);
    return {done:false,runId,step:step+1,count:s.discovered};
  }
  const result=await db.batch([
    stage,
    stmt(db,`SELECT count(*) AS count FROM sync_tracks WHERE run_id=? AND ${guard}`,runId,...g),
    stmt(db,`UPDATE tracks SET available=0 WHERE available=1 AND folder IS NOT 'demo'
      AND id NOT IN (SELECT id FROM sync_tracks WHERE run_id=?) AND ${guard}`,runId,...g),
    stmt(db,`INSERT INTO tracks(id,title,artist,mime,size,folder,modified,available)
      SELECT id,title,artist,mime,size,folder,modified,1 FROM sync_tracks WHERE run_id=? AND ${guard}
      ON CONFLICT(id) DO UPDATE SET title=excluded.title,artist=excluded.artist,mime=excluded.mime,size=excluded.size,folder=excluded.folder,modified=excluded.modified,available=1
      WHERE tracks.title IS NOT excluded.title OR tracks.artist IS NOT excluded.artist OR tracks.mime IS NOT excluded.mime OR tracks.size IS NOT excluded.size OR tracks.folder IS NOT excluded.folder OR tracks.modified IS NOT excluded.modified OR tracks.available IS NOT 1`,runId,...g),
    stmt(db,`INSERT INTO config(key,value) SELECT 'folders',? WHERE ${guard}
      ON CONFLICT(key) DO UPDATE SET value=excluded.value`,JSON.stringify(s.roots),...g),
    stmt(db,`DELETE FROM sync_tracks WHERE run_id=? AND ${guard}`,runId,...g),
    stmt(db,'DELETE FROM sync_state WHERE slot=1 AND run_id=? AND step=?',...g)
  ]);
  if(!result[6].meta.changes)throw err('Sync was superseded. Refresh again.',409);
  return {done:true,count:result[1].results[0].count};
}
