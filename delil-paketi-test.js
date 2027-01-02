/* ==========================================================================
   SINAV KAĞIDI + DELİL PAKETİ VE SÜRÜM KORUMA TESTİ (v61)
   A) Her öğrencinin kendi kağıdı (kendi sırası, gördüğü şıklar, kendi anahtarı), cevapları ve cevap saatleri
      teslimde sunucu saatiyle mühürlenir; öğretmen mühürlü paketi indirir; doğrulama sayfası değişikliği yakalar.
   B) Sınav aynı sorularla durdurulup yeniden başlatılırsa: sürüm korunur, sınavdaki öğrenci devam eder,
      teslim eden yeniden giremez, canlı tablo boşalmaz. Sorular değişse bile önceki oturumlar tabloda kalır.
   Öğrenci adları/numaraları sahtedir.
   Çalıştırma: node delil-paketi-test.js
   ========================================================================== */
'use strict';
process.env.SINAV_OGRENCI_HESAP_ZORUNLU = '0';
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const { baslatSunucu } = require('./server.js');
const C = require('./guvenlik-ve-veri.js');

const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe']
  .find((p) => fs.existsSync(p));
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
let gecen = 0;
let hata = 0;
function kontrol(ad, kosul, detay = '') {
  if (kosul) gecen++; else hata++;
  console.log(`  ${kosul ? '✓' : '✗ HATA'} ${ad}${detay && (!kosul || process.env.AYRINTI) ? ` — ${detay}` : ''}`);
}
const SORULAR = [
  { id: 'q1', tur: 'dy', metin: 'Güvenlik duvarı varsayılan olarak reddetmelidir.', dogruDY: 'D' },
  { id: 'q2', tur: 'dy', metin: 'NAT bir şifreleme yöntemidir.', dogruDY: 'Y' },
  { id: 'q3', tur: 'test', metin: 'En az yetki ilkesi nedir?', siklar: ['Gereken en dar erişim', 'Tam erişim', 'Erişim yok', 'Misafir', 'Yönetici'], dogruHarf: 'A' },
  { id: 'q4', tur: 'test', metin: 'SSH varsayılan portu?', siklar: ['22', '23', '25', '53', '80'], dogruHarf: 'A' },
  { id: 'q5', tur: 'test', metin: 'HTTPS portu?', siklar: ['443', '80', '21', '110', '8080'], dogruHarf: 'A' }
];
const OGRENCILER = [
  { ogrNo: '9990901', adSoyad: 'Deneme Bir' }, { ogrNo: '9990902', adSoyad: 'Deneme İki' },
  { ogrNo: '9990903', adSoyad: 'Deneme Üç' }, { ogrNo: '9990904', adSoyad: 'Deneme Dört' }
];

(async () => {
  console.log('=== SINAV KAĞIDI + DELİL PAKETİ / SÜRÜM KORUMA TESTİ ===');
  // ── Çekirdek: Türkiye saati ve sürüm kararı
  kontrol('Türkiye saati: 04.01.2027 07:42:13 UTC → 10:42:13', C.trSaatMetni(Date.UTC(2027, 0, 4, 7, 42, 13)) === '04.01.2027 10:42:13');
  const k1 = C.belirleSinavSurumu({ sinavId: 'X', sinavSurumId: 'S1', sorular: SORULAR }, 'X', SORULAR, 'S2');
  const k2 = C.belirleSinavSurumu({ sinavId: 'X', sinavSurumId: 'S1', sorular: SORULAR }, 'X', SORULAR.slice(0, 4), 'S2');
  const k3 = C.belirleSinavSurumu({ sinavId: 'X', sinavSurumId: 'S1', sorular: SORULAR }, 'Y', SORULAR, 'S2');
  kontrol('Sürüm: aynı sınav + aynı sorular → sürüm korunur', k1.sinavSurumId === 'S1' && k1.surumKorundu);
  kontrol('Sürüm: sorular değişti → yeni sürüm, eski sürüm "önceki" listesinde', k2.sinavSurumId === 'S2' && k2.oncekiSurumler.includes('S1'));
  kontrol('Sürüm: başka sınav → yeni sürüm, önceki liste boş', k3.sinavSurumId === 'S2' && k3.oncekiSurumler.length === 0);

  const server = await baslatSunucu(0);
  const taban = `http://127.0.0.1:${server.address().port}`;
  const api = async (yol, govde, baslik = {}) => {
    const r = await fetch(taban + yol, { method: govde === undefined ? 'GET' : 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, baslik), body: govde === undefined ? undefined : JSON.stringify(govde) });
    return { kod: r.status, v: await r.json().catch(() => ({})) };
  };
  const tarayici = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  const hatalar = [];
  try {
    const hoca = await api('/api/hoca-giris', { kullaniciAdi: 'hoca', sifre: 'Demo!Hoca2026' });
    const HB = { Authorization: `Bearer ${hoca.v.token}` };
    const tanimla = (ek, sorular = SORULAR) => api('/api/online-sinav-tanimla', { sinav: Object.assign({ sinavId: 'DELIL-VIZE', baslik: 'AĞ101 Vize (deneme)', dersAd: 'AĞ101 — Ağ Güvenliği', sureDk: 30, dySayisi: 2, testSayisi: 3, klasikSayisi: 0, aktif: true, maksIhlal: 3, kisiyeOzel: true, sorular, havuzSorulari: sorular }, ek), ogrenciler: OGRENCILER }, HB);

    const t1 = await tanimla({});
    kontrol('Sınav tanımlandı ve başlatıldı', t1.kod === 200 && t1.v.aktif === true, JSON.stringify(t1.v));
    const surum1 = t1.v.sinavSurumId;

    // Öğrenci A: başlar, 2 soru cevaplar (sınavda kalır)
    const a = await api('/api/ogrenci-oturum-baslat', { ogrNo: '9990901', adSoyad: 'Deneme Bir' });
    const AB = { Authorization: `Bearer ${a.v.token}` };
    await api('/api/ogrenci-cevap', { token: a.v.token, soruId: a.v.sorular[0].id, secim: a.v.sorular[0].tur === 'dy' ? 'D' : 'A' }, AB);
    await api('/api/ogrenci-cevap', { token: a.v.token, soruId: a.v.sorular[1].id, secim: a.v.sorular[1].tur === 'dy' ? 'Y' : 'B' }, AB);
    // Öğrenci B: hepsini cevaplar, 1 ihlal, teslim eder
    const b = await api('/api/ogrenci-oturum-baslat', { ogrNo: '9990902', adSoyad: 'Deneme İki' });
    const BB = { Authorization: `Bearer ${b.v.token}` };
    await api('/api/kiosk-log-kaydet', { token: b.v.token, olayTuru: 'KURAL_ONAYI', aciklama: 'Kurallar kabul edildi' }, BB);
    const bSecim = {};
    for (const q of b.v.sorular) {
      const sec = q.tur === 'dy' ? 'D' : 'C';
      bSecim[q.id] = sec;
      await api('/api/ogrenci-cevap', { token: b.v.token, soruId: q.id, secim: sec }, BB);
      await api('/api/kiosk-log-kaydet', { token: b.v.token, olayTuru: 'CEVAP_KILITLENDI', aciklama: `${q.id} cevaplandı` }, BB);
    }
    await api('/api/kiosk-log-kaydet', { token: b.v.token, olayTuru: 'IHLAL_SEKME_UYGULAMA', aciklama: 'sekme' }, BB);
    const bitir = await api('/api/ogrenci-sinav-bitir', { token: b.v.token }, BB);
    kontrol('B teslim etti: fiş kodu ve Türkiye saatli mühür saati döndü', bitir.kod === 200 && /^#TESLIM-[0-9A-F]{12}$/.test(bitir.v.teslimKodu) && /\(Türkiye saati, UTC\+3\)$/.test(bitir.v.muhurZamanTR || ''), JSON.stringify({ k: bitir.v.teslimKodu, m: bitir.v.muhurZamanTR, h: bitir.v.hata }));

    // ── A) Delil paketi
    const izinsiz = await api('/api/ogrenci-delil-paketi?ogrNo=9990902&sinavId=DELIL-VIZE');
    kontrol('Delil paketini yalnız öğretmen indirebilir', izinsiz.kod === 401);
    const pk = await api('/api/ogrenci-delil-paketi?ogrNo=9990902&sinavId=DELIL-VIZE', undefined, HB);
    const P = pk.v.paket || {};
    kontrol('Paket geldi: öğrenci, sınav, 5 soruluk kağıt', pk.kod === 200 && P.ogrenci.ogrNo === '9990902' && P.kagit.length === 5, JSON.stringify(pk.v).slice(0, 200));
    const sira = b.v.sorular.map((q) => q.id).join(',');
    kontrol('Kağıttaki soru sırası öğrencinin gördüğü sırayla birebir aynı', P.kagit.map((q) => q.soruId).join(',') === sira, `${P.kagit.map((q) => q.soruId).join(',')} / ${sira}`);
    const sikAyni = b.v.sorular.filter((q) => q.tur === 'test').every((q) => {
      const kq = P.kagit.find((x) => x.soruId === q.id);
      return kq && kq.siklar.map((x) => x.metin).join('|') === q.siklar.join('|');
    });
    kontrol('Kağıttaki şıklar öğrencinin ekranında gördüğü sırayla aynı', sikAyni);
    kontrol('Her soruda: öğrencinin verdiği cevap, kağıdına göre doğru ve asıl anahtar var', P.kagit.every((q) => q.verilen === bSecim[q.soruId] && q.ogrencininKagidindaDogru && q.asilAnahtardaDogru));
    const anahtarDogru = P.kagit.filter((q) => q.tur === 'Çoktan seçmeli').every((q) => {
      const orj = SORULAR.find((s) => s.id === q.soruId);
      const dogruMetin = orj.siklar[0];
      const kagittaki = q.siklar.find((x) => x.harf === q.ogrencininKagidindaDogru);
      return kagittaki && kagittaki.metin === dogruMetin && q.asilAnahtardaDogru === 'A';
    });
    kontrol('Karışık şıklarda doğru harf öğrencinin kağıdındaki doğru metni gösteriyor; asıl anahtar A', anahtarDogru);
    kontrol('Sonuç sütunu sunucu puanıyla tutarlı', P.kagit.filter((q) => q.sonuc === 'DOĞRU').length === P.oturum.dogruSayisi, `${P.kagit.map((q) => q.sonuc).join(',')} / ${P.oturum.dogruSayisi}`);
    kontrol('Her cevabın saati Türkiye saatiyle yazılı', P.kagit.every((q) => /^\d\d\.\d\d\.\d{4} \d\d:\d\d:\d\d$/.test(q.cevapZamanTR)));
    kontrol('İhlal listesi ve zincirli olaylar pakette', P.ihlaller.sayi === 1 && P.ihlaller.liste.length === 1 && P.olaylar.length >= 7 && P.olaylar.every((o) => o.olayHash && o.sunucuZamanTR), `${P.ihlaller.sayi} / ${P.olaylar.length}`);
    kontrol('Teslim mührü GEÇERLİ ve fiş kodu mührün parmak izi', /^GEÇERLİ/.test(P.teslimMuhruDurumu) && P.oturum.teslimKodu === `#TESLIM-${P.teslimMuhru.ozet.slice(0, 12)}` && P.oturum.teslimKodu === bitir.v.teslimKodu);
    kontrol('Mühür saati Türkiye saatiyle (UTC+3) ve UTC karşılığıyla yazılı', /\(Türkiye saati, UTC\+3\)$/.test(pk.v.muhur.zamanTR) && pk.v.muhur.zamanUTC.endsWith('Z') && /UTC\+3/.test(P.saatNotu));

    // Doğrulama
    const d1 = await api('/api/delil-dogrula', { paket: P, muhur: pk.v.muhur });
    kontrol('Doğrulama: değiştirilmemiş paket GEÇERLİ', d1.v.gecerli === true && d1.v.teslimKodu === P.oturum.teslimKodu, JSON.stringify(d1.v));
    const bozuk1 = JSON.parse(JSON.stringify(P)); bozuk1.kagit[0].verilen = bozuk1.kagit[0].verilen === 'D' ? 'Y' : 'D';
    const d2 = await api('/api/delil-dogrula', { paket: bozuk1, muhur: pk.v.muhur });
    kontrol('Doğrulama: kağıtta tek cevap değişince GEÇERSİZ', d2.v.gecerli === false && /parmak izi/.test(d2.v.sebep), JSON.stringify(d2.v));
    const bozuk2 = JSON.parse(JSON.stringify(P)); bozuk2.oturum.puan = 100;
    const d3 = await api('/api/delil-dogrula', { paket: bozuk2, muhur: pk.v.muhur });
    kontrol('Doğrulama: puan değişince GEÇERSİZ', d3.v.gecerli === false);
    const m2 = JSON.parse(JSON.stringify(pk.v.muhur)); m2.zamanMs -= 3600000;
    const d4 = await api('/api/delil-dogrula', { paket: P, muhur: m2 });
    kontrol('Doğrulama: mühür saati geri alınınca GEÇERSİZ (imza tutmaz)', d4.v.gecerli === false && /imza/.test(d4.v.sebep), JSON.stringify(d4.v));
    const sahteMuhur = C.uretMuhur('baska-sunucu-sirri', 'DELIL-PAKETI', bozuk2);
    const d5 = await api('/api/delil-dogrula', { paket: bozuk2, muhur: sahteMuhur });
    kontrol('Doğrulama: başka anahtarla yeniden mühürlenmiş sahte paket GEÇERSİZ', d5.v.gecerli === false, JSON.stringify(d5.v));
    const bozuk3 = JSON.parse(JSON.stringify(P)); bozuk3.teslimIcerigi.cevaplar[0][1] = 'Y';
    const d6 = await api('/api/delil-dogrula', { paket: bozuk3, muhur: C.uretMuhur('baska', 'DELIL-PAKETI', bozuk3) });
    kontrol('Doğrulama: teslim içeriği değişince GEÇERSİZ', d6.v.gecerli === false);

    // Sınavı süren öğrencinin paketi (teslim mührü henüz yok)
    const pa = await api('/api/ogrenci-delil-paketi?ogrNo=9990901&sinavId=DELIL-VIZE', undefined, HB);
    kontrol('Sınavda olan öğrencinin paketi: 2 cevap, "teslimde oluşur" notu', pa.kod === 200 && pa.v.paket.kagit.filter((q) => q.verilen).length === 2 && /teslimde oluşur/.test(pa.v.paket.teslimMuhruDurumu), JSON.stringify(pa.v.paket && pa.v.paket.oturum));

    // ── B) Durdur → aynı sorularla yeniden başlat
    const dur = await tanimla({ aktif: false });
    const bas = await tanimla({ aktif: true });
    kontrol('Durdur + yeniden başlat: sürüm korundu', dur.v.sinavSurumId === surum1 && bas.v.sinavSurumId === surum1, `${surum1} / ${dur.v.sinavSurumId} / ${bas.v.sinavSurumId}`);
    const canli = await api('/api/online-sonuclar', undefined, HB);
    const nolar = (canli.v.oturumlar || []).map((o) => o.ogrNo).sort().join(',');
    kontrol('Canlı tablo boşalmadı: A ve B hâlâ görünüyor', nolar === '9990901,9990902', nolar);
    const aDevam = await api('/api/ogrenci-cevap', { token: a.v.token, soruId: a.v.sorular[2].id, secim: a.v.sorular[2].tur === 'dy' ? 'D' : 'A' }, AB);
    kontrol('Sınavdaki öğrenci (A) yeniden başlatmadan sonra cevap vermeye devam ediyor', aDevam.kod === 200, JSON.stringify(aDevam.v));
    const bTekrar = await api('/api/ogrenci-oturum-baslat', { ogrNo: '9990902', adSoyad: 'Deneme İki' });
    kontrol('Teslim eden öğrenci (B) sınava yeniden giremiyor', bTekrar.kod === 409, JSON.stringify(bTekrar.v).slice(0, 160));

    // Sorular değişirse: yeni sürüm, ama önceki oturumlar tabloda ve B yine giremez, A devam eder
    const yeni = await tanimla({ aktif: true, dySayisi: 3 }, SORULAR.concat([{ id: 'q6', tur: 'dy', metin: 'VLAN yayın alanını böler.', dogruDY: 'D' }]));
    kontrol('Sorular değişince yeni sürüm açıldı', yeni.v.sinavSurumId !== surum1, yeni.v.sinavSurumId);
    const canli2 = await api('/api/online-sonuclar', undefined, HB);
    const nolar2 = (canli2.v.oturumlar || []).map((o) => o.ogrNo).sort().join(',');
    kontrol('Soru değişikliğinden sonra da önceki oturumlar canlı tabloda', nolar2 === '9990901,9990902', nolar2);
    const aDevam2 = await api('/api/ogrenci-cevap', { token: a.v.token, soruId: a.v.sorular[3].id, secim: a.v.sorular[3].tur === 'dy' ? 'D' : 'A' }, AB);
    kontrol('A kendi kağıdıyla devam ediyor', aDevam2.kod === 200, JSON.stringify(aDevam2.v));
    const bTekrar2 = await api('/api/ogrenci-oturum-baslat', { ogrNo: '9990902', adSoyad: 'Deneme İki' });
    kontrol('B soru değişikliğinden sonra da yeniden giremiyor', bTekrar2.kod === 409, JSON.stringify(bTekrar2.v).slice(0, 160));
    const aBitir = await api('/api/ogrenci-sinav-bitir', { token: a.v.token }, AB);
    const paA = await api('/api/ogrenci-delil-paketi?ogrNo=9990901&sinavId=DELIL-VIZE', undefined, HB);
    kontrol('A teslim etti; paketi kendi 5 soruluk kağıdını ve GEÇERLİ mührü gösteriyor', aBitir.kod === 200 && paA.v.paket.kagit.length === 5 && /^GEÇERLİ/.test(paA.v.paket.teslimMuhruDurumu), JSON.stringify([aBitir.v.hata, paA.v.paket && paA.v.paket.kagit.length]));
    const c = await api('/api/ogrenci-oturum-baslat', { ogrNo: '9990903', adSoyad: 'Deneme Üç' });
    kontrol('Yeni giren öğrenci (C) yeni sürümün 6 sorusunu alıyor', c.kod === 200 && c.v.sorular.length === 6, String(c.v.sorular && c.v.sorular.length));

    // ── Masaüstü: düğme, PDF görünümü, doğrulama sayfası (gerçek tarayıcı)
    const ctx = await tarayici.createBrowserContext();
    const s = await ctx.newPage();
    await s.setViewport({ width: 1366, height: 900 });
    s.on('pageerror', (e) => hatalar.push(e.message));
    s.on('dialog', async (d) => { await d.accept(); });
    await s.goto(`${taban}/index.html`, { waitUntil: 'networkidle0' });
    await s.evaluate((tok) => { sessionStorage.setItem('hoca_token', tok); }, hoca.v.token);
    const html = await s.evaluate(async (no) => {
      const y = await fetch(`/api/ogrenci-delil-paketi?ogrNo=${no}&sinavId=DELIL-VIZE`, { headers: { Authorization: `Bearer ${sessionStorage.getItem('hoca_token')}` } });
      return { v: await y.json() };
    }, '9990902');
    // Düğme tıklaması: JSON iner + biçim penceresi açılır
    const indirilen = await s.evaluate(async () => {
      const yakala = [];
      const eski = URL.createObjectURL;
      URL.createObjectURL = (b) => { yakala.push(b); return eski.call(URL, b); };
      const tb = document.getElementById('tablo-online-oturumlar');
      tb.innerHTML = '<tr><td><button type="button" data-indir-ogr-kagit="9990902" data-indir-sinav-id="DELIL-VIZE">x</button></td></tr>';
      tb.querySelector('button').click();
      await new Promise((r) => setTimeout(r, 1500));
      const metin = yakala.length ? await yakala[0].text() : '';
      return { metin, pencere: Boolean(document.getElementById('rapor-bicim-pencere')) };
    });
    let jsonIcerik = null;
    try { jsonIcerik = JSON.parse(indirilen.metin); } catch (_) {}
    kontrol('"Kağıt + Delil" düğmesi mühürlü JSON indirir ve PDF/Word seçimini açar', Boolean(jsonIcerik && jsonIcerik.paket && jsonIcerik.muhur) && indirilen.pencere, indirilen.metin.slice(0, 120));
    const belge = await s.evaluate(() => {
      const w = { html: '' };
      const eskiAc = window.open;
      window.open = () => ({ document: { open() {}, write(h) { w.html += h; }, close() {} }, focus() {}, print() {} });
      document.getElementById('rapor-bicim-pdf').click();
      window.open = eskiAc;
      return w.html;
    });
    kontrol('PDF görünümünde mühür kutusu, Türkiye saati, kağıt tablosu ve doğrulama adresi var', /MÜHÜR/.test(belge) && /Türkiye saati, UTC\+3/.test(belge) && /Öğrencinin kağıdı/.test(belge) && /delil-dogrula/.test(belge) && belge.includes(html.v.paket.kagit[0].metin.slice(0, 20)));
    // Doğrulama sayfası
    const dp = await ctx.newPage();
    dp.on('pageerror', (e) => hatalar.push(e.message));
    await dp.goto(`${taban}/delil-dogrula`, { waitUntil: 'networkidle0' });
    const yol = `${__dirname}/test-artifacts/delil-test.json`;
    fs.mkdirSync(`${__dirname}/test-artifacts`, { recursive: true });
    fs.writeFileSync(yol, JSON.stringify(jsonIcerik));
    const giris = await dp.$('#dosya');
    await giris.uploadFile(yol);
    await dp.waitForFunction(() => document.getElementById('sonuc').className !== '', { timeout: 8000 });
    const sayfa1 = await dp.evaluate(() => ({ c: document.getElementById('sonuc').className, t: document.getElementById('sonuc').textContent }));
    kontrol('Doğrulama sayfası: gerçek dosya "Geçerli" ve teslim mührü saatini gösterir', sayfa1.c === 'gecerli' && /Türkiye saati/.test(sayfa1.t), sayfa1.t.slice(0, 160));
    jsonIcerik.paket.kagit[1].verilen = 'X';
    const yol2 = `${__dirname}/test-artifacts/delil-test-bozuk.json`;
    fs.writeFileSync(yol2, JSON.stringify(jsonIcerik));
    await dp.evaluate(() => { document.getElementById('sonuc').className = ''; });
    await giris.uploadFile(yol2);
    await dp.waitForFunction(() => document.getElementById('sonuc').className !== '', { timeout: 8000 });
    const sayfa2 = await dp.evaluate(() => ({ c: document.getElementById('sonuc').className, t: document.getElementById('sonuc').textContent }));
    kontrol('Doğrulama sayfası: tek harfi değiştirilmiş dosya "Geçersiz"', sayfa2.c === 'gecersiz' && /değiştirilmiş/.test(sayfa2.t), sayfa2.t.slice(0, 160));
    try { fs.unlinkSync(yol); fs.unlinkSync(yol2); } catch (_) {}
    kontrol('Sayfalarda JavaScript hatası yok', hatalar.length === 0, hatalar.join(' | '));
  } catch (e) {
    hata++;
    console.log('  ✗ HATA (beklenmeyen):', e && e.stack ? e.stack : e);
  } finally {
    await tarayici.close();
    server.close();
  }
  console.log(`\nSONUÇ: ${gecen} geçti, ${hata} hata`);
  process.exit(hata ? 1 : 0);
})();
