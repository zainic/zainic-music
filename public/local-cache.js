// Temporary, tab-scoped audio cache. Audio bytes never enter localStorage
// (which is string-only) or the server filesystem.
export class LocalAudioCache {
  constructor({maxBytes = 256 * 1024 * 1024, fetcher = (...args) => fetch(...args), createURL = blob => URL.createObjectURL(blob), revokeURL = url => URL.revokeObjectURL(url), onChange = () => {}} = {}) {
    this.maxBytes = maxBytes;
    this.fetcher = fetcher;
    this.createURL = createURL;
    this.revokeURL = revokeURL;
    this.onChange = onChange;
    this.entries = new Map();
    this.wanted = new Set();
  }
  key(track) { return JSON.stringify([track.id, track.modified || '']); }
  retain(...tracks) {
    this.wanted = new Set(tracks.filter(Boolean).map(t => this.key(t)));
    for (const [key, entry] of this.entries) {
      if (!this.wanted.has(key)) this.remove(key, entry);
    }
    this.onChange();
  }
  remove(key, entry) {
    if (this.entries.get(key) !== entry) return;
    this.entries.delete(key);
    entry.controller.abort();
    if (entry.url) this.revokeURL(entry.url);
    entry.url = null;
    this.onChange();
  }
  get bytes() { return [...this.entries.values()].reduce((sum, e) => sum + e.bytes, 0); }
  status(track) { return this.entries.get(this.key(track))?.state || 'cloud'; }
  ensure(track) {
    const key = this.key(track);
    if (!this.wanted.has(key)) return Promise.reject(Error('Track is no longer queued'));
    const existing = this.entries.get(key);
    if (existing) return existing.promise;
    if (track.size && track.size > this.maxBytes - this.bytes) return Promise.reject(Error('Not enough space in the local audio cache'));
    const entry = {id: track.id, bytes: 0, state: 'loading', controller: new AbortController(), url: null};
    this.entries.set(key, entry);
    entry.promise = this.download(track, key, entry);
    this.onChange();
    return entry.promise;
  }
  async download(track, key, entry) {
    let reader;
    try {
      const response = await this.fetcher('/api/audio/' + encodeURIComponent(track.id), {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: entry.controller.signal
      });
      if (!response.ok) {
        let message = 'Audio download failed (' + response.status + ')';
        try { message = (await response.json()).error || message; } catch {}
        throw Error(message);
      }
      if (!response.body) throw Error('Audio response was empty');
      reader = response.body.getReader();
      const total = Number(response.headers.get('content-length'));
      if (total > this.maxBytes - this.bytes) throw Error('Not enough space in the local audio cache');
      const chunks = [];
      while (true) {
        const {value, done} = await reader.read();
        if (entry.controller.signal.aborted || this.entries.get(key) !== entry) throw new DOMException('Download cancelled', 'AbortError');
        if (done) break;
        if (this.bytes + value.byteLength > this.maxBytes) throw Error('Local audio cache is full');
        chunks.push(value);
        entry.bytes += value.byteLength;
      }
      if (!entry.bytes) throw Error('Audio response was empty');
      if (entry.controller.signal.aborted || !this.wanted.has(key)) throw new DOMException('Download cancelled', 'AbortError');
      entry.url = this.createURL(new Blob(chunks, {type: track.mime || 'application/octet-stream'}));
      entry.state = 'ready';
      this.onChange();
      return entry.url;
    } catch (err) {
      this.remove(key, entry);
      throw err;
    } finally {
      if (reader) {
        if (entry.state !== 'ready') void reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    }
  }
  report() {
    return {bytes: this.bytes, maxBytes: this.maxBytes, tracks: [...this.entries.values()].map(e => ({id:e.id, state:e.state, bytes:e.bytes}))};
  }
  clear() { this.retain(); }
}
