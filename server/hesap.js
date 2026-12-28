// Gece Otoyolu 3D - oyuncu hesapları (v29)
// Hesap aç, giriş yap, para ve arabaları hesaba kaydet. Şifreler düz metin saklanmaz:
// her şifre rastgele tuzla scrypt ile özetlenir. Giriş anahtarı (token) da yalnızca sha256 özetiyle saklanır.
// Kayıt yeri: UPSTASH_REDIS_REST_URL ve UPSTASH_REDIS_REST_TOKEN varsa Upstash Redis (kalıcı),
// yoksa sunucudaki bir JSON dosyası (Render ücretsiz planda sunucu yeniden başlayınca SİLİNİR).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const AD_RE = /^[A-Za-z0-9_çğıöşüÇĞİÖŞÜ]{3,16}$/;
const MAX_BODY = 256 * 1024, MAX_DATA = 200 * 1024;
const TOKEN_DAYS = 180;

// ---------- kayıt yeri
function upstash(url, token) {
  const cmd = async (...a) => {
    const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(a) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error('upstash: ' + (j.error || r.status));
    return j.result;
  };
  return {
    kind: 'upstash',
    get: k => cmd('GET', k),
    set: (k, v, o = {}) => cmd('SET', k, v, ...(o.ex ? ['EX', String(o.ex)] : []), ...(o.nx ? ['NX'] : [])).then(r => r === 'OK'),
    del: k => cmd('DEL', k),
    // v30: yönetici sayfası için; ön ekle başlayan bütün anahtarlar ve toplu okuma
    keys: async pre => { const s = new Set(); let c = '0', n = 0; do { const [nx, a] = await cmd('SCAN', c, 'MATCH', pre + '*', 'COUNT', '500'); a.forEach(k => s.add(k)); c = String(nx); } while (c !== '0' && ++n < 1000); return [...s]; },
    mget: async ks => { const o = []; for (let i = 0; i < ks.length; i += 20) o.push(...await cmd('MGET', ...ks.slice(i, i + 20))); return o; },
  };
}
function fileStore(file) {
  let m = {};
  try { m = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  let tm = 0;
  const flush = () => { tm = 0; try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(m)); fs.renameSync(file + '.tmp', file); } catch (e) { console.error('hesap dosyası yazılamadı', e.message); } };
  const later = () => { if (!tm) tm = setTimeout(flush, 500); };
  const live = k => { const e = m[k]; if (!e) return null; if (e.x && e.x < Date.now()) { delete m[k]; later(); return null; } return e; };
  return {
    kind: 'file',
    get: async k => live(k)?.v ?? null,
    set: async (k, v, o = {}) => { if (o.nx && live(k)) return false; m[k] = { v, x: o.ex ? Date.now() + o.ex * 1000 : 0 }; later(); return true; },
    del: async k => { delete m[k]; later(); },
    keys: async pre => Object.keys(m).filter(k => k.startsWith(pre) && live(k)),
    mget: async ks => ks.map(k => live(k)?.v ?? null),
    flush,
  };
}
const U = process.env.UPSTASH_REDIS_REST_URL, T = process.env.UPSTASH_REDIS_REST_TOKEN;
const db = U && T ? upstash(U.replace(/\/+$/, ''), T) : fileStore(process.env.HESAP_DOSYA || path.join(__dirname, 'data', 'hesaplar.json'));
if (db.kind === 'file') console.warn('UYARI: hesaplar geçici dosyada. Kalıcı olması için UPSTASH_REDIS_REST_URL ve UPSTASH_REDIS_REST_TOKEN ayarla.');

// ---------- şifre ve anahtar
const scrypt = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => e ? no(e) : ok(k)));
async function hashPw(pw) { const salt = crypto.randomBytes(16); return { salt: salt.toString('base64'), hash: (await scrypt(pw, salt)).toString('base64') }; }
async function checkPw(pw, u) { const k = await scrypt(pw, Buffer.from(u.salt, 'base64')), h = Buffer.from(u.hash, 'base64'); return h.length === k.length && crypto.timingSafeEqual(h, k); }
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const key = ad => ad.toLocaleLowerCase('tr-TR');
let DUMMY = null; // olmayan hesapta da aynı süre geçsin, hangi adların var olduğu anlaşılmasın
async function newToken(k) { const tk = crypto.randomBytes(32).toString('base64url'); await db.set('tk:' + sha(tk), k, { ex: TOKEN_DAYS * 86400 }); return tk; }
async function whoIs(req) { const m = /^Bearer\s+([\w-]{20,100})$/.exec(req.headers.authorization || ''); if (!m) return null; return db.get('tk:' + sha(m[1])); }

// ---------- sınırlar (bellekte; sunucu yeniden başlayınca sıfırlanır)
const hits = new Map();
function limit(id, n, ms) { const now = Date.now(); let h = hits.get(id); if (!h || h.t < now) { h = { c: 0, t: now + ms }; hits.set(id, h); } return ++h.c > n; }
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (h.t < now) hits.delete(k); }, 60e3).unref();
const ipOf = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

// ---------- http
function out(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
  res.end(code === 204 ? undefined : JSON.stringify(obj));
}
function body(req) {
  return new Promise((ok, no) => {
    let n = 0; const a = [];
    req.on('data', c => { n += c.length; if (n > MAX_BODY) { no(Object.assign(new Error('büyük'), { code: 413 })); req.destroy(); } else a.push(c); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(a).toString('utf8') || '{}')); } catch { no(Object.assign(new Error('json'), { code: 400 })); } });
    req.on('error', no);
  });
}
function checkData(v) {
  if (!v || typeof v.p !== 'string' || typeof v.s !== 'string' || !Number.isFinite(+v.t)) return null;
  if (v.p.length + v.s.length > MAX_DATA) return null;
  try { const p = JSON.parse(v.p); if (!p || !Number.isFinite(p.money) || !Array.isArray(p.cars)) return null; JSON.parse(v.s); } catch { return null; }
  return { p: v.p, s: v.s, t: Math.min(+v.t, Date.now() + 60e3) };
}

const routes = {
  async 'POST /api/kayit'(req, res) {
    if (limit('k:' + ipOf(req), 5, 3600e3)) return out(res, 429, { hata: 'Çok fazla hesap açıldı. Biraz sonra tekrar dene.' });
    const b = await body(req), ad = String(b.ad ?? '').trim(), pw = String(b.sifre ?? '');
    if (!AD_RE.test(ad)) return out(res, 400, { hata: 'Kullanıcı adı 3 ile 16 harf olsun; harf, rakam ve _ kullanabilirsin.' });
    if (pw.length < 6 || pw.length > 72) return out(res, 400, { hata: 'Şifre en az 6, en çok 72 karakter olsun.' });
    const k = key(ad), u = { ad, ...(await hashPw(pw)), t: Date.now() };
    if (!(await db.set('u:' + k, JSON.stringify(u), { nx: true }))) return out(res, 409, { hata: 'Bu kullanıcı adı alınmış. Başka bir ad dene.' });
    out(res, 200, { ad, token: await newToken(k) });
  },
  async 'POST /api/giris'(req, res) {
    const ip = ipOf(req);
    if (limit('g:' + ip, 20, 600e3)) return out(res, 429, { hata: 'Çok fazla deneme. 10 dakika sonra tekrar dene.' });
    const b = await body(req), ad = String(b.ad ?? '').trim(), pw = String(b.sifre ?? '');
    const k = AD_RE.test(ad) ? key(ad) : null;
    if (k && (hits.get('f:' + k)?.c || 0) >= 10 && hits.get('f:' + k).t > Date.now()) return out(res, 429, { hata: 'Bu hesaba çok fazla yanlış şifre girildi. 15 dakika sonra tekrar dene.' });
    const raw = k && await db.get('u:' + k), u = raw ? JSON.parse(raw) : null;
    if (!u) { DUMMY ||= await hashPw('x'); await checkPw(pw || 'x', DUMMY); }
    if (!u || pw.length > 200 || !(await checkPw(pw, u))) { if (k) limit('f:' + k, 10, 900e3); return out(res, 401, { hata: 'Kullanıcı adı ya da şifre yanlış.' }); }
    hits.delete('f:' + k);
    out(res, 200, { ad: u.ad, token: await newToken(k) });
  },
  async 'GET /api/yukle'(req, res) {
    const k = await whoIs(req); if (!k) return out(res, 401, { hata: 'Oturum bitti. Tekrar giriş yap.' });
    const u = JSON.parse(await db.get('u:' + k) || 'null'), v = await db.get('d:' + k);
    out(res, 200, { ad: u?.ad || k, v: v ? JSON.parse(v) : null });
  },
  async 'POST /api/kaydet'(req, res) {
    const k = await whoIs(req); if (!k) return out(res, 401, { hata: 'Oturum bitti. Tekrar giriş yap.' });
    if (limit('s:' + k, 120, 600e3)) return out(res, 429, { hata: 'Çok sık kaydediliyor.' });
    const v = checkData(await body(req)); if (!v) return out(res, 400, { hata: 'Kayıt bozuk.' });
    const old = JSON.parse(await db.get('d:' + k) || 'null');
    if (old && +old.t > v.t) return out(res, 409, { v: old }); // başka cihazda daha yeni kayıt var
    await db.set('d:' + k, JSON.stringify(v));
    out(res, 200, { ok: 1, t: v.t });
  },
  async 'POST /api/cikis'(req, res) {
    const m = /^Bearer\s+([\w-]{20,100})$/.exec(req.headers.authorization || '');
    if (m) await db.del('tk:' + sha(m[1]));
    out(res, 200, { ok: 1 });
  },
};

// index.js'teki http sunucusundan çağrılır; /api/ isteğini üstlenirse true döner
function handle(req, res) {
  const p = (req.url || '').split('?')[0];
  if (!p.startsWith('/api/')) return false;
  if (req.method === 'OPTIONS') { out(res, 204, {}); return true; }
  const f = routes[req.method + ' ' + p];
  if (!f) { out(res, 404, { hata: 'Bulunamadı' }); return true; }
  f(req, res).catch(e => { if (!res.headersSent) out(res, e.code === 413 ? 413 : e.code === 400 ? 400 : 500, { hata: e.code ? 'İstek bozuk.' : 'Sunucuda bir sorun çıktı. Biraz sonra tekrar dene.' }); if (!e.code) console.error(e); });
  return true;
}
module.exports = { handle, db, body, limit, hits, ipOf };
