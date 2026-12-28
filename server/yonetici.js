// Gece Otoyolu 3D - yönetici sayfası (v30)
// /yonetici adresinde oyuncuları, paralarını ve arabalarını gösterir. Yalnızca gösterir, hiçbir şeyi değiştirmez.
// Şifre koda yazılmaz: sunucudaki YONETICI_SIFRE ortam değişkeninden okunur. Yoksa ya da 12 karakterden kısaysa giriş kapalıdır.
// Şifre özetleri, tuzlar, oturum anahtarları ve oyun ayarları sayfaya hiç gönderilmez.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { db, body, limit, hits, ipOf } = require('./hesap');

const SIFRE = String(process.env.YONETICI_SIFRE || '').trim();
const ACIK = SIFRE.length >= 12;
if (!ACIK) console.warn('Yönetici girişi kapalı: YONETICI_SIFRE ayarlı değil ya da 12 karakterden kısa.');
const HTML = fs.readFileSync(path.join(__dirname, 'yonetici.html'), 'utf8');
const SURE = 12 * 3600e3;            // giriş 12 saat geçerli (sunucu yeniden başlarsa tekrar girilir)
const oturum = new Map();            // anahtar -> bitiş zamanı, yalnızca bellekte
const PENCERE = 15 * 60e3, IP_SINIR = 6, TOPLAM_SINIR = 30; // 15 dakikadaki yanlış deneme sınırı

const sha = s => crypto.createHash('sha256').update(s).digest();
const OZET = sha(SIFRE);
const dolu = (id, n) => { const h = hits.get(id); return !!h && h.t > Date.now() && h.c >= n; };

function out(res, code, obj, head) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...head });
  res.end(JSON.stringify(obj));
}
const cerez = (v, sn) => ({ 'Set-Cookie': `yt=${v}; Path=/api/yonetici; HttpOnly; Secure; SameSite=Strict; Max-Age=${sn}` });
const anahtar = req => /(?:^|;\s*)yt=([\w-]{43})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
function girisli(req) {
  const now = Date.now();
  for (const [k, t] of oturum) if (t < now) oturum.delete(k);
  const k = anahtar(req);
  return !!k && oturum.has(k);
}

const oku = s => { try { return JSON.parse(s); } catch { return null; } };
const sayi = v => (Number.isFinite(v) ? v : null);
async function oyuncular() {
  const ks = await db.keys('u:'), us = await db.mget(ks), ds = await db.mget(ks.map(k => 'd:' + k.slice(2)));
  return ks.map((k, i) => {
    const u = oku(us[i]) || {}, d = oku(ds[i]), p = d && oku(d.p);
    const cars = Array.isArray(p?.cars) ? [...new Set(p.cars.filter(c => typeof c === 'string').map(c => c.slice(0, 24)))].slice(0, 500) : [];
    return { ad: typeof u.ad === 'string' ? u.ad : k.slice(2), acilis: sayi(u.t), kayit: p ? sayi(d.t) : null, para: sayi(p?.money), arabalar: cars };
  });
}
let son = null, sonT = 0; // aynı anda gelen istekler ve art arda yenilemeler veritabanını yormasın
function liste() {
  if (!son || Date.now() - sonT > 10e3) { sonT = Date.now(); const s = oyuncular().then(o => ({ oyuncular: o, zaman: Date.now() })); son = s; s.catch(() => { if (son === s) son = null; }); }
  return son;
}

const routes = {
  async 'POST /api/yonetici/giris'(req, res) {
    const b = await body(req), ip = 'yi:' + ipOf(req);
    if (dolu(ip, IP_SINIR) || dolu('yt', TOPLAM_SINIR)) return out(res, 429, { hata: 'Çok fazla yanlış deneme. 15 dakika sonra tekrar dene.' });
    if (!crypto.timingSafeEqual(sha(String(b?.sifre ?? '').trim()), OZET)) { limit(ip, IP_SINIR, PENCERE); limit('yt', TOPLAM_SINIR, PENCERE); return out(res, 401, { hata: 'Yönetici şifresi yanlış.' }); }
    const k = crypto.randomBytes(32).toString('base64url');
    oturum.set(k, Date.now() + SURE);
    out(res, 200, { ok: 1 }, cerez(k, SURE / 1000));
  },
  async 'GET /api/yonetici/oyuncular'(req, res) {
    if (!girisli(req)) return out(res, 401, { hata: 'Önce giriş yap.' });
    out(res, 200, await liste());
  },
  async 'POST /api/yonetici/cikis'(req, res) {
    oturum.delete(anahtar(req));
    out(res, 200, { ok: 1 }, cerez('', 0));
  },
};

// index.js'teki http sunucusundan çağrılır; isteği üstlenirse true döner
function handle(req, res) {
  const p = (req.url || '').split('?')[0];
  if (p === '/yonetici' || p === '/yonetici/') {
    const n = crypto.randomBytes(16).toString('base64');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${n}'; style-src 'nonce-${n}'; connect-src 'self' https://yigido060411.github.io; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    });
    res.end(HTML.replaceAll('__NONCE__', n));
    return true;
  }
  if (p !== '/api/yonetici' && !p.startsWith('/api/yonetici/')) return false;
  const f = Object.hasOwn(routes, req.method + ' ' + p) && routes[req.method + ' ' + p];
  if (!f) { out(res, 404, { hata: 'Bulunamadı' }); return true; }
  if (!ACIK) { out(res, 503, { hata: 'Yönetici girişi kapalı. Sunucuda YONETICI_SIFRE ayarlı değil ya da 12 karakterden kısa.' }); return true; }
  f(req, res).catch(e => { if (!res.headersSent) out(res, e.code === 413 || e.code === 400 ? e.code : 500, { hata: e.code ? 'İstek bozuk.' : 'Oyuncular okunamadı. Biraz sonra tekrar dene.' }); if (!e.code) console.error(e); });
  return true;
}
module.exports = { handle };
