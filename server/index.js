// Gece Otoyolu 3D - çevrimiçi oda sunucusu ve oyuncu hesapları
// Oyuncular 4 harfli oda koduyla aynı odaya girer, konumlarını ve sohbet mesajlarını paylaşır.
const http = require('http');
const { WebSocketServer } = require('ws');
const hesap = require('./hesap'); // v29: oyuncu hesapları (/api/...)
const yonetici = require('./yonetici'); // v30: yönetici sayfası (/yonetici)

const PORT = process.env.PORT || 8080;
const MAX_IN_ROOM = 8;
const KEEP_EMPTY = 15 * 60e3; // boşalan oda bu süre boyunca silinmez: telefon arka plana geçince kod kaybolmasın
const MAX_ROOMS = 500;
const rooms = new Map(); // code -> Map(id -> client)
let nextId = 1;

const server = http.createServer((req, res) => {
  if (yonetici.handle(req, res) || hesap.handle(req, res)) return;
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
  let n = 0; for (const r of rooms.values()) n += r.size;
  res.end(`Gece Otoyolu sunucusu çalışıyor. Oda: ${rooms.size}, oyuncu: ${n}`);
});
const wss = new WebSocketServer({ server, maxPayload: 4096 });

const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
const newCode = () => { const A = 'ABCDEFGHJKLMNPRSTUVYZ'; let c; do { c = Array.from({ length: 4 }, () => A[Math.floor(Math.random() * A.length)]).join(''); } while (rooms.has(c)); return c; };
const send = (ws, m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
const toRoom = (code, m, except) => { const r = rooms.get(code); if (!r) return; const s = JSON.stringify(m); for (const c of r.values()) if (c !== except && c.ws.readyState === 1) c.ws.send(s); };
const info = c => ({ id: c.id, nick: c.nick, car: c.car, color: c.color, map: c.map });

function leave(c) {
  if (!c.room) return; const r = rooms.get(c.room); if (!r) return;
  r.delete(c.id); toRoom(c.room, { t: 'left', id: c.id, nick: c.nick });
  if (!r.size) r.emptyAt = Date.now(); else if (c.host) { const h = r.values().next().value; h.host = true; toRoom(c.room, { t: 'host', id: h.id }); }
  c.room = null; c.host = false;
}

wss.on('connection', ws => {
  const c = { ws, id: nextId++, nick: 'Oyuncu', car: 'kartal', color: '#ff7a1a', map: 'highway', room: null, host: false, last: 0, chatT: 0 };
  ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; });
  send(ws, { t: 'hello', id: c.id });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'join') {
      leave(c);
      c.nick = clean(m.nick, 16) || 'Oyuncu'; c.car = clean(m.car, 20) || 'kartal'; c.color = /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : '#ff7a1a'; c.map = clean(m.map, 12) || 'highway';
      const key = clean(m.key, 32);
      let code = clean(m.room, 4).toUpperCase();
      // m.re: yeniden bağlanma ya da davet linki; sunucu yeniden başladıysa aynı kodla oda açılır
      if (code && !rooms.has(code) && !(m.re && /^[A-Z]{4}$/.test(code))) return send(ws, { t: 'err', msg: 'Bu kodla bir oda yok.' });
      if (!code) code = newCode();
      let r = rooms.get(code);
      if (!r) { if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'err', msg: 'Sunucu dolu, biraz sonra dene.' }); r = new Map(); r.owner = key; rooms.set(code, r); }
      if (key) for (const o of [...r.values()]) if (o.key === key) { leave(o); o.ws.terminate(); } // aynı oyuncunun kopmuş eski bağlantısı
      if (r.size >= MAX_IN_ROOM) return send(ws, { t: 'err', msg: 'Oda dolu (en çok ' + MAX_IN_ROOM + ' kişi).' });
      c.key = key; c.host = !r.size || (!!key && key === r.owner);
      if (c.host) for (const o of r.values()) o.host = false;
      r.set(c.id, c); c.room = code;
      const host = [...r.values()].find(x => x.host);
      send(ws, { t: 'joined', room: code, id: c.id, host: host && host.id, players: [...r.values()].filter(x => x !== c).map(info), map: host ? host.map : c.map });
      toRoom(code, { t: 'joinP', p: info(c) }, c);
      if (c.host) toRoom(code, { t: 'host', id: c.id }, c);
    } else if (m.t === 'leave') leave(c);
    else if (m.t === 's' && c.room) {
      const now = Date.now(); if (now - c.last < 40) return; c.last = now;
      const n = v => (typeof v === 'number' && isFinite(v) ? Math.round(v * 100) / 100 : 0);
      toRoom(c.room, { t: 's', id: c.id, x: n(m.x), z: n(m.z), v: n(m.v), y: n(m.y), s: n(m.s) }, c);
    } else if (m.t === 'chat' && c.room) {
      const now = Date.now(); if (now - c.chatT < 800) return; c.chatT = now;
      const text = clean(m.text, 120); if (text) toRoom(c.room, { t: 'chat', id: c.id, nick: c.nick, text });
    } else if (m.t === 'go' && c.room && c.host) toRoom(c.room, { t: 'go', map: clean(m.map, 12), mode: clean(m.mode, 10), dir: clean(m.dir, 4), seed: Math.floor(Math.random() * 1e9) });
  });
  ws.on('close', () => leave(c));
  ws.on('error', () => {});
});

setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); }
  for (const [code, r] of rooms) if (!r.size && Date.now() - r.emptyAt > KEEP_EMPTY) rooms.delete(code); }, 30000);
server.listen(PORT, () => console.log('Sunucu hazır, port ' + PORT));
