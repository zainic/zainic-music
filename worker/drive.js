// Google Drive REST client for the Workers Web APIs. No Node filesystem access.
const encoder = new TextEncoder();
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/drive/v3/';
const MIME = {mp3:'audio/mpeg',flac:'audio/flac',wav:'audio/wav',m4a:'audio/mp4',aac:'audio/aac',ogg:'audio/ogg',opus:'audio/ogg',webm:'audio/webm'};
const tokenCache = new Map();
export const validId = v => typeof v === 'string' && /^[\w-]{1,256}$/.test(v);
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
  async accessToken(force=false) {
    const env=this.env;
    const credential=env.GOOGLE_REFRESH_TOKEN || env.GOOGLE_SERVICE_ACCOUNT_JSON;
    if(!credential)throw Error('Configure GOOGLE_SERVICE_ACCOUNT_JSON or OAuth secrets in the Worker');
    // Cache only completed tokens; never share an in-flight fetch between requests.
    const key=base64url(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(
      JSON.stringify([credential,env.GOOGLE_CLIENT_ID||'',env.GOOGLE_CLIENT_SECRET||''])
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
        iss:account.client_email,scope:'https://www.googleapis.com/auth/drive.readonly',aud:TOKEN_URL,iat:now,exp:now+3600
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
  async request(path, params={}, signal) {
    const url=new URL(API+path);
    for(const [k,v] of Object.entries(params))if(v!==undefined&&v!==null&&v!=='')url.searchParams.set(k,String(v));
    for(let attempt=0;attempt<2;attempt++) {
      const token=await this.accessToken(attempt>0);
      const r=await this.fetcher(url.toString(),{
        headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal
      });
      if(r.status===401&&attempt===0){await r.body?.cancel();continue}
      if(!r.ok){await r.body?.cancel();throw Error('Google Drive request failed ('+r.status+')')}
      return r;
    }
    throw Error('Google Drive authentication failed');
  }
  async listPage(folder,pageToken,signal) {
    if(!validId(folder))throw Error('Invalid folder ID');
    const r=await this.request('files',{
      q:"'"+folder+"' in parents and trashed = false",
      fields:'nextPageToken,files(id,name,mimeType,size,modifiedTime)',pageSize:50,pageToken,
      supportsAllDrives:true,includeItemsFromAllDrives:true
    },signal);
    const data=await r.json(), tracks=[],folders=[];
    for(const f of data.files||[]) {
      if(!validId(f.id)||typeof f.name!=='string')continue;
      if(f.mimeType==='application/vnd.google-apps.folder'){folders.push(f.id);continue}
      const ext=f.name.split('.').pop().toLowerCase();
      const mime=MIME[ext]||(/^audio\/[a-z0-9.+-]+$/i.test(f.mimeType||'')?f.mimeType:null);
      if(!mime)continue;
      const name=f.name.replace(/\.[^.]+$/,''),i=name.indexOf(' - ');
      const size=Number(f.size);
      tracks.push({id:f.id,title:(i<0?name:name.slice(i+3)).slice(0,500),artist:(i<0?'Unknown artist':name.slice(0,i)).slice(0,500),mime,size:Number.isSafeInteger(size)&&size>0?size:null,folder,modified:f.modifiedTime||null});
    }
    return {tracks,folders,pageToken:data.nextPageToken||null};
  }
  async download(id,signal){
    if(!validId(id))throw Error('Invalid track ID');
    return this.request('files/'+encodeURIComponent(id),{alt:'media',supportsAllDrives:true},signal);
  }
}
