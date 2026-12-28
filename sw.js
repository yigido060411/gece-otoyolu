// Oyun dosyası: önce internet (her zaman en yeni sürüm), internet yoksa son indirilen. Kütüphane ve yazı tipleri: bir kez indirilir.
const C='gece-otoyolu-1',LIB=['cdn.jsdelivr.net','fonts.googleapis.com','fonts.gstatic.com'];
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
const put=async(q,r)=>{if(r.ok){const c=await caches.open(C);await c.put(q,r.clone())}return r};
self.addEventListener('fetch',e=>{const q=e.request;if(q.method!=='GET')return;const u=new URL(q.url);
  if(u.origin===location.origin){const k=q.mode==='navigate'?new Request('./'):q;e.respondWith(fetch(q).then(r=>put(k,r)).catch(async()=>await caches.match(k)||Response.error()))}
  else if(LIB.includes(u.hostname))e.respondWith(caches.match(q).then(m=>m||fetch(q).then(r=>put(q,r))))});
