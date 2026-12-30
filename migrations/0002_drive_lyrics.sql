-- Idempotent upgrade: retain old playlists, favorites and demo lyrics.
-- Live lyrics are resolved by Drive file ID, never copied into D1.
CREATE TABLE IF NOT EXISTS drive_lyrics (
  track_id TEXT PRIMARY KEY REFERENCES tracks(id),
  file_id TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('json','txt','lrc')),
  modified TEXT
);
CREATE TABLE IF NOT EXISTS sync_file_names (
  run_id TEXT NOT NULL,
  id TEXT NOT NULL,
  folder TEXT NOT NULL,
  stem TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('audio','json','txt','lrc')),
  modified TEXT,
  PRIMARY KEY (run_id,id)
);
CREATE INDEX IF NOT EXISTS sync_file_names_match
  ON sync_file_names(run_id,folder,stem,format,modified,id);
