// Keep queue operations pure so playback ordering can be tested independently.
export function shuffleTracks(ids, random=Math.random) {
 const result=ids.slice();
 for(let i=result.length-1;i>0;i--){
  const j=Math.floor(random()*(i+1));
  [result[i],result[j]]=[result[j],result[i]];
 }
 return result;
}
export function moveQueueItem(ids,from,to){
 if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=ids.length||to>=ids.length||from===to)return ids.slice();
 const next=ids.slice();next.splice(to,0,next.splice(from,1)[0]);return next;
}
// A session contains every occurrence, including the selected and earlier tracks.
// Stable entry identity (not track ID or array index) keeps duplicate songs and
// drag/reorder operations correct. Only an explicit removal changes membership.
export class PlaybackQueue {
 constructor(){this.reset()}
 reset(){this.original=[];this.entries=[];this.active=null;this.serial=0}
 get length(){return this.entries.length}
 get ids(){return this.entries.map(entry=>entry.id)}
 get index(){return this.active?this.entries.indexOf(this.active):-1}
 get currentId(){return this.active?.id??null}
 get nextIndex(){const next=this.index+1;return next<this.length?next:-1}
 get previousIndex(){const prev=this.index-1;return prev>=0?prev:-1}
 get nextId(){return this.entries[this.nextIndex]?.id??null}
 start(ids,index,shuffle=false,random=Math.random){
  if(!Number.isInteger(index)||index<0||index>=ids.length)return false;
  this.reset();
  this.original=ids.map(id=>({id,key:++this.serial}));
  this.entries=this.original.slice();
  this.active=this.entries[index];
  this.resetOrder(shuffle,random);
  return true;
 }
 select(index){
  if(!Number.isInteger(index)||index<0||index>=this.length)return null;
  this.active=this.entries[index];return this.active.id;
 }
 deselect(){this.active=null}
 resetOrder(shuffle,random=Math.random){
  // Re-shuffle the entire session, including earlier tracks, with the active
  // occurrence first. Turning shuffle off restores the original collection order.
  this.entries=shuffle
   ?(this.active?[this.active,...shuffleTracks(this.original.filter(entry=>entry!==this.active),random)]:shuffleTracks(this.original,random))
   :this.original.slice();
 }
 append(id){const entry={id,key:++this.serial};this.original.push(entry);this.entries.push(entry)}
 move(from,to){this.entries=moveQueueItem(this.entries,from,to)}
 remove(index){
  const entry=this.entries[index];if(!entry||entry===this.active)return false;
  this.entries.splice(index,1);this.original=this.original.filter(item=>item!==entry);return true;
 }
 retainCurrent(){
  this.original=this.active?[this.active]:[];this.entries=this.original.slice();
 }
 filter(keep){
  this.original=this.original.filter(entry=>keep(entry.id));
  const retained=new Set(this.original);
  this.entries=this.entries.filter(entry=>retained.has(entry));
  if(this.active&&!retained.has(this.active))this.active=null;
 }
}
export function normalizePrefs(value={}){
 const modes=['aurora','spectrum','wave','tunnel','city','matrix','radar','particles','spectrogram','grid'];
 return {shuffle:value.shuffle===true,repeat:value.repeat===true,volume:Number.isFinite(value.volume)?Math.max(0,Math.min(1,value.volume)):.75,mode:modes.includes(value.mode)?value.mode:'city',follow:value.follow!==false};
}
