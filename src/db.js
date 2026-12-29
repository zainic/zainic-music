import { DatabaseSync } from 'node:sqlite';
export function openDB(path){
 const db=new DatabaseSync(path);db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS tracks(id TEXT PRIMARY KEY,title TEXT NOT NULL,artist TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER,folder TEXT,modified TEXT,available INTEGER DEFAULT 1);
 CREATE TABLE IF NOT EXISTS lyrics(track_id TEXT PRIMARY KEY REFERENCES tracks(id),body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS favorites(track_id TEXT PRIMARY KEY REFERENCES tracks(id));
 CREATE TABLE IF NOT EXISTS playlists(id INTEGER PRIMARY KEY,name TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS playlist_tracks(playlist_id INTEGER REFERENCES playlists(id) ON DELETE CASCADE,track_id TEXT REFERENCES tracks(id),position INTEGER NOT NULL,PRIMARY KEY(playlist_id,position));
 CREATE TABLE IF NOT EXISTS config(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
 return db;
}
export function indexTracks(db,tracks){
 const up=db.prepare(`INSERT INTO tracks(id,title,artist,mime,size,folder,modified,available) VALUES(?,?,?,?,?,?,?,1) ON CONFLICT(id) DO UPDATE SET title=excluded.title,artist=excluded.artist,mime=excluded.mime,size=excluded.size,folder=excluded.folder,modified=excluded.modified,available=1`);
 db.exec('BEGIN');try{db.exec('UPDATE tracks SET available=0');for(const t of tracks)up.run(t.id,t.title,t.artist,t.mime,t.size??null,t.folder??null,t.modified??null);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
}
export const getTrack=(db,id)=>db.prepare('SELECT * FROM tracks WHERE id=? AND available=1').get(id);
