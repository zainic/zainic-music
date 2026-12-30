// Shared filename rules for Cloudflare and the self-hosted Node implementation.
const MIME = {mp3:'audio/mpeg',m4a:'audio/mp4',flac:'audio/flac',wav:'audio/wav',aac:'audio/aac',ogg:'audio/ogg',opus:'audio/ogg',webm:'audio/webm'};
const LYRIC_FORMATS = ['json','txt','lrc'];
const clean = value => value.normalize('NFC').trim().replace(/\s+/gu,' ');
export const validDriveId = v => typeof v === 'string' && /^[\w-]{1,256}$/.test(v);
export function filenameParts(filename) {
  const dot=filename.lastIndexOf('.');
  const ext=dot>0?filename.slice(dot+1).toLowerCase():'';
  const stem=clean(dot>0?filename.slice(0,dot):filename);
  // Split on the first artist/title delimiter; preserve dashes inside the title.
  const match=stem.match(/^(.+?)(?:\s*[—–]\s*|\s+-\s+)(.+)$/u);
  const artist=match?clean(match[1]):'Unknown artist',title=match?clean(match[2]):stem;
  // Keep unsplit names distinct from explicitly named "Unknown artist" files.
  const stemKey=JSON.stringify(match?[artist.toLowerCase(),title.toLowerCase()]:[stem.toLowerCase()]);
  return {ext,artist,title,stemKey};
}
export function classifyDrivePage(files,folder) {
  const tracks=[],folders=[],lyricFiles=[];
  for(const f of files||[]) {
    if(!validDriveId(f.id)||typeof f.name!=='string')continue;
    if(f.mimeType==='application/vnd.google-apps.folder'){folders.push(f.id);continue}
    if(String(f.mimeType||'').startsWith('application/vnd.google-apps.'))continue;
    const {ext,artist,title,stemKey}=filenameParts(f.name);
    if(!title)continue;
    if(LYRIC_FORMATS.includes(ext)){
      lyricFiles.push({id:f.id,folder,stemKey,format:ext,modified:f.modifiedTime||null});
      continue;
    }
    const mime=MIME[ext]||(/^audio\/[a-z0-9.+-]+$/i.test(f.mimeType||'')?f.mimeType:null);
    if(!mime)continue;
    const size=Number(f.size);
    tracks.push({id:f.id,title:title.slice(0,500),artist:artist.slice(0,500),mime,size:Number.isSafeInteger(size)&&size>0?size:null,folder,modified:f.modifiedTime||null,stemKey});
  }
  return {tracks,folders,lyricFiles};
}
const key=f=>JSON.stringify([f.folder,f.stemKey]);
const priority=f=>LYRIC_FORMATS.indexOf(f.format);
// JSON first, then TXT, then LRC; for duplicates use newest modified date,
// then lexicographic Drive ID so listing order never changes the result.
function preferred(a,b){
  if(priority(a)!==priority(b))return priority(a)<priority(b);
  if((a.modified||'')!==(b.modified||''))return (a.modified||'')>(b.modified||'');
  return a.id<b.id;
}
export function matchLyrics(tracks,lyrics) {
  const matches=new Map();
  for(const f of lyrics){const k=key(f),old=matches.get(k);if(!old||preferred(f,old))matches.set(k,f)}
  return tracks.map(t=>({...t,lyricFile:matches.get(key(t))||null}));
}
