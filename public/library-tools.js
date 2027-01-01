// Library ordering and artist collections do not mutate the active playback queue.
const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
const cmp=(a,b)=>collator.compare(String(a??''),String(b??''));
const tie=(a,b)=>cmp(a.artist,b.artist)||cmp(a.title,b.title)||cmp(a.id,b.id);
export const SORTS=['artist-asc','artist-desc','title-asc','title-desc','newest','oldest','size-desc','size-asc','lyrics','format'];
export function sortTracks(tracks,sort='artist-asc'){
 const sorters={
  'artist-asc':(a,b)=>cmp(a.artist,b.artist),
  'artist-desc':(a,b)=>cmp(b.artist,a.artist),
  'title-asc':(a,b)=>cmp(a.title,b.title),
  'title-desc':(a,b)=>cmp(b.title,a.title),
  newest:(a,b)=>(Date.parse(b.modified)||0)-(Date.parse(a.modified)||0),
  oldest:(a,b)=>(Date.parse(a.modified)||0)-(Date.parse(b.modified)||0),
  'size-desc':(a,b)=>(Number(b.size)||0)-(Number(a.size)||0),
  'size-asc':(a,b)=>(Number(a.size)||0)-(Number(b.size)||0),
  lyrics:(a,b)=>Number(!!b.hasLyrics)-Number(!!a.hasLyrics),
  format:(a,b)=>cmp(a.mime,b.mime)
 };
 const compare=sorters[sort]||sorters['artist-asc'];
 return tracks.slice().sort((a,b)=>compare(a,b)||tie(a,b));
}
export function artistGroups(tracks){
 const map=new Map();
 for(const t of tracks){
  const name=String(t.artist||'Unknown artist').trim()||'Unknown artist';
  const key=name.normalize('NFC').toLocaleLowerCase();
  if(!map.has(key))map.set(key,{key,name,tracks:[]});
  map.get(key).tracks.push(t);
 }
 return [...map.values()].sort((a,b)=>cmp(a.name,b.name));
}
export function filenameFields(name){
 const match=String(name).match(/^(.*)\.(mp3|m4a)$/i);
 if(!match)return null;
 const parts=match[1].match(/^(.+?)(?:\s*[—–]\s*|\s+-\s+)(.+)$/u);
 return {extension:match[2].toLowerCase(),artist:parts?parts[1].trim():'',title:parts?parts[2].trim():match[1].trim()};
}
export function lyricsJSON(lines){
 return JSON.stringify(Object.fromEntries(lines.map(line=>[String(line.time),line.text])),null,2);
}
