import {readFile} from 'node:fs/promises';
import {createSign} from 'node:crypto';
import {Readable} from 'node:stream';
import {classifyDrivePage,matchLyrics,validDriveId} from './drive-files.js';
const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
export class DriveSource {
 constructor(env=process.env,fetcher=fetch){this.env=env;this.fetch=fetcher;this.token=null;this.pending=null;}
 async accessToken(){
  if(this.token&&this.token.exp>Date.now()+60000)return this.token.value;
  if(!this.pending)this.pending=this.refresh().finally(()=>this.pending=null);
  return this.pending;
 }
 async refresh(){
  const e=this.env;let params,url='https://oauth2.googleapis.com/token';
  if(e.GOOGLE_REFRESH_TOKEN){params={client_id:e.GOOGLE_CLIENT_ID,client_secret:e.GOOGLE_CLIENT_SECRET,refresh_token:e.GOOGLE_REFRESH_TOKEN,grant_type:'refresh_token'}}
  else {if(!e.GOOGLE_APPLICATION_CREDENTIALS)throw Error('Set Google Drive credentials');const a=JSON.parse(await readFile(e.GOOGLE_APPLICATION_CREDENTIALS,'utf8'));const now=Math.floor(Date.now()/1000);const msg=enc({alg:'RS256',typ:'JWT'})+'.'+enc({iss:a.client_email,scope:'https://www.googleapis.com/auth/drive.readonly',aud:url,iat:now,exp:now+3600});const sig=createSign('RSA-SHA256').update(msg).sign(a.private_key,'base64url');params={grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:msg+'.'+sig}}
  const r=await this.fetch(url,{method:'POST',body:new URLSearchParams(params),signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(`Google authentication failed (${r.status})`);const t=await r.json();this.token={value:t.access_token,exp:Date.now()+t.expires_in*1000};return this.token.value;
 }
 async request(path,params={},signal){
  const url=new URL('https://www.googleapis.com/drive/v3/'+path);for(const [k,v] of Object.entries(params))if(v!==undefined)url.searchParams.set(k,v);
  for(let attempt=0;attempt<2;attempt++) {const r=await this.fetch(url,{headers:{Authorization:'Bearer '+await this.accessToken()},signal:signal??AbortSignal.timeout(60000)});if(r.status===401&&attempt===0){this.token=null;await r.body?.cancel();continue}if(!r.ok){await r.body?.cancel();throw Error(`Google Drive request failed (${r.status})`)}return r}
 }
 async list(folderIds){
  const result=new Map(),lyrics=new Map(),seen=new Set(),folders=[...folderIds];
  while(folders.length){
   const folder=folders.shift();if(seen.has(folder))continue;seen.add(folder);
   if(!validDriveId(folder))throw Error('Invalid Google Drive folder ID');let pageToken;
   do{
    const r=await this.request('files',{q:`'${folder}' in parents and trashed = false`,fields:'nextPageToken,files(id,name,mimeType,size,modifiedTime)',pageSize:1000,pageToken,supportsAllDrives:'true',includeItemsFromAllDrives:'true'});
    const data=await r.json(),page=classifyDrivePage(data.files,folder);
    folders.push(...page.folders);
    for(const track of page.tracks)result.set(track.id,track);
    for(const lyric of page.lyricFiles)lyrics.set(lyric.id,lyric);
    pageToken=data.nextPageToken;
   }while(pageToken);
  }
  return matchLyrics([...result.values()],[...lyrics.values()]);
 }
 async downloadLyrics(id,signal){
  if(!validDriveId(id))throw Error('Invalid lyric file ID');
  return this.request('files/'+encodeURIComponent(id),{alt:'media',supportsAllDrives:'true'},signal);
 }
 async download(id,signal){const r=await this.request('files/'+encodeURIComponent(id),{alt:'media',supportsAllDrives:'true'},signal);return Readable.fromWeb(r.body)}
}
const demo=[['midnight','Midnight Signals','Zainic Sessions',110],['rain','Digital Rain','Nightwave',146.83],['horizon','Beyond the Horizon','Aether',130.81],['memory','Memory of Tomorrow','Slow Orbit',98]];
export const demoLyrics=[{time:0,text:'An echo in the quiet night'},{time:7,text:'City lights begin to fade'},{time:14,text:'Every color turns to sound'},{time:21,text:'We are drifting through the midnight'},{time:28,text:'Lost between the stars and sky'},{time:35,text:'Let the rhythm take us home'}];
export class DemoSource {
 async list(){return demo.map(([id,title,artist])=>({id,title,artist,mime:'audio/wav',size:44+44100*2*40,folder:'demo',modified:'1'}))}
 async download(id){const row=demo.find(x=>x[0]===id);if(!row)throw Error('Unknown demo track');const rate=44100,n=rate*40,b=Buffer.alloc(44+n*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);for(let i=0;i<n;i++){const t=i/rate,f=row[3],ch=[1,1.1892,1.4983,1.3348][Math.floor(t/5)%4],env=Math.min(1,t/.4,(40-t)/.8);let v=(Math.sin(2*Math.PI*f*t)*.15+Math.sin(2*Math.PI*f*ch*2*t)*.10*(.5+.5*Math.sin(t*1.7))+Math.sin(2*Math.PI*f*2.01*t)*.07)*env;b.writeInt16LE(Math.round(v*32767),44+i*2)}return Readable.from([b])}
}
