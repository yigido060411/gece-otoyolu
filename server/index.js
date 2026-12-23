// Gece Otoyolu 3D - çevrimiçi oda sunucusu
// Oyuncular 4 harfli oda koduyla aynı odaya girer, konumlarını ve sohbet mesajlarını paylaşır.
const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const MAX_IN_ROOM = 8;
const rooms = new Map(); // code -> Map(id -> client)
let nextId = 1;

const server = http.createServer((req, res) => {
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
  if (!r.size) rooms.delete(c.room); else if (c.host) { const h = r.values().next().value; h.host = true; toRoom(c.room, { t: 'host', id: h.id }); }
  c.room = null;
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
      let code = clean(m.room, 4).toUpperCase();
      if (!code) code = newCode();
      else if (!rooms.has(code)) return send(ws, { t: 'err', msg: 'Bu kodla bir oda yok.' });
      let r = rooms.get(code); if (!r) { r = new Map(); rooms.set(code, r); c.host = true; } else c.host = false;
      if (r.size >= MAX_IN_ROOM) return send(ws, { t: 'err', msg: 'Oda dolu (en çok ' + MAX_IN_ROOM + ' kişi).' });
      r.set(c.id, c); c.room = code;
      const host = [...r.values()].find(x => x.host);
      send(ws, { t: 'joined', room: code, id: c.id, host: host && host.id, players: [...r.values()].filter(x => x !== c).map(info), map: host ? host.map : c.map });
      toRoom(code, { t: 'joinP', p: info(c) }, c);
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

setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); } }, 30000);
server.listen(PORT, () => console.log('Sunucu hazır, port ' + PORT));
