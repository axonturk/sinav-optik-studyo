/* Çalıştırma: node --no-warnings yuk-dayaniklilik-test.mjs
   40 öğrenci AYNI ANDA, 3 ayrı sunucu kopyasında (isolate) sınava girer.
   Sahte D1 (node:sqlite) her okumada kaç bayt döndüğünü sayar ve istenince "D1 aşırı yüklendi" hatası üretir.
   Sınanan (01.01.2027 canlı 30 öğrenci testinde bulunan hatalar):
   - Öğrenci istekleri bütün tabloyu okumaz (istek başına okunan veri küçük kalır, öğrenci sayısıyla büyümez)
   - Veritabanı hata verirse öğrenci ham "D1_ERROR" görmez; anlaşılır 503 alır ve tekrar denediğinde işi tamamlanır
   - Sunucuya yazılamayan teslim için ASLA fiş verilmez; verilen her fiş öğretmenin listesindeki fişle aynıdır
   - Farklı kopyalardan gelen delil kayıtları birbirini ezmez (hiçbiri kaybolmaz) */
process.env.TZ = 'UTC';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const REPO = process.argv[2] || path.dirname(fileURLToPath(import.meta.url));
const OGRENCI = 40;
const db = new DatabaseSync(':memory:');
db.exec(fs.readFileSync(path.join(REPO, 'd1-sema.sql'), 'utf8'));

const sayac = { bayt: 0, sorgu: 0 };
const ariza = { oran: 0, yazmaOrani: 0 };
const D1_HATA = 'D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window.';
const belkiAriza = (yazmaMi) => {
  const oran = Math.max(ariza.oran, yazmaMi ? ariza.yazmaOrani : 0);
  if (oran > 0 && Math.random() < oran) throw new Error(D1_HATA);
};
const D1 = {
  prepare(sql) {
    const yazmaMi = /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE)/i.test(sql);
    const yap = (args) => ({
      bind: (...a) => yap(a),
      run: async () => { sayac.sorgu++; belkiAriza(yazmaMi); const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
      first: async () => { sayac.sorgu++; belkiAriza(false); const r = db.prepare(sql).get(...args) || null; sayac.bayt += r ? JSON.stringify(r).length : 0; return r; },
      all: async () => { sayac.sorgu++; belkiAriza(false); const r = db.prepare(sql).all(...args); sayac.bayt += JSON.stringify(r).length; return { results: r }; }
    });
    return yap([]);
  },
  async batch(komutlar) {
    belkiAriza(true);
    db.exec('BEGIN');
    try { const sonuc = []; for (const k of komutlar) sonuc.push(await k.run()); db.exec('COMMIT'); return sonuc; } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
};
const env = { SINAV_DB: D1, OGRENCI_HESAP_ZORUNLU: '1' };
const url = pathToFileURL(path.join(REPO, 'worker.js')).href;
const KOPYALAR = [(await import(url + '?kopya=Y1')).default, (await import(url + '?kopya=Y2')).default, (await import(url + '?kopya=Y3')).default];
let sira = 0;
const kopya = () => KOPYALAR[(sira++) % KOPYALAR.length];
const yanitlar = [];
const istek = async (yol, govde, baslik = {}, w = kopya()) => {
  const r = await w.fetch(new Request('https://sinav.test' + yol, {
    method: govde === undefined ? 'GET' : 'POST',
    headers: Object.assign({ 'content-type': 'application/json', 'cf-connecting-ip': '10.9.' + (sira % 200) + '.1' }, baslik),
    body: govde === undefined ? undefined : JSON.stringify(govde)
  }), env);
  let v = {};
  try { v = await r.json(); } catch (_) {}
  yanitlar.push({ yol, kod: r.status, hata: v && v.hata });
  return { kod: r.status, v };
};
// Öğrenci ekranı gibi: 503'te kısa bekleyip tekrar dener
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
const israrla = async (yol, govde, baslik, deneme = 40) => {
  let r;
  for (let i = 0; i < deneme; i++) {
    r = await istek(yol, govde, baslik);
    if (r.kod !== 503) return r;
    await bekle(5 + Math.random() * 15);
  }
  return r;
};
let hata = 0;
let gecen = 0;
const kontrol = (ad, k, d = '') => { if (k) gecen++; else hata++; console.log(`  ${k ? '✓' : '✗ HATA'} ${ad}${(!k || process.env.AYRINTI) && d ? ' — ' + d : ''}`); };

console.log(`=== YÜK DAYANIKLILIĞI: ${OGRENCI} öğrenci, 3 sunucu kopyası ===`);
const hoca = await istek('/api/hoca-giris', { kullaniciAdi: 'hoca', sifre: 'Demo!Hoca2026' });
const HB = { authorization: `Bearer ${hoca.v.token}` };
const numaralar = Array.from({ length: OGRENCI }, (_, i) => String(9980001 + i));
await istek('/api/ogrenci-qr-senkron', { oturumKodu: 'GENEL', ogrenciler: numaralar.map((n) => ({ ogrNo: n, adSoyad: `Yük Öğrenci ${n.slice(-2)}`, bolum: 'Yük' })) }, HB);

// 1) Kayıt + doğrulama (hepsi aynı anda)
const sifreOf = (n) => `Yuk.Test${n.slice(-3)}`;
await Promise.all(numaralar.map((n) => istek('/api/ogrenci-hesap/kayit-baslat', { ogrNo: n, eposta: `y${n}@deneme.edu.tr`, telefon: '0555 000 00 00', sifre: sifreOf(n), sifreTekrar: sifreOf(n) })));
const kl = await istek('/api/ogrenci-hesap/hoca-liste', undefined, HB);
const kodlar = Object.fromEntries((kl.v.bekleyenKodlar || []).map((k) => [k.ogrNo, k.kod]));
const onay = await Promise.all(numaralar.map((n) => istek('/api/ogrenci-hesap/kayit-onayla', { ogrNo: n, kod: kodlar[n] })));
const girisToken = Object.fromEntries(numaralar.map((n, i) => [n, onay[i].v.girisToken]));
kontrol(`${OGRENCI} hesap aynı anda açıldı`, onay.every((o) => o.kod === 200 && o.v.girisToken), JSON.stringify(onay.filter((o) => o.kod !== 200).slice(0, 2)));

// 2) Sınav: hepsi aynı anda başlar, cevaplar, nabız ve delil gönderir, teslim eder
const ogrenciSinavi = async (n) => {
  const bas = await israrla('/api/ogrenci-oturum-baslat', { ogrNo: n, adSoyad: `Yük Öğrenci ${n.slice(-2)}`, girisToken: girisToken[n] });
  if (bas.kod !== 200) return { n, hata: 'baslat ' + bas.kod + ' ' + (bas.v.hata || '') };
  const tok = bas.v.token;
  const TB = { authorization: `Bearer ${tok}` };
  let kaydedilen = 0;
  for (const [i, s] of (bas.v.sorular || []).entries()) {
    const secim = s.tur === 'dy' ? (i % 2 ? 'D' : 'Y') : 'ABCDE'[i % 5];
    const c = await israrla('/api/ogrenci-cevap', { token: tok, soruId: s.id, secim }, TB);
    if (c.kod === 200 || c.kod === 409) kaydedilen++; // 409: önceki deneme zaten yazdı
    else return { n, tok, hata: 'cevap ' + c.kod + ' ' + (c.v.hata || '') };
    if (i % 4 === 0) await israrla('/api/ogrenci-nabiz', { token: tok }, TB);
    // Aynı öğrenciden aynı anda 4 delil kaydı (farklı kopyalara düşer): zincir dallanmamalı
    if (i === 3) await Promise.all(['a', 'b', 'c', 'd'].map((e) => israrla('/api/kiosk-log-kaydet', { token: tok, olayTuru: 'BILGI_TEST', aciklama: `delil ${n} ${e}` }, TB)));
  }
  const bit = await israrla('/api/ogrenci-sinav-bitir', { token: tok, ogrNo: n, bitisDurumu: 'Tamamlandı', ihlalSayisi: 0 }, TB);
  return { n, tok, kaydedilen, soru: (bas.v.sorular || []).length, bitKod: bit.kod, fis: bit.v.teslimKodu || '', hataMetni: bit.v.hata || '' };
};

const sinavTuru = async (baslik, arizaOrani) => {
  console.log(`\n— ${baslik}`);
  const bayt0 = sayac.bayt;
  const istek0 = yanitlar.length;
  ariza.oran = arizaOrani;
  const sonuc = await Promise.all(numaralar.map(ogrenciSinavi));
  ariza.oran = 0;
  const istekSayisi = yanitlar.length - istek0;
  const ortBayt = Math.round((sayac.bayt - bayt0) / Math.max(1, istekSayisi));
  return { sonuc, istekSayisi, ortBayt, yeniYanitlar: yanitlar.slice(istek0) };
};

const sunucuDurumSinavId = (await istek('/api/online-sinav-durum')).v.sinavId;
// 2a) Arızasız: verimlilik ölçümü
const t1 = await sinavTuru('Arızasız sınav (verimlilik)', 0);
const basarili1 = t1.sonuc.filter((s) => s.bitKod === 200 && s.fis);
kontrol(`${OGRENCI} öğrencinin hepsi teslim etti ve fiş aldı`, basarili1.length === OGRENCI, JSON.stringify(t1.sonuc.filter((s) => !(s.bitKod === 200 && s.fis)).slice(0, 3)));
kontrol(`Öğrenci isteği başına okunan veri küçük (ort. ${t1.ortBayt} bayt, sınır 25.000)`, t1.ortBayt < 25000, `${t1.istekSayisi} istek`);

// Öğretmen listesi: fişler ve cevap sayıları birebir
const liste1 = await istek('/api/online-sonuclar', undefined, HB);
const sunucuFis = new Map((liste1.v.oturumlar || []).map((o) => [o.ogrNo, o]));
const fisUyumsuz = basarili1.filter((s) => !sunucuFis.get(s.n) || sunucuFis.get(s.n).teslimKodu !== s.fis || sunucuFis.get(s.n).durum !== 'teslim');
kontrol('Öğrenciye verilen her fiş öğretmen listesindeki fişle aynı', fisUyumsuz.length === 0, JSON.stringify(fisUyumsuz.slice(0, 3).map((s) => [s.n, s.fis, sunucuFis.get(s.n) && sunucuFis.get(s.n).teslimKodu])));
const cevapEksik = t1.sonuc.filter((s) => !sunucuFis.get(s.n) || sunucuFis.get(s.n).cevaplanan !== s.soru);
kontrol('Her öğrencinin tüm cevapları sunucuda', cevapEksik.length === 0, JSON.stringify(cevapEksik.slice(0, 3).map((s) => [s.n, sunucuFis.get(s.n) && sunucuFis.get(s.n).cevaplanan])));
const loglar1 = await istek('/api/kiosk-log-indir?sinavId=TUMU', undefined, HB);
const delilAdet = (loglar1.v.loglar || []).filter((l) => /^delil \d+ [a-d]$/.test(String(l.aciklama || ''))).length;
kontrol(`Farklı kopyalardan aynı anda gelen ${OGRENCI * 4} delil kaydının hiçbiri kaybolmadı`, delilAdet === OGRENCI * 4, `${delilAdet}/${OGRENCI * 4}`);
// Her öğrencinin zinciri tek çizgi: ilk halka GENESIS, her kayıt bir öncekine bağlı, aynı halkaya iki kayıt yok
const zincirBozuklari = (loglar, sinavId) => {
  const gruplar = new Map();
  for (const l of loglar) if (l.sinavId === sinavId) { if (!gruplar.has(l.ogrNo)) gruplar.set(l.ogrNo, []); gruplar.get(l.ogrNo).push(l); }
  const bozuk = [];
  gruplar.forEach((liste, no) => {
    if (liste[0].oncekiHash !== 'GENESIS-00000000') bozuk.push(`${no}: ilk halka GENESIS değil`);
    for (let i = 1; i < liste.length; i++) if (liste[i].oncekiHash !== liste[i - 1].olayHash) { bozuk.push(`${no}: ${i}. halka kopuk`); break; }
  });
  return { ogrenci: gruplar.size, bozuk };
};
const z1 = zincirBozuklari(loglar1.v.loglar || [], sunucuDurumSinavId);
kontrol(`Her öğrencinin delil zinciri dallanmadan tek çizgi (${z1.ogrenci} öğrenci)`, z1.ogrenci === OGRENCI && z1.bozuk.length === 0, z1.bozuk.slice(0, 3).join(' | '));
kontrol('Normal teslimin sebebi "ogrenci"', (liste1.v.oturumlar || []).every((o) => o.teslimSebebi === 'ogrenci'), JSON.stringify((liste1.v.oturumlar || []).map((o) => o.teslimSebebi).slice(0, 3)));

// 2b) Veritabanı ara ara hata verir (%25): yeni sınav sürümü açılır ki herkes yeniden girebilsin
const yeni = await istek('/api/online-sinav-tanimla', { sinavId: 'YUK-ARIZA', baslik: 'Yük Arıza', sureDk: 30, aktif: true, maksIhlal: 0 }, HB);
kontrol('İkinci tur için yeni sınav tanımlandı', yeni.kod === 200, JSON.stringify(yeni.v).slice(0, 200));
const t2 = await sinavTuru('Veritabanı %25 hata verirken sınav', 0.25);
const hamHata = t2.yeniYanitlar.filter((y) => /D1_ERROR|overloaded/i.test(String(y.hata || '')));
kontrol('Öğrenci ham veritabanı hatası (D1_ERROR) görmez', hamHata.length === 0, `${hamHata.length} yanıt: ${JSON.stringify(hamHata.slice(0, 2))}`);
const yanlisKod = t2.yeniYanitlar.filter((y) => y.kod === 400 || y.kod === 500);
kontrol('Veritabanı hatası 400/500 değil 503 (tekrar dene) olarak döner', yanlisKod.length === 0, JSON.stringify(yanlisKod.slice(0, 3)));
const liste2 = await istek('/api/online-sonuclar', undefined, HB);
const sunucu2 = new Map((liste2.v.oturumlar || []).map((o) => [o.ogrNo, o]));
const sahteFis = t2.sonuc.filter((s) => s.bitKod === 200 && s.fis && (!sunucu2.get(s.n) || sunucu2.get(s.n).durum !== 'teslim' || sunucu2.get(s.n).teslimKodu !== s.fis));
kontrol('Sunucuya yazılamayan teslim için fiş verilmez (verilen her fiş kayıtlı)', sahteFis.length === 0, JSON.stringify(sahteFis.slice(0, 3).map((s) => [s.n, s.fis, sunucu2.get(s.n) && [sunucu2.get(s.n).durum, sunucu2.get(s.n).teslimKodu]])));
const bitiremeyen = t2.sonuc.filter((s) => !(s.bitKod === 200 && s.fis));
kontrol('Hatalara rağmen tekrar deneyen her öğrenci sonunda teslim eder', bitiremeyen.length === 0, JSON.stringify(bitiremeyen.slice(0, 3)));
const cevapEksik2 = t2.sonuc.filter((s) => s.kaydedilen && (!sunucu2.get(s.n) || sunucu2.get(s.n).cevaplanan !== s.kaydedilen));
kontrol('Kaydedildi denen her cevap sunucuda', cevapEksik2.length === 0, JSON.stringify(cevapEksik2.slice(0, 3).map((s) => [s.n, s.kaydedilen, sunucu2.get(s.n) && sunucu2.get(s.n).cevaplanan])));

const loglar2 = await istek('/api/kiosk-log-indir?sinavId=YUK-ARIZA', undefined, HB);
const z2 = zincirBozuklari(loglar2.v.loglar || [], 'YUK-ARIZA');
kontrol(`Veritabanı hata verirken de delil zincirleri tek çizgi (${z2.ogrenci} öğrenci)`, z2.ogrenci > 0 && z2.bozuk.length === 0, z2.bozuk.slice(0, 3).join(' | '));

// 3) v55'te açılmış eski delil tablosu (zincir sütunları yok): ilk kayıtta sütunlar eklenir, eski kayıtlar okunmaya devam eder
console.log('\n— v55 delil tablosundan geçiş');
const dbEski = new DatabaseSync(':memory:');
dbEski.exec(fs.readFileSync(path.join(REPO, 'd1-sema.sql'), 'utf8').replace(/CREATE TABLE IF NOT EXISTS kiosk_delil_loglari[\s\S]*?ON kiosk_delil_loglari \(zincir, id\);/, ''));
dbEski.exec("CREATE TABLE kiosk_delil_loglari (id INTEGER PRIMARY KEY AUTOINCREMENT, sinav_id TEXT, zaman_ms INTEGER NOT NULL, kayit_json TEXT NOT NULL)");
dbEski.prepare('INSERT INTO kiosk_delil_loglari (sinav_id, zaman_ms, kayit_json) VALUES (?1, ?2, ?3)').run('ESKI-SINAV', 1, JSON.stringify({ sinavId: 'ESKI-SINAV', ogrNo: '1', aciklama: 'v55 kaydı', oncekiHash: 'GENESIS-00000000', olayHash: 'ESKI1' }));
const D1eski = { prepare(sql) { const yap = (args) => ({ bind: (...a) => yap(a), run: async () => { const r = dbEski.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; }, first: async () => dbEski.prepare(sql).get(...args) || null, all: async () => ({ results: dbEski.prepare(sql).all(...args) }) }); return yap([]); }, async batch(k) { const s2 = []; for (const x of k) s2.push(await x.run()); return s2; } };
const envEski = { SINAV_DB: D1eski };
const wEski = (await import(url + '?kopya=ESKI')).default;
const istekEski = async (yol, govde, baslik = {}) => { const r = await wEski.fetch(new Request('https://sinav.test' + yol, { method: govde === undefined ? 'GET' : 'POST', headers: Object.assign({ 'content-type': 'application/json' }, baslik), body: govde === undefined ? undefined : JSON.stringify(govde) }), envEski); let v = {}; try { v = await r.json(); } catch (_) {} return { kod: r.status, v }; };
const hocaEski = await istekEski('/api/hoca-giris', { kullaniciAdi: 'hoca', sifre: 'Demo!Hoca2026' });
const HE = { authorization: `Bearer ${hocaEski.v.token}` };
const eskiYaz = await Promise.all([1, 2, 3].map((i) => istekEski('/api/kiosk-log-kaydet', { sinavId: 'ESKI-SINAV', ogrNo: '1', olayTuru: 'BILGI_TEST', aciklama: `yeni ${i}` }, HE)));
const eskiOku = await istekEski('/api/kiosk-log-indir?sinavId=ESKI-SINAV', undefined, HE);
const eskiSutunlar = dbEski.prepare('PRAGMA table_info(kiosk_delil_loglari)').all().map((x) => x.name);
kontrol('Eski tabloya zincir sütunları eklendi, yeni kayıtlar yazıldı', eskiYaz.every((x) => x.kod === 201) && eskiSutunlar.includes('zincir') && eskiSutunlar.includes('onceki_hash'), JSON.stringify([eskiYaz.map((x) => x.kod), eskiSutunlar]));
const eskiLoglar = eskiOku.v.loglar || [];
const yeniler = eskiLoglar.filter((l) => /^yeni /.test(l.aciklama || ''));
kontrol('v55 kaydı kaybolmadı, yeni kayıtlar kendi zincirinde tek çizgi', eskiLoglar.some((l) => l.aciklama === 'v55 kaydı') && yeniler.length === 3 && yeniler[0].oncekiHash === 'GENESIS-00000000' && yeniler[1].oncekiHash === yeniler[0].olayHash && yeniler[2].oncekiHash === yeniler[1].olayHash, JSON.stringify(eskiLoglar.map((l) => [l.aciklama, String(l.oncekiHash).slice(0, 6), String(l.olayHash).slice(0, 6)])));

console.log(`\nSONUÇ: ${gecen} geçti, ${hata} hata`);
process.exit(hata ? 1 : 0);
