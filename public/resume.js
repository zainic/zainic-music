// Only queue identity and progress are persisted, never song or lyric bytes.
const KEY='zainic.resume.v1',MAX_TRACKS=20000;
export function readResume(storage,queue,find){
 try{
  const raw=JSON.parse(storage.getItem(KEY)||'null');
  if(!raw || !Array.isArray(raw.original) || !Array.isArray(raw.order) ||
    raw.original.length>MAX_TRACKS || raw.order.length!==raw.original.length ||
    !raw.original.every(id=>typeof id==='string') ||
    !raw.order.every(n=>Number.isInteger(n)&&n>=0&&n<raw.original.length) ||
    new Set(raw.order).size!==raw.order.length ||
    !Number.isInteger(raw.active)||raw.active<0||raw.active>=raw.original.length) return null;
  const id=raw.original[raw.active],track=find(id);
  if(!track || String(track.modified||'')!==raw.modified)return null;
  if(!queue.start(raw.original,raw.active,false))return null;
  const original=queue.entries.slice();
  queue.entries=raw.order.map(n=>original[n]);queue.filter(id=>!!find(id));
  return {id,time:Number.isFinite(raw.time)?Math.max(0,Math.min(86400,raw.time)):0};
 }catch{return null}
}
export function saveResume(storage,queue,track,time){
 try{
  if(!track||queue.currentId!==track.id||queue.original.length>MAX_TRACKS){
   storage.removeItem(KEY);return;
  }
  const keys=new Map(queue.original.map((entry,i)=>[entry,i]));
  storage.setItem(KEY,JSON.stringify({original:queue.original.map(e=>e.id),
   order:queue.entries.map(e=>keys.get(e)),active:keys.get(queue.active),
   modified:String(track.modified||''),time:Number.isFinite(time)?Math.max(0,Math.min(86400,time)):0}));
 }catch{}
}
