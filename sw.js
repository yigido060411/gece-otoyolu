// Oyun dosyası: önce internet (her zaman en yeni sürüm), internet yoksa son indirilen. lib/ klasörü (3D kütüphanesi, yazı tipleri): adında sürüm yazar, bir kez indirilir.
// Saklama başarısız olsa da (yer yok, gizli sekme) inen dosya her durumda oyuna verilir.
const C='gece-otoyolu-2';
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).catch(()=>{}).then(()=>self.clients.claim())));
const keep=(e,q,r)=>{if(r.ok&&r.status===200){const k=r.clone();const w=caches.open(C).then(c=>c.put(q,k)).catch(()=>{});try{e.waitUntil(w)}catch(_){}}return r};
const old=q=>caches.match(q).catch(()=>undefined);
self.addEventListener('fetch',e=>{const q=e.request;if(q.method!=='GET')return;const u=new URL(q.url);if(u.origin!==location.origin)return;
  if(u.pathname.includes('/lib/')){e.respondWith(old(q).then(m=>m||fetch(q).then(r=>keep(e,q,r))));return}
  const k=q.mode==='navigate'?new Request('./'):q;e.respondWith(fetch(q).then(r=>keep(e,k,r)).catch(async()=>await old(k)||Response.error()))});
