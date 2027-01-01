// Google Drive REST client for the Workers Web APIs. No Node filesystem access.
import {classifyDrivePage,validDriveId} from "../src/drive-files.js";
const encoder = new TextEncoder();
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/drive/v3/';
const tokenCache = new Map();
export const validId = validDriveId;
const base64url = bytes => {
  let s=''; for (const b of bytes) s+=String.fromCharCode(b);
  return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
};
const json64 = obj => base64url(encoder.encode(JSON.stringify(obj)));
const unpem = pem => Uint8Array.from(atob(pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'')), ch=>ch.charCodeAt(0));
export class DriveClient {
  constructor(env, fetcher=(...args)=>fetch(...args), cache=tokenCache) {
    this.env=env; this.fetcher=fetcher; this.cache=cache;
  }
  async accessToken(force=false,write=false) {
    const env=this.env;
    const credential=env.GOOGLE_REFRESH_TOKEN || env.GOOGLE_SERVICE_ACCOUNT_JSON;
    const scope='https://www.googleapis.com/auth/drive'+(write?'':'.readonly');
    if(!credential)throw Error('Configure GOOGLE_SERVICE_ACCOUNT_JSON or OAuth secrets in the Worker');
    // Cache only completed tokens; never share an in-flight fetch between requests.
    const key=base64url(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(
      JSON.stringify([credential,env.GOOGLE_CLIENT_ID||'',env.GOOGLE_CLIENT_SECRET||'',scope])
    ))));
    if(!force){const hit=this.cache.get(key);if(hit&&hit.expires>Date.now()+60000)return hit.token}
    let params;
    if(env.GOOGLE_REFRESH_TOKEN) {
      if(!env.GOOGLE_CLIENT_ID||!env.GOOGLE_CLIENT_SECRET)throw Error('Configure OAuth client ID and secret');
      params={grant_type:'refresh_token',refresh_token:env.GOOGLE_REFRESH_TOKEN,client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET};
    } else {
      let account;
      try {account=JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON)} catch {throw Error('Invalid service account JSON')}
      if(!account?.client_email||!account?.private_key)throw Error('Service account JSON must contain client_email and private_key');
      let keyMaterial;
      try {keyMaterial=await crypto.subtle.importKey('pkcs8',unpem(account.private_key),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign'])}catch{throw Error('Invalid service account private key')}
      const now=Math.floor(Date.now()/1000);
      const unsigned=json64({alg:'RS256',typ:'JWT'})+'.'+json64({
        iss:account.client_email,scope,aud:TOKEN_URL,iat:now,exp:now+3600
      });
      const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keyMaterial,encoder.encode(unsigned));
      params={grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:unsigned+'.'+base64url(new Uint8Array(signature))};
    }
    const response=await this.fetcher(TOKEN_URL,{method:'POST',body:new URLSearchParams(params),cache:'no-store',redirect:'error'});
    if(!response.ok){await response.body?.cancel();throw Error('Google authentication failed ('+response.status+')')}
    const data=await response.json();
    if(!data.access_token)throw Error('Google returned no access token');
    if(this.cache.size>=4)this.cache.clear();
    this.cache.set(key,{token:data.access_token,expires:Date.now()+Number(data.expires_in||3600)*1000});
    return data.access_token;
  }
  async request(path, params={}, signal,write=false) {
    const url=new URL(API+path);
    for(const [k,v] of Object.entries(params))if(v!==undefined&&v!==null&&v!=='')url.searchParams.set(k,String(v));
    for(let attempt=0;attempt<2;attempt++) {
      const token=await this.accessToken(attempt>0,write);
      const r=await this.fetcher(url.toString(),{
        headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal
      });
      if(r.status===401&&attempt===0){await r.body?.cancel();continue}
      if(!r.ok){await r.body?.cancel();throw Error('Google Drive request failed ('+r.status+')')}
      return r;
    }
    throw Error('Google Drive authentication failed');
  }
  async listPage(folder,pageToken,signal,pageSize=50) {
    if(!validId(folder))throw Error('Invalid folder ID');
    const r=await this.request('files',{
      q:"'"+folder+"' in parents and trashed = false",
      fields:'nextPageToken,files(id,name,mimeType,size,modifiedTime)',pageSize,pageToken,
      supportsAllDrives:true,includeItemsFromAllDrives:true
    },signal);
    const data=await r.json();
    return {...classifyDrivePage(data.files,folder),pageToken:data.nextPageToken||null};
  }
  async download(id,signal){
    if(!validId(id))throw Error('Invalid track ID');
    return this.request('files/'+encodeURIComponent(id),{alt:'media',supportsAllDrives:true},signal);
  }
  async metadata(id,signal){
    if(!validId(id))throw Error('Invalid Drive file ID');
    return (await this.request('files/'+encodeURIComponent(id),{supportsAllDrives:true,fields:'id,name,mimeType,size,modifiedTime,parents,trashed,driveId,capabilities(canAddChildren,canEdit)'},signal,true)).json();
  }
  async siblings(folder,stemKey,signal){
    const tracks=[],lyrics=[];let cursor=null,pages=0;
    do{
      if(++pages>32)throw Error('Folder has too many files for safe upload; use a smaller configured folder');
      const page=await this.listPage(folder,cursor,signal,1000);
      tracks.push(...page.tracks.filter(t=>t.stemKey===stemKey));
      lyrics.push(...page.lyricFiles.filter(t=>t.stemKey===stemKey));cursor=page.pageToken;
    }while(cursor);
    return {tracks,lyrics};
  }
  async beginUpload({name,folder,mime,size,id},signal){
    if(!validId(folder)||(id&&!validId(id)))throw Error('Invalid Drive target');
    const url=new URL('https://www.googleapis.com/upload/drive/v3/files'+(id?'/'+encodeURIComponent(id):''));
    url.searchParams.set('uploadType','resumable');url.searchParams.set('supportsAllDrives','true');
    url.searchParams.set('fields','id,name,mimeType,size,modifiedTime,parents');
    const meta={name,mimeType:mime,...(!id?{parents:[folder]}:{})};
    const r=await this.fetcher(url.toString(),{method:id?'PATCH':'POST',headers:{
      Authorization:'Bearer '+await this.accessToken(false,true),'Content-Type':'application/json; charset=UTF-8',
      'X-Upload-Content-Type':mime,'X-Upload-Content-Length':String(size)
    },body:JSON.stringify(meta),cache:'no-store',redirect:'manual',signal});
    if(!r.ok){await r.body?.cancel();throw Error('Drive refused the upload ('+r.status+'). Check write scope, folder permissions and storage quota.')}
    const location=r.headers.get('Location');await r.body?.cancel();
    return this.uploadURL(location);
  }
  uploadURL(value){
    let u;try{u=new URL(value)}catch{throw Error('Invalid Drive upload session')}
    if(u.protocol!=='https:'||u.hostname!=='www.googleapis.com'||u.port||u.username||u.password||!u.pathname.startsWith('/upload/drive/v3/files')||!u.searchParams.has('upload_id'))throw Error('Invalid Drive upload session');
    return u.toString();
  }
  async putChunk(location,bytes,offset,total,mime,signal){
    const body=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
    const r=await this.fetcher(this.uploadURL(location),{method:'PUT',headers:{
      Authorization:'Bearer '+await this.accessToken(false,true),'Content-Type':mime,
      'Content-Range':body.byteLength?'bytes '+offset+'-'+(offset+body.byteLength-1)+'/'+total:'bytes */'+total
    },body,cache:'no-store',redirect:'manual',signal});
    if(r.status===308){
      const range=r.headers.get('Range'),match=range?.match(/^bytes=0-(\d+)$/);await r.body?.cancel();
      return {offset:match?Number(match[1])+1:0,done:false};
    }
    if(!r.ok){await r.body?.cancel();throw Error('Drive upload failed ('+r.status+'). Check permissions and quota or retry.')}
    return {offset:total,done:true,file:await r.json()};
  }
  async saveJSON({name,folder,text,id},signal){
    const bytes=encoder.encode(text),mime='application/json';
    const location=await this.beginUpload({name,folder,mime,size:bytes.length,id},signal);
    const result=await this.putChunk(location,bytes,0,bytes.length,mime,signal);
    if(!result.done||!validId(result.file?.id))throw Error('Drive did not confirm the JSON write');
    return result.file;
  }

}
