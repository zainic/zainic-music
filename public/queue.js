// Keep queue operations pure so playback ordering can be tested independently.
export function shuffleTracks(ids, random=Math.random) {
 const result=ids.slice();
 for(let i=result.length-1;i>0;i--){
  const j=Math.floor(random()*(i+1));
  [result[i],result[j]]=[result[j],result[i]];
 }
 return result;
}
export function buildQueue(ids,index,shuffle=false,random=Math.random){
 if(!Number.isInteger(index)||index<0||index>=ids.length)return [];
 // In sequential mode start from the selected occurrence, not the first song.
 // In shuffle mode include every other occurrence, including earlier songs.
 return shuffle?shuffleTracks([...ids.slice(0,index),...ids.slice(index+1)],random):ids.slice(index+1);
}
export function moveQueueItem(ids,from,to){
 if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=ids.length||to>=ids.length||from===to)return ids.slice();
 const next=ids.slice();next.splice(to,0,next.splice(from,1)[0]);return next;
}
export function normalizePrefs(value={}){
 const modes=['aurora','spectrum','wave','tunnel','city','matrix','radar','particles','spectrogram','grid'];
 return {shuffle:value.shuffle===true,repeat:value.repeat===true,volume:Number.isFinite(value.volume)?Math.max(0,Math.min(1,value.volume)):.75,mode:modes.includes(value.mode)?value.mode:'city',follow:value.follow!==false};
}
