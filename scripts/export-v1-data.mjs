// Export metadata only from a stopped v1.x SQLite instance. Import into a fresh
// migrated D1 database before using it. Never commit the private SQL output.
import {DatabaseSync} from 'node:sqlite';
import {existsSync,writeFileSync} from 'node:fs';
const [source,destination='zainic-import.sql']=process.argv.slice(2);
if(!source||!existsSync(source)||existsSync(destination)){
 console.error('Usage: node scripts/export-v1-data.mjs <existing-zainic.sqlite> [new-output.sql] (output must not already exist)');
 process.exit(1);
}
const db=new DatabaseSync(source,{readOnly:true});
const out=['-- PRIVATE metadata export for a fresh D1 database. Contains no audio or credentials.'];
const literal=v=>v===null?'NULL':typeof v==='number'&&Number.isSafeInteger(v)?String(v):typeof v==='string'?(v.includes('\0')?"CAST(X'"+Buffer.from(v).toString('hex')+"' AS TEXT)":"'"+v.replaceAll("'","''")+"'"):(()=>{throw Error('Unsupported value')})();
const tables=[
 ['tracks',['id','title','artist','mime','size','folder','modified','available'],['id']],
 ['lyrics',['track_id','body'],['track_id']],
 ['favorites',['track_id'],['track_id']],
 ['playlists',['id','name'],['id']],
 ['playlist_tracks',['playlist_id','track_id','position'],['playlist_id','position']],
 ['config',['key','value'],['key']]
];
try{
 for(const [table,cols,pk] of tables){
  const rows=db.prepare('SELECT '+cols.join(',')+' FROM '+table+(table==='config'?" WHERE key='folders'":'')).all();
  for(const row of rows){
   if(table==='tracks'&&row.folder==='demo')row.available=1;
   const changes=cols.filter(c=>!pk.includes(c));
   out.push('INSERT INTO '+table+'('+cols.join(',')+') VALUES('+cols.map(c=>literal(row[c])).join(',')+') ON CONFLICT('+pk.join(',')+') '+(changes.length?'DO UPDATE SET '+changes.map(c=>c+'=excluded.'+c).join(','):'DO NOTHING')+';');
  }
 }
 writeFileSync(destination,out.join('\n')+'\n',{flag:'wx',mode:0o600});console.log('Exported metadata to '+destination);
}finally{db.close()}
