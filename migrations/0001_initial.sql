CREATE TABLE IF NOT EXISTS tracks (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, artist TEXT NOT NULL,
  mime TEXT NOT NULL, size INTEGER, folder TEXT, modified TEXT,
  available INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS lyrics (
  track_id TEXT PRIMARY KEY REFERENCES tracks(id), body TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS favorites (
  track_id TEXT PRIMARY KEY REFERENCES tracks(id)
);
CREATE TABLE IF NOT EXISTS playlists (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS playlist_tracks (
  playlist_id INTEGER REFERENCES playlists(id) ON DELETE CASCADE,
  track_id TEXT REFERENCES tracks(id), position INTEGER NOT NULL,
  PRIMARY KEY (playlist_id, position)
);
CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- A scan is staged until all selected folders have been read successfully.
CREATE TABLE IF NOT EXISTS sync_state (
  slot INTEGER PRIMARY KEY CHECK (slot=1),
  run_id TEXT NOT NULL, step INTEGER NOT NULL, body TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_tracks (
  run_id TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL,
  artist TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER,
  folder TEXT, modified TEXT, PRIMARY KEY (run_id,id)
);

-- Existing v1.1 demo metadata. Demo audio is rendered on the listener's device.
INSERT OR IGNORE INTO tracks(id,title,artist,mime,size,folder,modified,available) VALUES
  ('midnight','Midnight Signals','Zainic Sessions','audio/wav',3528044,'demo','1',1),
  ('rain','Digital Rain','Nightwave','audio/wav',3528044,'demo','1',1),
  ('horizon','Beyond the Horizon','Aether','audio/wav',3528044,'demo','1',1),
  ('memory','Memory of Tomorrow','Slow Orbit','audio/wav',3528044,'demo','1',1);
INSERT OR IGNORE INTO lyrics(track_id,body)
SELECT id,'[{"time":0,"text":"An echo in the quiet night"},{"time":7,"text":"City lights begin to fade"},{"time":14,"text":"Every color turns to sound"},{"time":21,"text":"We are drifting through the midnight"},{"time":28,"text":"Lost between the stars and sky"},{"time":35,"text":"Let the rhythm take us home"}]'
FROM tracks WHERE folder='demo';
