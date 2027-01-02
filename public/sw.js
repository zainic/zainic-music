// Zainic-Music v2.4.0. Authenticated, network-first navigation only.
// No CacheStorage: private API responses, audio, lyrics and authenticated HTML
// never become persistent PWA cache entries. Non-navigation requests go straight
// to the network/browser, preserving auth, streaming and upload behavior.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || request.mode !== 'navigate' ||
      url.origin !== self.location.origin || url.pathname !== '/') return;
  event.respondWith(fetch(request).catch(() => new Response(
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#080a12"><title>Zainic-Music · Offline</title><style>html{color-scheme:dark;background:#080a12;color:#eef4ff;font:16px system-ui}body{margin:0;display:grid;place-items:center;min-height:100dvh}main{box-sizing:border-box;width:min(100% - 32px,420px);padding:28px;background:#121b29;border:1px solid #324b5d;border-radius:16px}h1{color:#5cf5f5;font-size:25px;margin:0 0 14px}p{line-height:1.6;color:#acbbd0}a{display:inline-block;padding:12px 18px;background:#5cf5f5;color:#080a12;border-radius:8px;text-decoration:none;font-weight:700}</style></head><body><main><h1>Zainic-Music is offline</h1><p>Reconnect to the internet to open your library. Music and lyrics are not stored by the app service worker.</p><p><a href="/">Try again</a></p></main></body></html>',
    {status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"}}
  )));
});
