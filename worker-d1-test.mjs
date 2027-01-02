/* Çalıştırma: node worker-d1-test.mjs  (Node 22.5+ yerleşik node:sqlite ile sahte D1) */
// Worker'ı sahte D1 (node:sqlite) ile İKİ ayrı kopya (isolate) olarak çalıştırır:
// eşzamanlı öğrenci kayıtlarının birbirini ezmediğini ve giriş anahtarının kopyalar arası geçerli olduğunu sınar.
process.env.TZ = 'UTC'; // Cloudflare sunucusu gibi UTC saatinde çalış (Türkiye saati hatalarını yakalar)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const REPO = process.argv[2] || path.dirname(fileURLToPath(import.meta.url));
const db = new DatabaseSync(':memory:');
db.exec(fs.readFileSync(path.join(REPO, 'd1-sema.sql'), 'utf8'));
const D1 = {
  prepare(sql) {
    const yap = (args) => ({
      bind: (...a) => yap(a),
      run: async () => { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
      first: async () => db.prepare(sql).get(...args) || null,
      all: async () => ({ results: db.prepare(sql).all(...args) })
    });
    return yap([]);
  },
  // Gerçek D1 gibi: komutlar sırayla, biri hata verirse hepsi geri alınır
  async batch(komutlar) {
    db.exec('BEGIN');
    try { const sonuc = []; for (const k of komutlar) sonuc.push(await k.run()); db.exec('COMMIT'); return sonuc; } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
};
const env = { SINAV_DB: D1, OGRENCI_HESAP_ZORUNLU: '1' };
const url = pathToFileURL(path.join(REPO, 'worker.js')).href;
const A = (await import(url + '?kopya=A')).default;
const B = (await import(url + '?kopya=B')).default;
const istek = async (w, yol, govde, baslik = {}) => {
  const r = await w.fetch(new Request('https://sinav.test' + yol, {
    method: govde === undefined ? 'GET' : 'POST',
    headers: Object.assign({ 'content-type': 'application/json', 'cf-connecting-ip': '10.0.0.1' }, baslik),
    body: govde === undefined ? undefined : JSON.stringify(govde)
  }), env);
  let v = {};
  try { v = await r.json(); } catch (_) {}
  return { kod: r.status, v };
};
let hata = 0;
const kontrol = (ad, k, d = '') => { if (!k) hata++; console.log(`  ${k ? '✓' : '✗ HATA'} ${ad}${!k && d ? ' — ' + d : ''}`); };

const hoca = await istek(A, '/api/hoca-giris', { kullaniciAdi: 'hoca', sifre: 'Demo!Hoca2026' });
kontrol('Öğretmen girişi (kopya A)', hoca.kod === 200, JSON.stringify(hoca.v));
const HB = { authorization: `Bearer ${hoca.v.token}` };
const sifre = 'Ilk.Sifre2026';
// İki öğrenci AYNI ANDA iki farklı kopyada kayıt başlatır
const [k1, k2] = await Promise.all([
  istek(A, '/api/ogrenci-hesap/kayit-baslat', { ogrNo: '2023104015', eposta: 'z@ogr.edu.tr', telefon: '05001112233', sifre, sifreTekrar: sifre }),
  istek(B, '/api/ogrenci-hesap/kayit-baslat', { ogrNo: '2023104024', eposta: 'm@ogr.edu.tr', telefon: '05004445566', sifre, sifreTekrar: sifre })
]);
kontrol('Eşzamanlı iki kayıt başlatıldı', k1.kod === 200 && k2.kod === 200, JSON.stringify([k1, k2]));
const satirlar = db.prepare("SELECT anahtar FROM sistem_durumu WHERE anahtar LIKE 'ogrenci_%' ORDER BY anahtar").all().map((x) => x.anahtar);
kontrol('Her öğrenci D1\'de kendi satırında (biri diğerini ezmedi)', satirlar.includes('ogrenci_hesap:2023104015') && satirlar.includes('ogrenci_hesap:2023104024'), satirlar.join(', '));
const hashSatiri = db.prepare("SELECT deger_json AS deger FROM sistem_durumu WHERE anahtar = 'ogrenci_hesap:2023104015'").get();
kontrol('Öğrenci şifresi ücretsiz plana uygun (10k iterasyon, <10ms CPU)', hashSatiri && String(hashSatiri.deger).includes('pbkdf2_sha256$10000$'), hashSatiri && String(hashSatiri.deger).slice(0, 200));
const liste = await istek(B, '/api/ogrenci-hesap/hoca-liste', undefined, HB);
const kodlar = Object.fromEntries((liste.v.bekleyenKodlar || []).map((k) => [k.ogrNo, k.kod]));
kontrol('Öğretmen paneli (kopya B) iki kodu da görür', kodlar['2023104015'] && kodlar['2023104024'], JSON.stringify(liste.v.bekleyenKodlar));
// Kod, kaydın başladığı kopyanın TERSİNDE onaylanır
const o1 = await istek(B, '/api/ogrenci-hesap/kayit-onayla', { ogrNo: '2023104015', kod: kodlar['2023104015'] });
const o2 = await istek(A, '/api/ogrenci-hesap/kayit-onayla', { ogrNo: '2023104024', kod: kodlar['2023104024'] });
kontrol('Kod diğer kopyada onaylanabilir (önbellek bekletmez)', o1.kod === 200 && o2.kod === 200, JSON.stringify([o1, o2]));
const durum = await istek(A, '/api/ogrenci-hesap/hoca-liste', undefined, HB);
const aktif = (durum.v.ogrenciler || []).filter((o) => o.durum === 'aktif').map((o) => o.ogrNo);
kontrol('İki hesap da açık', aktif.includes('2023104015') && aktif.includes('2023104024'), aktif.join(','));
// Giriş A'da, sınav oturumu B'de
const g = await istek(A, '/api/ogrenci-hesap/giris', { ogrNo: '2023104015', sifre });
const tokSatir = db.prepare("SELECT anahtar FROM sistem_durumu WHERE anahtar LIKE 'ogrenci_token:%'").all().map((x) => x.anahtar);
kontrol('D1\'de giriş anahtarının kendisi değil özeti saklanır', g.kod === 200 && tokSatir.length === 3 && tokSatir.every((x) => /^ogrenci_token:[0-9A-F]{64}$/.test(x) && !x.includes(g.v.girisToken)), tokSatir.join(','));
const ot = await istek(B, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104015', adSoyad: 'Zeynep Kaya', girisToken: g.v.girisToken });
kontrol('A\'da alınan giriş anahtarıyla B\'de sınav oturumu açılır', ot.kod === 200, JSON.stringify(ot.v).slice(0, 200));
const izinsiz = await istek(B, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104024', adSoyad: 'Mehmet Demir' });
kontrol('Girişsiz oturum reddedilir', izinsiz.kod === 401);
const sifirla = await istek(B, '/api/ogrenci-hesap/hoca-sifirla', { ogrNo: '2023104024' }, HB);
const kalan = db.prepare("SELECT anahtar FROM sistem_durumu WHERE anahtar = 'ogrenci_hesap:2023104024'").all();
kontrol('Öğretmen sıfırlayınca öğrencinin satırı silinir', sifirla.kod === 200 && kalan.length === 0);
// Telefon eşleştirme: kod A kopyasında üretilir, telefon B kopyasında kullanır, A durumu görür
const es = await istek(A, '/api/telefon-eslestir/olustur', {}, HB);
kontrol('Telefon eşleştirme kodu üretildi (kopya A)', es.kod === 200 && /^[A-Z2-9]{8}$/.test(es.v.kod || ''), JSON.stringify(es.v));
const esTam = await istek(B, '/api/telefon-eslestir/tamamla', { kod: es.v.kod, cihaz: 'Android' });
kontrol('Telefon kodu başka kopyada kullanıp oturum aldı (kopya B)', esTam.kod === 200 && Boolean(esTam.v.token), JSON.stringify(esTam.v).slice(0, 160));
const esDurum = await istek(A, `/api/telefon-eslestir/durum?kod=${es.v.kod}`, undefined, HB);
kontrol('Bilgisayar (kopya A) telefonun bağlandığını görür', esDurum.v.durum === 'tamamlandi', JSON.stringify(esDurum.v));
const telPaket = await istek(A, '/api/mobil-ders-paketleri', undefined, { authorization: `Bearer ${esTam.v.token}` });
kontrol('Telefonun oturumu ders paketlerini çekebilir (kopya A)', telPaket.kod === 200 && telPaket.v.basarili === true, String(telPaket.kod));
const esTekrar = await istek(A, '/api/telefon-eslestir/tamamla', { kod: es.v.kod });
kontrol('Kullanılmış kod ikinci kez kullanılamaz', esTekrar.kod === 410);

// Öğrenci sonucu yayını (D1): A kopyasında açılır, B kopyasında öğrenci görür; itiraz; geri al
const yayin = await istek(A, '/api/sonuc-yayinla', { sinavId: 'KS-D1', sinavAdi: 'D1 Vize', sonuclar: [
  { ogrNo: '2023104015', puan: 70, dogru: 2, yanlis: 1, bos: 0, sorular: [{ no: '1', verilen: 'A', dogru: 'A', durum: 'dogru' }], benzerlik: 99 },
  { ogrNo: '2023104024', puan: 50, sorular: [] }
] }, HB);
kontrol('D1: öğretmen sonucu açar (2 öğrenci)', yayin.kod === 200 && yayin.v.yayinlanan === 2, JSON.stringify(yayin.v));
const ogrGiris = await istek(B, '/api/ogrenci-hesap/giris', { ogrNo: '2023104015', sifre });
const sonucB = await istek(A, '/api/ogrenci/sonuclarim', { ogrNo: '2023104015', girisToken: ogrGiris.v.girisToken });
const sB = (sonucB.v.sonuclar || [])[0] || {};
kontrol('D1: öğrenci yalnız kendi sonucunu görür (başka kopyada da); kopya alanı yok', sonucB.kod === 200 && sonucB.v.sonuclar.length === 1 && sB.ogrNo === '2023104015' && sB.puan === 70 && !/benzerlik|kopya/i.test(JSON.stringify(sonucB.v)), `${ogrGiris.kod} ${JSON.stringify(sonucB.v).slice(0, 160)}`);
const baskasi = await istek(A, '/api/ogrenci/sonuclarim', { ogrNo: '2023104024', girisToken: ogrGiris.v.girisToken });
kontrol('D1: başkasının numarasıyla sonuç görülemez (401)', baskasi.kod === 401);
kontrol('D1: varsayılan görünümde doğru cevap sunucudan gelmez', sB.gorunum === 'dogruyanlis' && (sB.sorular || []).length === 1 && sB.sorular[0].dogru === '' && sB.sorular[0].durum === 'dogru', JSON.stringify(sB.sorular));
const itz = await istek(B, '/api/ogrenci/itiraz', { ogrNo: '2023104015', girisToken: ogrGiris.v.girisToken, yayinId: sB.yayinId, soruNo: '1', aciklama: 'kontrol eder misiniz' });
const itzListe = await istek(A, '/api/itirazlar', {}, HB);
kontrol('D1: kalan itiraz hakkı 10 → 9 (başka kopyada da)', sonucB.v.kalanItiraz === 10 && itz.v.kalanItiraz === 9, `${sonucB.v.kalanItiraz} → ${itz.v.kalanItiraz}`);
kontrol('D1: itiraz kaydedilir ve öğretmenin listesinde görünür', itz.kod === 200 && (itzListe.v.itirazlar || []).some((x) => x.ogrNo === '2023104015' && x.sinavAdi === 'D1 Vize'), `${itz.kod} ${JSON.stringify(itzListe.v).slice(0, 160)}`);
const geriD1 = await istek(B, '/api/sonuc-yayinla', { sinavId: 'KS-D1', geriAl: true }, HB);
const sonraD1 = await istek(A, '/api/ogrenci/sonuclarim', { ogrNo: '2023104015', girisToken: ogrGiris.v.girisToken });
kontrol('D1: geri alınınca öğrenci sonucu görmez', geriD1.kod === 200 && (sonraD1.v.sonuclar || []).length === 0, JSON.stringify(sonraD1.v));

// ── Online sınav sağlamlığı: cevap kaybı yok, kaldığı yerden devam, öğretmene canlı sonuç ──
const gOn = await istek(A, '/api/ogrenci-hesap/giris', { ogrNo: '2023104015', sifre });
const otOn = await istek(B, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104015', adSoyad: 'Zeynep Kaya', girisToken: gOn.v.girisToken });
const TOK = otOn.v.token;
const sorularOn = otOn.v.sorular || [];
const secimYap = (q) => (q.tur === 'dy' ? 'D' : 'A');
const yarim = Math.floor(sorularOn.length / 2);
// İlk yarı: cevaplar AYNI ANDA iki kopyaya dağıtılır (eski toplu kayıtta son yazan öncekileri siliyordu)
const ilk = await Promise.all(sorularOn.slice(0, yarim).map((q, i) => istek(i % 2 ? A : B, '/api/ogrenci-cevap', { token: TOK, soruId: q.id, secim: secimYap(q) }, { authorization: `Bearer ${TOK}` })));
kontrol('D1: eş zamanlı cevaplar (iki kopya) kabul edildi', ilk.every((r) => r.kod === 200), JSON.stringify(ilk.map((r) => r.kod)));
const satirSayisi = db.prepare('SELECT COUNT(*) AS n FROM ogrenci_cevaplari').get().n;
kontrol('D1: her cevap kendi satırında (kayıp yok)', Number(satirSayisi) === yarim, `${satirSayisi}/${yarim}`);
const tekrar = await istek(A, '/api/ogrenci-cevap', { token: TOK, soruId: sorularOn[0].id, secim: secimYap(sorularOn[0]) }, { authorization: `Bearer ${TOK}` });
kontrol('D1: aynı soruya ikinci cevap reddedilir (409)', tekrar.kod === 409, String(tekrar.kod));
// Sekme kapandı: oturum anahtarı yok, numara + şifreyle başka kopyadan yeniden girer
const devam = await istek(A, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104015', adSoyad: 'Zeynep Kaya', girisToken: gOn.v.girisToken });
kontrol('D1: şifreyle giren öğrenci kendi sınavına döner; önceki cevaplar kilitli, süre aynı', devam.kod === 200 && devam.v.mevcutOturumDevam === true && devam.v.token === TOK && (devam.v.kilitliSoruIdleri || []).length === yarim && devam.v.bitisMs === otOn.v.bitisMs, JSON.stringify(devam.v).slice(0, 200));
const sifresiz = await istek(B, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104015', adSoyad: 'Zeynep Kaya' });
kontrol('D1: şifresiz devralma yine reddedilir', sifresiz.kod === 401 || sifresiz.kod === 409, String(sifresiz.kod));
const ihlalAnahtar = db.prepare("SELECT anahtar FROM sistem_durumu WHERE anahtar LIKE 'ogr_ihlal:%'").all().map((x) => x.anahtar);
const nabziGeriAl = (ms) => ihlalAnahtar.forEach((a) => db.prepare("UPDATE sistem_durumu SET deger_json = json_set(deger_json, '$.sonNabizMs', ?) WHERE anahtar = ?").run(Date.now() - ms, a));
const ihlalOku = () => JSON.parse((db.prepare('SELECT deger_json FROM sistem_durumu WHERE anahtar = ?').get(ihlalAnahtar[0]) || {}).deger_json || '{}');
const oncekiIhlal = Number(ihlalOku().ihlalSayisi) || 0;
nabziGeriAl(120000);
const devamKisa = await istek(B, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104015', adSoyad: 'Zeynep Kaya', girisToken: gOn.v.girisToken });
const ihK = ihlalOku();
kontrol('D1: 2 dk kopup şifreyle dönen öğrenciye ihlal yazılmaz, "koptu" kaydı düşer', ihlalAnahtar.length === 1 && devamKisa.kod === 200 && Number(ihK.kopmaSayisi) === 1 && (Number(ihK.ihlalSayisi) || 0) === oncekiIhlal && Number(ihK.kopmaToplamMs) >= 120000, `${ihlalAnahtar.length} ${devamKisa.kod} ${JSON.stringify(ihK).slice(0, 200)}`);
const nabizSonra = await istek(A, '/api/ogrenci-nabiz', { token: TOK }, { authorization: `Bearer ${TOK}` });
kontrol('D1: dönüşten sonraki ilk nabız aynı boşluğu ihlal saymaz', nabizSonra.kod === 200 && (Number(nabizSonra.v.ihlalSayisi) || 0) === oncekiIhlal, JSON.stringify(nabizSonra.v));
const kalanlar = await Promise.all(sorularOn.slice(yarim).map((q, i) => istek(i % 2 ? B : A, '/api/ogrenci-cevap', { token: TOK, soruId: q.id, secim: secimYap(q) }, { authorization: `Bearer ${TOK}` })));
kontrol('D1: kalan cevaplar kabul edildi', kalanlar.every((r) => r.kod === 200), JSON.stringify(kalanlar.map((r) => r.kod)));
nabziGeriAl(6 * 60000);
const devamUzun = await istek(A, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104015', adSoyad: 'Zeynep Kaya', girisToken: gOn.v.girisToken });
const ihU = ihlalOku();
kontrol('D1: 5 dk\'yı aşan kopma ihlal sayılır', devamUzun.kod === 200 && Number(ihU.kopmaSayisi) === 2 && Number(ihU.ihlalSayisi) === oncekiIhlal + 1 && (ihU.ihlaller || []).some((x) => x.tur === 'IHLAL_UZUN_KOPMA'), JSON.stringify(ihU).slice(0, 240));
// Canlı liste: sınavda, cevaplanan = soru sayısı
const canli = await istek(B, '/api/online-sonuclar', undefined, HB);
const benCanli = (canli.v.oturumlar || []).find((o) => o.ogrNo === '2023104015');
kontrol('D1: öğretmen canlı listede öğrenciyi "sınavda" ve cevap sayısıyla görür', canli.kod === 200 && benCanli && benCanli.durum === 'sinavda' && benCanli.cevaplanan === sorularOn.length && benCanli.yenidenBaglanma >= 1 && benCanli.kopmaSayisi === 2 && benCanli.kopmaToplamMs >= 480000, JSON.stringify(benCanli).slice(0, 200));
const bitir = await istek(A, '/api/ogrenci-sinav-bitir', { token: TOK }, { authorization: `Bearer ${TOK}` });
const verilenSayi = [...(bitir.v.dyDetay || []), ...(bitir.v.testDetay || [])].filter((x) => x.verilen).length;
kontrol('D1: teslimde bütün cevaplar puana girer (boş yok)', bitir.kod === 200 && verilenSayi === sorularOn.filter((q) => q.tur !== 'klasik').length, `${verilenSayi}/${sorularOn.length}`);
const son = await istek(B, '/api/online-sonuclar', undefined, HB);
const benSon = (son.v.oturumlar || []).find((o) => o.ogrNo === '2023104015');
kontrol('D1: öğretmen listesinde "teslim", puan ve ortak sıradaki ayrıntı', benSon && benSon.durum === 'teslim' && benSon.puan === bitir.v.puan && Array.isArray(benSon.testDetay) && benSon.testDetay.every((x, i) => x.soruNo === i + 1) && Array.isArray(son.v.kopyaCiftleri), JSON.stringify(benSon).slice(0, 200));
const izinsizListe = await istek(A, '/api/online-sonuclar');
kontrol('D1: online sonuç listesi öğretmene özel (401)', izinsizListe.kod === 401);
const kY = await istek(A, '/api/ogrenci-hesap/kayit-baslat', { ogrNo: '2023104024', eposta: 'm@ogr.edu.tr', telefon: '05004445566', sifre, sifreTekrar: sifre });
await new Promise((r) => setTimeout(r, 2700)); // kopyaların 2,5 sn'lik önbelleği yenilensin (gerçekte öğrenci kodu saniyeler sonra yazar)
const kodY = ((await istek(B, '/api/ogrenci-hesap/hoca-liste', undefined, HB)).v.bekleyenKodlar || []).filter((k) => k.ogrNo === '2023104024').sort((a, b) => b.zamanMs - a.zamanMs)[0];
const onY = await istek(B, '/api/ogrenci-hesap/kayit-onayla', { ogrNo: '2023104024', kod: kodY && kodY.kod });
const gY = await istek(A, '/api/ogrenci-hesap/giris', { ogrNo: '2023104024', sifre });
const otY = await istek(B, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104024', adSoyad: 'Mehmet Demir', girisToken: gY.v.girisToken });
const TOKY = otY.v.token;
const sorY = otY.v.sorular || [];
const cvY = await Promise.all(sorY.slice(0, 2).map((q) => istek(A, '/api/ogrenci-cevap', { token: TOKY, soruId: q.id, secim: secimYap(q) }, { authorization: `Bearer ${TOKY}` })));
kontrol('D1: ikinci öğrenci girip 2 soru cevapladı', kY.kod === 200 && onY.kod === 200 && otY.kod === 200 && cvY.every((r) => r.kod === 200), JSON.stringify([kY.kod, onY.kod, otY.kod, cvY.map((r) => r.kod)]));
const yarimCanli = await istek(A, '/api/online-sonuclar', undefined, HB);
const yBir = (yarimCanli.v.oturumlar || []).find((o) => o.ogrNo === '2023104024');
kontrol('D1: süre bitmeden yarıda bırakan "sınavda" kalır (erken teslim yok)', yBir && yBir.durum === 'sinavda', JSON.stringify(yBir).slice(0, 160));
// Sınav süresi 2 dk önce bitmiş gibi: oturum satırındaki bitiş geri çekilir
db.prepare("UPDATE sistem_durumu SET deger_json = json_set(deger_json, '$.bitisMs', ?) WHERE anahtar = ?").run(Date.now() - 120000, `ogr_oturum:${TOKY}`);
await new Promise((r) => setTimeout(r, 2700));
const otoListe = await istek(B, '/api/online-sonuclar', undefined, HB);
const yOto = (otoListe.v.oturumlar || []).find((o) => o.ogrNo === '2023104024');
const yCevapli = [...((yOto && yOto.dyDetay) || []), ...((yOto && yOto.testDetay) || [])].filter((x) => x.verilen).length;
kontrol('D1: süre + 1 dk geçince sunucu otomatik teslim eder (2 cevap puanlı, kalanı boş)', yOto && yOto.durum === 'teslim' && yOto.otomatikTeslim === true && yCevapli === 2 && typeof yOto.puan === 'number' && /^#TESLIM-/.test(yOto.teslimKodu || ''), JSON.stringify(yOto).slice(0, 240));
const yBitir = await istek(A, '/api/ogrenci-sinav-bitir', { token: TOKY }, { authorization: `Bearer ${TOKY}` });
const yDon = await istek(A, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104024', adSoyad: 'Mehmet Demir', girisToken: gY.v.girisToken });
kontrol('D1: otomatik teslimden sonra öğrenci tekrar teslim edemez / giremez', yBitir.kod === 409 && yDon.kod === 409, `${yBitir.kod} ${yDon.kod}`);
const otoTekrar = await istek(A, '/api/online-sonuclar', undefined, HB);
kontrol('D1: otomatik teslim bir kez yapılır (teslim kodu değişmez)', ((otoTekrar.v.oturumlar || []).find((o) => o.ogrNo === '2023104024') || {}).teslimKodu === yOto.teslimKodu);
// ── Sınav saat penceresi: öğretmenin yazdığı saat Türkiye saatidir; süre bitiş saatini aşamaz ──
const trSaat = (ms) => new Date(ms + 3 * 3600000).toISOString().slice(0, 16); // formdaki datetime-local değeri (TR)
const PSORU = [
  { id: 'p1', tur: 'test', metin: 'Soru 1?', siklar: ['a', 'b', 'c', 'd', 'e'], dogruHarf: 'A' },
  { id: 'p2', tur: 'dy', metin: 'Önerme 2', dogruDY: 'D' }
];
const POGR = [{ ogrNo: '2023104015', adSoyad: 'Zeynep Kaya' }, { ogrNo: '2023104024', adSoyad: 'Mehmet Demir' }];
const ptanimla = (sinavId, baslangic, bitis) => istek(A, '/api/online-sinav-tanimla', { sinav: { sinavId, baslik: 'Pencere', sureDk: 20, dySayisi: 1, testSayisi: 1, klasikSayisi: 0, aktif: true, kisiyeOzel: false, sorular: PSORU, baslangic, bitis }, ogrenciler: POGR }, HB);
const simdiP = Date.now();
const pt1 = await ptanimla('PENCERE-ERKEN', trSaat(simdiP + 60 * 60000), trSaat(simdiP + 120 * 60000));
await new Promise((r) => setTimeout(r, 2700));
const gP = await istek(B, '/api/ogrenci-hesap/giris', { ogrNo: '2023104015', sifre });
const erken = await istek(B, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104015', adSoyad: 'Zeynep Kaya', girisToken: gP.v.girisToken });
kontrol('Saat: başlangıç 1 saat sonra (TR saati) → giriş reddedilir', pt1.kod === 200 && erken.kod === 403 && /henüz/.test(erken.v.hata || ''), `${pt1.kod} ${erken.kod} ${JSON.stringify(erken.v).slice(0, 120)}`);
// Eski hata: TR saatini UTC sanınca 10:00 yazılan sınav 13:00'te açılıyordu. Başlangıç 10 dk önce (TR) → girilebilmeli
const pt2 = await ptanimla('PENCERE-ACIK', trSaat(simdiP - 10 * 60000), trSaat(simdiP + 5 * 60000));
await new Promise((r) => setTimeout(r, 2700));
const acik = await istek(A, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104015', adSoyad: 'Zeynep Kaya', girisToken: gP.v.girisToken });
const kalanDk = (Number(acik.v.bitisMs) - Date.now()) / 60000;
kontrol('Saat: 10 dk önce başlamış sınava (TR saati) girilir', pt2.kod === 200 && acik.kod === 200, `${pt2.kod} ${acik.kod} ${JSON.stringify(acik.v).slice(0, 160)}`);
kontrol('Saat: bitişe 5 dk kala giren 20 dk değil ~5 dk alır, öğrenciye bildirilir', acik.kod === 200 && kalanDk > 3.5 && kalanDk <= 5.01 && acik.v.sureKisaldi === true && acik.v.pencereKapanisMs === acik.v.bitisMs, `kalan ${kalanDk.toFixed(2)} dk ${acik.v.sureKisaldi}`);
const pt3 = await ptanimla('PENCERE-GENIS', trSaat(simdiP - 10 * 60000), trSaat(simdiP + 90 * 60000));
await new Promise((r) => setTimeout(r, 2700));
const genis = await istek(B, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104015', adSoyad: 'Zeynep Kaya', girisToken: gP.v.girisToken });
const genisDk = (Number(genis.v.bitisMs) - Date.now()) / 60000;
kontrol('Saat: bitişe zaman varsa tam 20 dk verilir, kısaltma notu yok', pt3.kod === 200 && genis.kod === 200 && genisDk > 19.5 && genisDk <= 20.01 && !genis.v.sureKisaldi, `${genis.kod} ${genisDk.toFixed(2)} ${genis.v.sureKisaldi}`);
const pt4 = await ptanimla('PENCERE-GECMIS', trSaat(simdiP - 90 * 60000), trSaat(simdiP - 30 * 60000));
await new Promise((r) => setTimeout(r, 2700));
const gec = await istek(A, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104024', adSoyad: 'Mehmet Demir', girisToken: gY.v.girisToken });
kontrol('Saat: bitişi 30 dk önce geçmiş sınava girilemez', pt4.kod === 200 && gec.kod === 403 && /sona ermiştir/.test(gec.v.hata || ''), `${gec.kod} ${JSON.stringify(gec.v).slice(0, 120)}`);
// ── v61: Sınav kağıdı + delil paketi (mühür, Türkiye saati) ve durdur/başlat sürüm koruması — gerçek worker + D1 ──
const DSORU = [
  { id: 'd1', tur: 'dy', metin: 'Önerme bir', dogruDY: 'D' },
  { id: 'd2', tur: 'test', metin: 'Soru iki?', siklar: ['doğru', 'b', 'c', 'd', 'e'], dogruHarf: 'A' },
  { id: 'd3', tur: 'test', metin: 'Soru üç?', siklar: ['doğru', 'b', 'c', 'd', 'e'], dogruHarf: 'A' }
];
const dtanimla = (ek = {}, sorular = DSORU) => istek(A, '/api/online-sinav-tanimla', { sinav: Object.assign({ sinavId: 'DELIL-W', baslik: 'Delil W', sureDk: 20, dySayisi: 1, testSayisi: 2, klasikSayisi: 0, aktif: true, kisiyeOzel: true, sorular, havuzSorulari: sorular }, ek), ogrenciler: POGR }, HB);
const dt1 = await dtanimla();
await new Promise((r) => setTimeout(r, 2700));
const gD1 = await istek(A, '/api/ogrenci-hesap/giris', { ogrNo: '2023104015', sifre });
const gD2 = await istek(B, '/api/ogrenci-hesap/giris', { ogrNo: '2023104024', sifre });
const oD1 = await istek(B, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104015', adSoyad: 'Zeynep Kaya', girisToken: gD1.v.girisToken });
const oD2 = await istek(A, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104024', adSoyad: 'Mehmet Demir', girisToken: gD2.v.girisToken });
kontrol('Delil: iki öğrenci sınava girdi', dt1.kod === 200 && oD1.kod === 200 && oD2.kod === 200, JSON.stringify([dt1.kod, oD1.kod, oD2.kod, oD1.v.hata, oD2.v.hata]));
const T1 = oD1.v.token; const T2 = oD2.v.token;
await istek(A, '/api/ogrenci-cevap', { token: T1, soruId: oD1.v.sorular[0].id, secim: oD1.v.sorular[0].tur === 'dy' ? 'D' : 'B' }, { authorization: `Bearer ${T1}` });
for (const q of oD2.v.sorular) await istek(q.id === 'd2' ? A : B, '/api/ogrenci-cevap', { token: T2, soruId: q.id, secim: q.tur === 'dy' ? 'Y' : 'C' }, { authorization: `Bearer ${T2}` });
const bD2 = await istek(B, '/api/ogrenci-sinav-bitir', { token: T2 }, { authorization: `Bearer ${T2}` });
kontrol('Delil: teslimde fiş + Türkiye saatli mühür saati (sunucu UTC\'de çalışırken)', bD2.kod === 200 && /^#TESLIM-[0-9A-F]{12}$/.test(bD2.v.teslimKodu) && /\(Türkiye saati, UTC\+3\)$/.test(bD2.v.muhurZamanTR || ''), JSON.stringify([bD2.v.teslimKodu, bD2.v.muhurZamanTR, bD2.v.hata]));
const trBeklenen = new Date(Date.now() + 3 * 3600000).toISOString().slice(11, 13);
kontrol('Delil: mühür saati gerçekten Türkiye saati (UTC+3)', String(bD2.v.muhurZamanTR).slice(11, 13) === trBeklenen || Math.abs(Number(String(bD2.v.muhurZamanTR).slice(11, 13)) - Number(trBeklenen)) % 23 <= 1, `${bD2.v.muhurZamanTR} / ${trBeklenen}`);
const pD = await istek(A, '/api/ogrenci-delil-paketi?ogrNo=2023104024&sinavId=DELIL-W', undefined, HB);
const PD = pD.v.paket || {};
kontrol('Delil: paket öğrencinin kendi sırasını ve şıklarını taşıyor', pD.kod === 200 && PD.kagit.map((q) => q.soruId).join() === oD2.v.sorular.map((q) => q.id).join() && PD.kagit.filter((q) => q.tur !== 'Doğru/Yanlış' && (oD2.v.sorular.find((t) => t.id === q.soruId).siklar || []).length).every((q) => q.siklar.map((x) => x.metin).join() === oD2.v.sorular.find((s) => s.id === q.soruId).siklar.join()), JSON.stringify(pD.v).slice(0, 200));
kontrol('Delil: teslim mührü GEÇERLİ, fiş eşleşiyor, doğru sayısı tutarlı', /^GEÇERLİ/.test(PD.teslimMuhruDurumu) && PD.oturum.teslimKodu === bD2.v.teslimKodu && PD.kagit.filter((q) => q.sonuc === 'DOĞRU').length === bD2.v.dogruSayisi, `${PD.teslimMuhruDurumu} ${PD.oturum && PD.oturum.teslimKodu}`);
kontrol('Delil: paket izinsiz indirilemez', (await istek(B, '/api/ogrenci-delil-paketi?ogrNo=2023104024&sinavId=DELIL-W')).kod === 401);
const vD = await istek(B, '/api/delil-dogrula', { paket: PD, muhur: pD.v.muhur });
const bozukD = JSON.parse(JSON.stringify(PD)); bozukD.kagit[0].verilen = 'D';
const vB = await istek(B, '/api/delil-dogrula', { paket: bozukD, muhur: pD.v.muhur });
kontrol('Delil: başka kopyada doğrulama geçerli; tek cevap değişince geçersiz', vD.v.gecerli === true && vB.v.gecerli === false, JSON.stringify([vD.v, vB.v]));
// B) durdur + aynı sorularla başlat
const dDur = await dtanimla({ aktif: false });
const dBas = await dtanimla({ aktif: true });
await new Promise((r) => setTimeout(r, 2700));
kontrol('Sürüm: durdur + yeniden başlat aynı sürümü korur', dDur.v.sinavSurumId === dt1.v.sinavSurumId && dBas.v.sinavSurumId === dt1.v.sinavSurumId, `${dt1.v.sinavSurumId} ${dDur.v.sinavSurumId} ${dBas.v.sinavSurumId}`);
const devD1 = await istek(B, '/api/ogrenci-cevap', { token: T1, soruId: oD1.v.sorular[1].id, secim: 'A' }, { authorization: `Bearer ${T1}` });
kontrol('Sürüm: sınavdaki öğrenci yeniden başlatmadan sonra devam ediyor (403 yok)', devD1.kod === 200, JSON.stringify(devD1.v));
const gD2b = await istek(A, '/api/ogrenci-hesap/giris', { ogrNo: '2023104024', sifre });
const tekD2 = await istek(A, '/api/ogrenci-oturum-baslat', { ogrNo: '2023104024', adSoyad: 'Mehmet Demir', girisToken: gD2b.v.girisToken });
kontrol('Sürüm: teslim eden öğrenci yeniden giremiyor', tekD2.kod === 409, `${tekD2.kod} ${JSON.stringify(tekD2.v).slice(0, 120)}`);
const dCanli = await istek(B, '/api/online-sonuclar', undefined, HB);
const dNolar = (dCanli.v.oturumlar || []).filter((o) => o.sinavId === 'DELIL-W').map((o) => o.ogrNo).sort().join(',');
kontrol('Sürüm: canlı tablo boşalmadı', dNolar === '2023104015,2023104024', dNolar);
const dYeni = await dtanimla({ aktif: true, dySayisi: 2 }, DSORU.concat([{ id: 'd4', tur: 'dy', metin: 'Önerme dört', dogruDY: 'Y' }]));
await new Promise((r) => setTimeout(r, 2700));
const dCanli2 = await istek(A, '/api/online-sonuclar', undefined, HB);
const dNolar2 = (dCanli2.v.oturumlar || []).filter((o) => o.sinavId === 'DELIL-W').map((o) => o.ogrNo).sort().join(',');
const devD1b = await istek(A, '/api/ogrenci-cevap', { token: T1, soruId: oD1.v.sorular[2].id, secim: 'A' }, { authorization: `Bearer ${T1}` });
kontrol('Sürüm: sorular değişince yeni sürüm; eski oturumlar tabloda, sınavdaki öğrenci devam', dYeni.v.sinavSurumId !== dt1.v.sinavSurumId && dNolar2 === '2023104015,2023104024' && devD1b.kod === 200, `${dYeni.v.sinavSurumId} ${dNolar2} ${devD1b.kod}`);
console.log(hata === 0 ? '\n=== WORKER + D1: TÜM KONTROLLER GEÇTİ ===' : `\n=== WORKER + D1: ${hata} HATA ===`);
process.exit(hata ? 1 : 0);
