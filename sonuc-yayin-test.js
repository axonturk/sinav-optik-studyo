/* ==========================================================================
   ÖĞRENCİ SONUCU YAYIN TESTİ (sunucu + öğrenci ekranı)
   - Öğretmen açmadan sonuç görünmez; yalnız öğretmen açar / geri alır (401 korumaları).
   - Öğrenci yalnız KENDİ sonucunu görür (giriş anahtarı numaraya bağlı); kopya şüphesi alanı hiç yoktur.
   - Soru soru kendi işareti / doğru cevap / iptal açıklaması; itiraz öğretmene düşer, sınırlıdır.
   - Öğrenci ekranında "Sonuçlarım": puan, D/Y/B ve işaret balonları; itiraz düğmesi.
   Çalıştırma: node sonuc-yayin-test.js
   ========================================================================== */
'use strict';
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const { baslatSunucu } = require('./server.js');

const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe']
  .find((p) => fs.existsSync(p));
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
let gecen = 0;
let hata = 0;
function kontrol(ad, kosul, detay = '') {
  if (kosul) gecen++; else hata++;
  console.log(`  ${kosul ? '✓' : '✗ HATA'} ${ad}${detay && (!kosul || process.env.AYRINTI) ? ` — ${detay}` : ''}`);
}
const SIFRE = 'Ilk.Sifre2026';

(async () => {
  console.log('=== ÖĞRENCİ SONUCU YAYIN TESTİ ===');
  const server = await baslatSunucu(0);
  const taban = `http://127.0.0.1:${server.address().port}`;
  const api = async (yol, govde, ekBaslik = {}) => {
    const y = await fetch(taban + yol, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, ekBaslik), body: JSON.stringify(govde || {}) });
    let v = {};
    try { v = await y.json(); } catch (_) {}
    return { kod: y.status, v };
  };
  const tarayici = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  try {
    const hoca = await api('/api/hoca-giris', { kullaniciAdi: 'hoca', sifre: 'Demo!Hoca2026' });
    const HB = { Authorization: `Bearer ${hoca.v.token}` };
    const soru = (no, verilen, dogru, durum) => ({ no, verilen, dogru, durum });
    const sonuclar = [
      { ogrNo: '2023104015', adSoyad: 'Zeynep Kaya', puan: 85, dogru: 3, yanlis: 1, bos: 0, sorular: [soru('1', 'A', 'A', 'dogru'), soru('2', 'C', 'B', 'yanlis'), soru('3', 'D', 'D', 'dogru'), soru('4', 'E', 'C', 'iptal')], kopyaSuphesi: 'YUKSEK' },
      { ogrNo: '2023104024', adSoyad: 'Mehmet Demir', puan: 40, dogru: 1, yanlis: 3, bos: 0, sorular: [soru('1', 'B', 'A', 'yanlis')] },
      { ogrNo: 'BEKLEYEN-01 (??5)', adSoyad: 'Bilinmeyen', puan: 10, sorular: [] }
    ];
    const izinsiz = await api('/api/sonuc-yayinla', { sinavId: 'KS-T1', sonuclar });
    kontrol('Öğretmen oturumu olmadan sonuç açılamaz (401)', izinsiz.kod === 401);
    const yay = await api('/api/sonuc-yayinla', { sinavId: 'KS-T1', sinavAdi: 'Ağ Vize', dersAdi: '74161101 Ağ', kurallarNotu: 'İptal: TEST-4', sonuclar }, HB);
    kontrol('Öğretmen sonucu açar; numarası kesinleşmemiş (BEKLEYEN) kağıt açılmaz', yay.kod === 200 && yay.v.yayinlanan === 2, JSON.stringify(yay.v));

    // Öğrenci hesabı (sunucunun varsayılan sınıf listesindeki numara)
    const sonKod = async (ogrNo) => {
      const r = await fetch(`${taban}/api/ogrenci-hesap/hoca-liste`, { headers: HB }).then((x) => x.json()).catch(() => ({}));
      const k = (r.bekleyenKodlar || []).find((x) => x.ogrNo === ogrNo);
      return k ? k.kod : '';
    };
    await api('/api/ogrenci-hesap/kayit-baslat', { ogrNo: '2023104015', eposta: 'z@ogrenci.edu.tr', telefon: '05321112233', sifre: SIFRE, sifreTekrar: SIFRE });
    const onay = await api('/api/ogrenci-hesap/kayit-onayla', { ogrNo: '2023104015', kod: await sonKod('2023104015') });
    const giris = await api('/api/ogrenci-hesap/giris', { ogrNo: '2023104015', sifre: SIFRE });
    const TOK = giris.v.girisToken;
    kontrol('Öğrenci hesabı açılır ve giriş anahtarı alınır', onay.kod === 200 && Boolean(TOK), `${onay.kod} ${giris.kod}`);

    const yanlisTok = await api('/api/ogrenci/sonuclarim', { ogrNo: '2023104015', girisToken: 'x'.repeat(48) });
    const baskaNo = await api('/api/ogrenci/sonuclarim', { ogrNo: '2023104024', girisToken: TOK });
    kontrol('Giriş anahtarı olmadan ya da başkasının numarasıyla sonuç görülemez (401)', yanlisTok.kod === 401 && baskaNo.kod === 401, `${yanlisTok.kod}/${baskaNo.kod}`);
    const benim = await api('/api/ogrenci/sonuclarim', { ogrNo: '2023104015', girisToken: TOK });
    const s1 = (benim.v.sonuclar || [])[0] || {};
    kontrol('Öğrenci yalnız KENDİ sonucunu görür (1 kayıt, kendi numarası, puan 85, 3D/1Y/0B)', benim.kod === 200 && benim.v.sonuclar.length === 1 && s1.ogrNo === '2023104015' && s1.puan === 85 && s1.dogru === 3 && s1.yanlis === 1, JSON.stringify(benim.v).slice(0, 200));
    kontrol('Varsayılan (seçim yok): soru soru kendi işareti + doğru/yanlış gelir, DOĞRU CEVAP SUNUCUDAN HİÇ GELMEZ; iptal, sınav adı ve kural notu var', s1.gorunum === 'dogruyanlis' && s1.sorular.length === 4 && s1.sorular[1].verilen === 'C' && s1.sorular[1].durum === 'yanlis' && s1.sorular.every((q) => q.dogru === '') && !/"dogru":"[A-E]/.test(JSON.stringify(benim.v)) && s1.sorular[3].durum === 'iptal' && s1.sinavAdi === 'Ağ Vize' && s1.kurallarNotu === 'İptal: TEST-4', JSON.stringify(s1.sorular));
    kontrol('Öğrenciye kalan itiraz hakkı gelir (henüz itiraz yok: 10)', benim.v.kalanItiraz === 10, String(benim.v.kalanItiraz));
    kontrol('Kopya şüphesi (öğretmenin gönderdiği fazladan alan dahil) öğrenciye hiç gitmez', !/kopya|benzerlik|supheli/i.test(JSON.stringify(benim.v)), JSON.stringify(benim.v).slice(0, 160));

    const itirazYok = await api('/api/ogrenci/itiraz', { ogrNo: '2023104015', girisToken: TOK, yayinId: 'yok', soruNo: '2', aciklama: 'B de doğru' });
    const itiraz = await api('/api/ogrenci/itiraz', { ogrNo: '2023104015', girisToken: TOK, yayinId: s1.yayinId, soruNo: '2', aciklama: 'B şıkkı da doğru bence' });
    const liste = await api('/api/itirazlar', {}, HB);
    const listeIzinsiz = await api('/api/itirazlar', {});
    kontrol('İtiraz sonrası kalan hak 9 olarak döner', itiraz.v.kalanItiraz === 9, String(itiraz.v.kalanItiraz));
    kontrol('İtiraz yalnız açık sonuca yapılır; öğretmenin itiraz listesine düşer; liste öğretmene özel', itirazYok.kod === 404 && itiraz.kod === 200 && (liste.v.itirazlar || []).some((x) => x.ogrNo === '2023104015' && x.soruNo === '2' && /B şıkkı/.test(x.aciklama)) && listeIzinsiz.kod === 401, `${itirazYok.kod}/${itiraz.kod}/${JSON.stringify(liste.v).slice(0, 120)}/${listeIzinsiz.kod}`);
    let sinir = 0;
    for (let i = 0; i < 12; i++) { const r = await api('/api/ogrenci/itiraz', { ogrNo: '2023104015', girisToken: TOK, yayinId: s1.yayinId, soruNo: '1', aciklama: `deneme ${i}` }); if (r.kod === 429) sinir++; }
    kontrol('Günlük itiraz sınırı vardır (10)', sinir >= 2, String(sinir));

    // Öğrenci ekranı
    const ctx = await tarayici.createBrowserContext();
    const s = await ctx.newPage();
    await s.setViewport({ width: 390, height: 844 });
    const sayfaHata = [];
    s.on('pageerror', (e) => sayfaHata.push(e.message));
    await s.goto(`${taban}/index.html`, { waitUntil: 'networkidle0' });
    await s.evaluate((t) => sessionStorage.setItem('KIOSK_OGR_GIRIS_V1', JSON.stringify({ ogrNo: '2023104015', adSoyad: 'Zeynep Kaya', girisToken: t })), TOK);
    await s.evaluate(() => document.getElementById('btn-kiosk-ogrenci-modu').click());
    await bekle(800);
    await s.evaluate(() => document.getElementById('btn-kiosk-sonuclarim').click());
    await bekle(800);
    const ekran = await s.evaluate(() => {
      const k = document.getElementById('kiosk-sonuclarim');
      const q = (sel) => (k && k.querySelector(sel)) || null;
      return { gorunur: k && !k.hidden, metin: k ? k.textContent.replace(/\s+/g, ' ') : '', balon: k ? k.querySelectorAll('tbody tr').length : 0, itiraz: k ? k.querySelectorAll('[data-itiraz-yayin]').length : 0,
        puan: q('[data-sonuc-puan]') ? q('[data-sonuc-puan]').textContent : '', dyb: q('[data-sonuc-dyb]') ? q('[data-sonuc-dyb]').textContent.replace(/\s+/g, ' ') : '',
        yesil: k ? [...k.querySelectorAll('tbody span')].filter((e) => /21, 128, 61|15803d/i.test(e.getAttribute('style') || '')).length : -1, kalan: q('[data-kalan-itiraz]') ? q('[data-kalan-itiraz]').getAttribute('data-kalan-itiraz') : '', kapali: k ? k.querySelectorAll('[data-itiraz-yayin][disabled]').length : 0 };
    });
    kontrol('Öğrenci ekranında "Sonuçlarım": büyük puan, renkli D/Y/B, kural notu, soru satırları ve itiraz düğmeleri', ekran.gorunur && ekran.puan === '85' && /3 doğru/.test(ekran.dyb) && /1 yanlış/.test(ekran.dyb) && /0 boş/.test(ekran.dyb) && /İptal: TEST-4/.test(ekran.metin) && ekran.balon === 4 && ekran.itiraz === 4, JSON.stringify(ekran).slice(0, 240));
    kontrol('Günlük itiraz hakkı bitince "0 / 10" yazar ve İtiraz düğmeleri kapanır', ekran.kalan === '0' && /İtiraz hakkın \(bugün\): 0 \/ 10/.test(ekran.metin) && ekran.kapali === 4, JSON.stringify({ kalan: ekran.kalan, kapali: ekran.kapali }));

    kontrol('Ekranda doğru cevap halkası yok, "Doğru cevaplar gösterilmiyor" notu var', /Doğru cevaplar öğretmenin kararıyla gösterilmiyor/.test(ekran.metin) && ekran.yesil === 0, JSON.stringify({ yesil: ekran.yesil }));

    // "Tam": doğru cevap da gelir ve yeşil halkayla görünür
    const yayTam = await api('/api/sonuc-yayinla', { sinavId: 'KS-T1', gorunum: 'tam', sinavAdi: 'Ağ Vize', sonuclar }, HB);
    const tam = ((await api('/api/ogrenci/sonuclarim', { ogrNo: '2023104015', girisToken: TOK })).v.sonuclar || [])[0] || {};
    kontrol('"Tam" seçilince doğru cevap da gelir (2. soru: B)', yayTam.kod === 200 && yayTam.v.gorunum === 'tam' && tam.gorunum === 'tam' && tam.sorular[1].dogru === 'B', JSON.stringify(tam.sorular || []));
    await s.evaluate(() => document.getElementById('btn-kiosk-sonuclarim').click());
    await bekle(800);
    const yesilTam = await s.evaluate(() => [...document.querySelectorAll('#kiosk-sonuclarim tbody span')].filter((e) => /21, 128, 61|15803d/i.test(e.getAttribute('style') || '')).length);
    kontrol('"Tam"da ekranda yeşil doğru cevap halkaları görünür', yesilTam >= 3, String(yesilTam));

    // "Yalnız puan": soru satırı hiç gelmez
    const yayPuan = await api('/api/sonuc-yayinla', { sinavId: 'KS-T1', gorunum: 'puan', sinavAdi: 'Ağ Vize', sonuclar }, HB);
    const puanli = ((await api('/api/ogrenci/sonuclarim', { ogrNo: '2023104015', girisToken: TOK })).v.sonuclar || [])[0] || {};
    kontrol('"Yalnız puan": puan ve sayılar gelir, soru soru hiçbir satır gelmez', yayPuan.kod === 200 && puanli.gorunum === 'puan' && puanli.puan === 85 && puanli.dogru === 3 && Array.isArray(puanli.sorular) && puanli.sorular.length === 0, JSON.stringify(puanli).slice(0, 200));
    await s.evaluate(() => document.getElementById('btn-kiosk-sonuclarim').click());
    await bekle(800);
    const puanEkran = await s.evaluate(() => { const k = document.getElementById('kiosk-sonuclarim'); return { not: Boolean(k.querySelector('[data-sonuc-yalniz-puan]')), satir: k.querySelectorAll('tbody tr').length, puan: (k.querySelector('[data-sonuc-puan]') || {}).textContent }; });
    kontrol('"Yalnız puan" ekranı: puan görünür, tablo yok, açıklama notu var', puanEkran.not && puanEkran.satir === 0 && puanEkran.puan === '85', JSON.stringify(puanEkran));
    const bilinmeyen = await api('/api/sonuc-yayinla', { sinavId: 'KS-T1', gorunum: 'herseyi-goster', sinavAdi: 'Ağ Vize', sonuclar }, HB);
    kontrol('Bilinmeyen seçim güvenli tarafa düşer (doğru cevap gizli)', bilinmeyen.v.gorunum === 'dogruyanlis');

    // Geri al
    const geri = await api('/api/sonuc-yayinla', { sinavId: 'KS-T1', geriAl: true }, HB);
    const sonra = await api('/api/ogrenci/sonuclarim', { ogrNo: '2023104015', girisToken: TOK });
    kontrol('Öğretmen "Geri al" deyince sonuç öğrenciden kalkar', geri.kod === 200 && sonra.v.sonuclar.length === 0, JSON.stringify(sonra.v));
    kontrol('Öğrenci ekranında JS hatası yok', sayfaHata.length === 0, sayfaHata.join(' | '));
    await ctx.close();
  } catch (err) {
    hata++;
    console.log('  ✗ HATA beklenmeyen:', err.stack || err.message);
  } finally {
    await tarayici.close();
    server.close();
  }
  console.log(`\n=== ${gecen} KONTROL GEÇTİ · ${hata} HATA ===`);
  process.exit(hata ? 1 : 0);
})();
