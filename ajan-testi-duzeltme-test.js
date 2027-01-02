/* ==========================================================================
   AI AJAN CANLI TESTİ DÜZELTMELERİ (01.01.2027) — Chrome + puppeteer-core, 390×844 telefon
   - Telefonda öğrenci formu en üstte (görünmez öğretmen kabuğu yer kaplamaz), yatay taşma yok
   - Şifreden önce öğrenci adı gösterilmez; kod notu e-posta durumuna uygun
   - Boş cevap: ilk basışta uyarı, ikinci basışta boş kaydedilir; son soruda "Teslim Et"
   - Bitiş: fiş üstte, kurallar/"Sınava Başla"/sayaç gizli, oturum bu cihazda kapanır, "Çıkış yap"
   - Teslim edilmiş sınavda yeniden girişte "Teslim edildi", "Sınava Başla" gizli
   - Sunucu: kullanılan kod listeden düşer; istemcinin saydığı ihlal eksikse eklenir; devamda ihlal sayısı gelir
   - Toplu soru: "192.168..." gibi sayıyla başlayan metin bozulmaz
   Çalıştırma: node ajan-testi-duzeltme-test.js
   ========================================================================== */
'use strict';
process.env.SINAV_OGRENCI_HESAP_ZORUNLU = '1';
delete process.env.RESEND_API_KEY;
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const C = require('./guvenlik-ve-veri.js');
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

(async () => {
  console.log('=== AJAN TESTİ DÜZELTMELERİ ===');

  // ── 1) Çekirdek (saf fonksiyonlar) ──
  const sorular = C.metindenSorulariAyikla('1. [DY] [ÖÇ-3] 192.168.1.0/24 ağında 254 adres vardır. (D)\n2. [ÖÇ-1] 10.0.0.1 hangi sınıftır?\nA) A  B) B  C) C  D) D  E) E\nCevap: A', 'd1');
  kontrol('Toplu soru: sayıyla başlayan metin bozulmaz (numara tek kez silinir)',
    sorular.length === 2 && sorular[0].metin.startsWith('192.168.1.0/24') && sorular[1].metin.startsWith('10.0.0.1'), JSON.stringify(sorular.map((q) => q.metin)));
  const ik = C.esitleIstemciIhlalSayisi({ ihlalSayisi: 2 }, 3, Date.now(), 3);
  kontrol('İhlal eşitleme: sunucu 2, öğrenci ekranı 3 → 3 olur ve sınır dolunca kilitlenir', ik.eklenen === 1 && ik.kayit.ihlalSayisi === 3 && ik.kayit.kilitli === true, JSON.stringify(ik));
  const ik2 = C.esitleIstemciIhlalSayisi({ ihlalSayisi: 3 }, 1, Date.now(), 0);
  kontrol('İhlal eşitleme yalnız artırır (öğrenci ekranı düşük sayı bildirse de azalmaz)', ik2.eklenen === 0 && ik2.kayit.ihlalSayisi === 3);
  const ik3 = C.esitleIstemciIhlalSayisi({}, 9999, Date.now(), 0);
  kontrol('İhlal eşitlemede üst sınır 50 (şişirme önlenir)', ik3.kayit.ihlalSayisi === 50);
  const simdi0 = Date.now();
  kontrol('Teslim sebebi: kilitli ihlal kaydı → "ihlal-siniri"', C.belirleTeslimSebebi({ kilitli: true }, { bitisMs: simdi0 + 600000 }, {}, simdi0) === 'ihlal-siniri');
  kontrol('Teslim sebebi: süre bitmiş → "sure-doldu"; ekran 5 sn önde olsa da sayılır', C.belirleTeslimSebebi({}, { bitisMs: simdi0 - 1 }, {}, simdi0) === 'sure-doldu' &&
    C.belirleTeslimSebebi({}, { bitisMs: simdi0 + 5000 }, { sureBittiOtomatik: true }, simdi0) === 'sure-doldu');
  kontrol('Teslim sebebi: süre çok erken "bitti" denirse öğrenci teslimi sayılır', C.belirleTeslimSebebi({}, { bitisMs: simdi0 + 600000 }, { sureBittiOtomatik: true }, simdi0) === 'ogrenci');

  const server = await baslatSunucu(0);
  const taban = `http://127.0.0.1:${server.address().port}`;
  const api = async (yol, govde, ekBaslik = {}) => {
    const y = await fetch(taban + yol, {
      method: govde === undefined ? 'GET' : 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, ekBaslik),
      body: govde === undefined ? undefined : JSON.stringify(govde)
    });
    let v = {};
    try { v = await y.json(); } catch (_) {}
    return { kod: y.status, v };
  };
  const tarayici = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  try {
    const hoca = await api('/api/hoca-giris', { kullaniciAdi: 'hoca', sifre: 'Demo!Hoca2026' });
    const hb = { Authorization: `Bearer ${hoca.v.token}` };
    const kodlar = async () => ((await api('/api/ogrenci-hesap/hoca-liste', undefined, hb)).v.bekleyenKodlar || []);
    const hesapAc = async (ogrNo, sifre) => {
      await api('/api/ogrenci-hesap/kayit-baslat', { ogrNo, eposta: `ogr${ogrNo}@deneme.edu.tr`, telefon: '0555 000 00 00', sifre, sifreTekrar: sifre });
      const k = (await kodlar()).find((x) => x.ogrNo === ogrNo);
      const r = await api('/api/ogrenci-hesap/kayit-onayla', { ogrNo, kod: k ? k.kod : '' });
      return r.v.girisToken;
    };

    // ── 2) Sunucu ──
    const durumA = await api('/api/ogrenci-hesap/durum', { ogrNo: '2023104024' });
    kontrol('Şifreden önce öğrenci adı (baş harf bile) dönmez', durumA.kod === 200 && durumA.v.adMaske === undefined, JSON.stringify(durumA.v));
    const sd = await api('/api/online-sinav-durum');
    kontrol('Sınav durumu tam ekran ayarını bildirir (kurallar ekranı buna göre)', typeof sd.v.tamEkranZorunlu === 'boolean', JSON.stringify(sd.v));

    const gt = await hesapAc('2023104024', 'Ajan.Test2027');
    kontrol('Kullanılan doğrulama kodu öğretmen listesinden düşer', Boolean(gt) && !(await kodlar()).some((x) => x.ogrNo === '2023104024'));
    const bas = await api('/api/ogrenci-oturum-baslat', { ogrNo: '2023104024', adSoyad: 'Mehmet Demir', girisToken: gt });
    const tok = bas.v.token;
    await api('/api/kiosk-log-kaydet', { token: tok, olayTuru: 'IHLAL_SEKME_UYGULAMA', aciklama: 'test' }, { Authorization: `Bearer ${tok}` });
    const devam = await api('/api/ogrenci-oturum-baslat', { ogrNo: '2023104024', adSoyad: 'Mehmet Demir', girisToken: gt });
    kontrol('Kaldığı yerden dönen öğrenci sunucudaki ihlal sayısıyla devam eder', devam.kod === 200 && devam.v.mevcutOturumDevam === true && devam.v.ihlalSayisi === 1, JSON.stringify({ k: devam.kod, i: devam.v.ihlalSayisi }));
    const bit = await api('/api/ogrenci-sinav-bitir', { token: tok, ogrNo: '2023104024', bitisDurumu: 'Tamamlandı', ihlalSayisi: 3 }, { Authorization: `Bearer ${tok}` });
    const liste = await api('/api/online-sonuclar', undefined, hb);
    const satir = (liste.v.oturumlar || []).find((o) => o.ogrNo === '2023104024');
    kontrol('Öğretmen listesindeki ihlal, öğrenci ekranındaki sayıyla aynı (son ihlal teslimle yarışsa da)', bit.kod === 200 && satir && satir.ihlalSayisi === 3, JSON.stringify({ b: bit.kod, s: satir && satir.ihlalSayisi }));

    // ── 3) Öğrenci ekranı (telefon) ──
    const SIFRE = 'Ajan.Test2028';
    const ctx = await tarayici.createBrowserContext();
    const s = await ctx.newPage();
    await s.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    const sayfaHata = [];
    s.on('pageerror', (e) => sayfaHata.push(e.message));
    s.on('dialog', async (d) => { sayfaHata.push(`dialog: ${d.message()}`); await d.dismiss(); });
    const gorunur = (sel) => s.evaluate((q) => { const e = document.querySelector(q); return Boolean(e && e.offsetParent !== null && !e.hidden); }, sel);
    const metin = (sel) => s.evaluate((q) => ((document.querySelector(q) || {}).textContent || '').replace(/\s+/g, ' ').trim(), sel);
    await s.goto(`${taban}/index.html`, { waitUntil: 'networkidle0' });
    await s.evaluate(() => document.getElementById('btn-kiosk-ogrenci-modu').click());
    await bekle(700);
    const yer = await s.evaluate(() => ({
      ust: Math.round(document.getElementById('kiosk-sinav-alani').getBoundingClientRect().top + window.scrollY),
      genislik: document.documentElement.scrollWidth,
      hocaDugme: (() => { const b = document.getElementById('btn-hoca-giris-ac'); return Boolean(b && b.offsetParent !== null); })()
    }));
    kontrol('Telefonda öğrenci ekranı en üstte başlar (üstte boş alan yok)', yer.ust < 80, JSON.stringify(yer));
    kontrol('Telefonda yatay taşma yok', yer.genislik <= 390, JSON.stringify(yer));
    kontrol('Öğrenci ekranında yüzen "Eğitmen" düğmesi görünmez', !yer.hocaDugme);

    await s.type('#kiosk-h-ogr-no', '2023104015');
    await s.click('#btn-kiosk-h-devam');
    await bekle(600);
    const kayitMetni = await metin('#kiosk-h-adim-kayit p');
    kontrol('İlk giriş ekranında ad yok, kodu öğretmenin vereceği yazıyor', !/Zeynep|Z\./.test(kayitMetni) && /öğretmenin/.test(kayitMetni), kayitMetni);
    await s.type('#kiosk-h-eposta', 'ogr2023104015@deneme.edu.tr');
    await s.type('#kiosk-h-telefon', '0555 000 11 22');
    await s.type('#kiosk-h-sifre-1', SIFRE);
    await s.type('#kiosk-h-sifre-2', SIFRE);
    await s.click('#btn-kiosk-h-kod-gonder');
    await bekle(700);
    const k15 = (await kodlar()).find((x) => x.ogrNo === '2023104015');
    await s.type('#kiosk-h-kod', k15 ? k15.kod : '');
    await s.click('#btn-kiosk-h-onayla');
    await bekle(900);
    kontrol('Kurallarda örnek sınavın değeri yerine gerçek kural görünür', !/yükleniyor/.test(await metin('#kiosk-dinamik-ihlal-kurali')), await metin('#kiosk-dinamik-ihlal-kurali'));
    await s.click('#kiosk-okudum-onay');
    await s.click('#btn-kiosk-oturum-baslat');
    await bekle(1500);
    kontrol('Sınav başladı', await gorunur('#kiosk-soru-sahne'), await metin('#kiosk-hata-kutu'));
    kontrol('Tek ihlal etiketi ("İhlal: …")', /^İhlal: 0/.test(await metin('#kiosk-ihlal-sayac')), await metin('#kiosk-ihlal-sayac'));
    kontrol('Süre etiketi yuvarlanmış dakika göstermez', (await metin('#kiosk-sakin-sure-etiket')) === 'Kalan Süre:', await metin('#kiosk-sakin-sure-etiket'));
    kontrol('Sınav sırasında öğretmen geçiş çubuğu gizli', !(await gorunur('#kiosk-ortak-giris-bar')));
    // Paket B: soru metni seçilemez; geri tuşu sınavdan çıkarmaz
    kontrol('Soru metni ve şıklar seçilip kopyalanamaz (user-select: none)', await s.evaluate(() => {
      const e = document.querySelector('#kiosk-soru-icerik label') || document.getElementById('kiosk-soru-icerik');
      const st = getComputedStyle(e);
      return (st.userSelect || st.webkitUserSelect) === 'none';
    }));
    const soruOnce = await metin('#kiosk-soru-sayac');
    await s.evaluate(() => history.back());
    await bekle(500);
    await s.evaluate(() => history.back());
    await bekle(500);
    kontrol('Geri tuşu (2 kez) sınav sayfasından çıkarmaz, aynı soruda kalınır', s.url().includes('/index.html') && (await metin('#kiosk-soru-sayac')) === soruOnce && await gorunur('#btn-kiosk-cevap-kilitle'), `${s.url()} | ${soruOnce} → ${await metin('#kiosk-soru-sayac')}`);
    kontrol('Geri tuşunda öğrenciye "geri gidilemez" bilgisi verilir', /geri gidilemez/.test(await metin('#kiosk-ihlal-uyari-kutusu')));
    // Telefonu yan çevirmek (dikey → yatay → dikey) ekran bölme ihlali sayılmaz
    await s.setViewport({ width: 844, height: 360, isMobile: true, hasTouch: true });
    await bekle(400);
    await s.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await bekle(400);
    kontrol('Telefonu yan çevirmek ihlal sayılmaz', /^İhlal: 0/.test(await metin('#kiosk-ihlal-sayac')) && !(await gorunur('#kiosk-karantina-perdesi')), await metin('#kiosk-ihlal-sayac'));

    // Boş cevap: ilk basış uyarır ve ilerlemez
    const sayac1 = await metin('#kiosk-soru-sayac');
    await s.click('#btn-kiosk-cevap-kilitle');
    await bekle(300);
    const bosDugme = await metin('#btn-kiosk-cevap-kilitle');
    kontrol('Boş cevapta ilk basış ilerlemez, uyarı ve "Boş bırak" düğmesi çıkar',
      (await metin('#kiosk-soru-sayac')) === sayac1 && /Boş bırak/.test(bosDugme) && /işaretlemedin/.test(await metin('#kiosk-ihlal-uyari-kutusu')), `${sayac1} | ${bosDugme}`);
    await s.click('input[name="kiosk-secim"]');
    await bekle(150);
    kontrol('Seçenek işaretlenince uyarı kalkar, düğme normale döner', /Yanıtı Kaydet/.test(await metin('#btn-kiosk-cevap-kilitle')) && !(await gorunur('#kiosk-ihlal-uyari-kutusu')));
    await s.evaluate(() => { document.querySelectorAll('input[name="kiosk-secim"]').forEach((i) => { i.checked = false; }); });
    await s.click('#btn-kiosk-cevap-kilitle');
    await bekle(200);
    await s.click('#btn-kiosk-cevap-kilitle');
    await bekle(900);
    kontrol('İkinci basışta boş kaydedilip sonraki soruya geçilir', /Soru 2 \//.test(await metin('#kiosk-soru-sayac')), await metin('#kiosk-soru-sayac'));

    // Kalan soruları cevapla; son soruda düğme "Teslim Et"
    let sonDugme = '';
    for (let i = 0; i < 30; i++) {
      const m = /Soru (\d+) \/ (\d+)/.exec(await metin('#kiosk-soru-sayac'));
      if (!m || !(await gorunur('#btn-kiosk-cevap-kilitle'))) break;
      if (m[1] === m[2]) sonDugme = await metin('#btn-kiosk-cevap-kilitle');
      await s.click('input[name="kiosk-secim"]');
      await s.click('#btn-kiosk-cevap-kilitle');
      await bekle(700);
    }
    kontrol('Son soruda düğme "Yanıtı Kaydet ve Sınavı Teslim Et"', /Teslim Et/.test(sonDugme), sonDugme);
    await bekle(1500);
    const bitis = await s.evaluate(() => {
      const g = (id) => { const e = document.getElementById(id); return Boolean(e && e.offsetParent !== null && !e.hidden); };
      const kart = document.getElementById('kiosk-bitis-kart');
      return {
        kart: Boolean(kart), kartUst: kart ? Math.round(kart.getBoundingClientRect().top + window.scrollY) : -1, baslik: kart ? kart.querySelector('h3').textContent : '',
        form: g('kiosk-giris-formu'), ustCubuk: g('kiosk-soru-ust-cubuk'), sure: g('kiosk-canli-sure-panel'), basla: g('btn-kiosk-oturum-baslat'),
        oturumKaydi: sessionStorage.getItem('KIOSK_OGR_GIRIS_V1')
      };
    });
    kontrol('Bitişte fiş kartı üstte, yeşil "teslim edildi" başlığı', bitis.kart && bitis.kartUst < 400 && /teslim edildi/.test(bitis.baslik), JSON.stringify(bitis));
    kontrol('Bitişte kurallar/"Sınava Başla"/sayaç ve süre çubuğu gizli', !bitis.form && !bitis.ustCubuk && !bitis.sure && !bitis.basla, JSON.stringify(bitis));
    kontrol('Bitişte öğrenci oturumu bu cihazda kapanır (yenileyen önceki öğrenciyi görmez)', bitis.oturumKaydi === null);
    kontrol('Bitişte başlıktaki süre rozeti (20:00) gizli', !(await gorunur('#kiosk-kalan-sure')));
    kontrol('Teslim fişi ve zincir kodu satıra bölünmez; fiş kutusu karttan taşmaz', await s.evaluate(() => { const kodlar = [...document.querySelectorAll('#kiosk-bitis-kart .kiosk-bitis-fis .fis-kod')]; const f = document.querySelector('#kiosk-bitis-kart .kiosk-bitis-fis').getBoundingClientRect(); const k = document.getElementById('kiosk-bitis-kart').getBoundingClientRect(); return kodlar.length === 2 && kodlar.every((e) => getComputedStyle(e).whiteSpace === 'nowrap' && e.getClientRects().length === 1) && f.right <= k.right + 1 && f.left >= k.left - 1; }));
    await s.click('#btn-kiosk-bitis-cikis');
    await bekle(400);
    kontrol('"Çıkış yap" numara ekranına döner, fiş ekranı temizlenir', await gorunur('#kiosk-h-ogr-no') && !(await gorunur('#kiosk-soru-sahne')));

    // Aynı öğrenci tekrar girer: teslim edilmiş sınav "Teslim edildi", "Sınava Başla" gizli
    await s.type('#kiosk-h-ogr-no', '2023104015');
    await s.click('#btn-kiosk-h-devam');
    await bekle(600);
    const girisMetni = await metin('#kiosk-h-adim-giris p');
    kontrol('Şifre ekranında öğrenci adı gösterilmez', !/Zeynep|Z\./.test(girisMetni), girisMetni);
    await s.click('#btn-kiosk-h-giris');
    await bekle(300);
    kontrol('Boş şifre sunucuya gitmeden uyarılır', /Şifreni yaz/.test(await metin('#kiosk-h-mesaj')), await metin('#kiosk-h-mesaj'));
    await s.type('#kiosk-h-sifre', SIFRE);
    await s.click('#btn-kiosk-h-giris');
    await bekle(900);
    kontrol('Teslim edilen sınav kartta "Teslim edildi"; kurallar ve "Sınava Başla" gizli',
      /Teslim edildi/.test(await metin('#kiosk-ogrenci-sinav-listesi')) && !(await gorunur('#btn-kiosk-oturum-baslat')) && !(await gorunur('#kiosk-uyari-ve-onay-kutusu')),
      await metin('#kiosk-ogrenci-sinav-listesi'));
    kontrol('Öğrenci ekranında JS hatası / uyarı penceresi yok', sayfaHata.length === 0, sayfaHata.join(' | '));
    await ctx.close();

    // ── 4) Sunucu yoğunken öğrenci ekranı (30 öğrenci canlı testi: ham D1_ERROR, takılan soru, sahte fiş) ──
    const SIFRE2 = 'Ajan.Test2029';
    const gt2 = await hesapAc('2023104032', SIFRE2);
    const ctx2 = await tarayici.createBrowserContext();
    const s2 = await ctx2.newPage();
    await s2.evaluateOnNewDocument(() => { window.__istekIsrarBeklemeCarpani = 0.01; });
    await s2.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    const hata2 = [];
    s2.on('pageerror', (e) => hata2.push(e.message));
    s2.on('dialog', async (d) => { hata2.push(`dialog: ${d.message()}`); await d.dismiss(); });
    const metin2 = (sel) => s2.evaluate((q) => ((document.querySelector(q) || {}).textContent || '').replace(/\s+/g, ' ').trim(), sel);
    let yogunCevap = 0;      // ilk N cevap isteğine 503 (D1 yoğun) döner
    let sahte409 = false;    // bir sonraki cevap isteği sunucuya gitmeden 409 ("zaten kayıtlı") alır
    let teslimYanitiKaybolsun = false;
    let sunucuFisi = '';
    await s2.setRequestInterception(true);
    s2.on('request', async (req) => {
      const u = req.url();
      if (req.method() === 'POST' && u.includes('/api/ogrenci-cevap') && yogunCevap > 0) {
        yogunCevap--;
        return req.respond({ status: 503, contentType: 'application/json', body: JSON.stringify({ hata: 'D1_ERROR: D1 DB is overloaded.', yogun: true }) });
      }
      if (req.method() === 'POST' && u.includes('/api/ogrenci-cevap') && sahte409) {
        sahte409 = false;
        // Önce gerçekten kaydet, sonra öğrenciye "zaten kayıtlı" de (önceki denemenin yanıtı kaybolmuş gibi)
        const r = await fetch(u, { method: 'POST', headers: req.headers(), body: req.postData() });
        await r.text();
        return req.respond({ status: 409, contentType: 'application/json', body: JSON.stringify({ hata: 'Kilitlenmiş soruya geri dönülemez ve yanıt değiştirilemez.' }) });
      }
      if (req.method() === 'POST' && u.includes('/api/ogrenci-sinav-bitir') && teslimYanitiKaybolsun) {
        teslimYanitiKaybolsun = false;
        // Teslim sunucuya yazılır ama yanıt yolda kaybolur (öğrenci 503 görür, ekran tekrar dener)
        const r = await fetch(u, { method: 'POST', headers: req.headers(), body: req.postData() });
        const v = await r.json();
        sunucuFisi = v.teslimKodu || '';
        return req.respond({ status: 503, contentType: 'application/json', body: JSON.stringify({ hata: 'Bağlantı koptu', yogun: true }) });
      }
      return req.continue();
    });
    await s2.goto(`${taban}/index.html`, { waitUntil: 'networkidle0' });
    await s2.evaluate(() => document.getElementById('btn-kiosk-ogrenci-modu').click());
    await bekle(500);
    await s2.type('#kiosk-h-ogr-no', '2023104032');
    await s2.click('#btn-kiosk-h-devam');
    await bekle(500);
    await s2.type('#kiosk-h-sifre', SIFRE2);
    await s2.click('#btn-kiosk-h-giris');
    await bekle(800);
    await s2.click('#kiosk-okudum-onay');
    await s2.click('#btn-kiosk-oturum-baslat');
    await bekle(1500);
    kontrol('Yoğunluk senaryosu: sınav başladı', /Soru 1 \//.test(await metin2('#kiosk-soru-sayac')), await metin2('#kiosk-hata-kutu'));
    yogunCevap = 2;
    await s2.click('input[name="kiosk-secim"]');
    await s2.click('#btn-kiosk-cevap-kilitle');
    await bekle(1500);
    kontrol('Sunucu iki kez "yoğun" dese de cevap kendiliğinden kaydedilir ve sonraki soruya geçilir',
      /Soru 2 \//.test(await metin2('#kiosk-soru-sayac')) && yogunCevap === 0, await metin2('#kiosk-soru-sayac'));
    kontrol('Öğrenci ekranında ham veritabanı hatası (D1_ERROR) görünmez', !/D1_ERROR|overloaded/i.test(await metin2('#kiosk-sinav-alani')));
    sahte409 = true;
    await s2.click('input[name="kiosk-secim"]');
    await s2.click('#btn-kiosk-cevap-kilitle');
    await bekle(900);
    kontrol('"Zaten kayıtlı" (409) yanıtında öğrenci o soruda takılmaz, devam eder', /Soru 3 \//.test(await metin2('#kiosk-soru-sayac')), await metin2('#kiosk-soru-sayac') + ' | ' + await metin2('#kiosk-ihlal-uyari-kutusu'));
    for (let i = 0; i < 30; i++) {
      const m = /Soru (\d+) \/ (\d+)/.exec(await metin2('#kiosk-soru-sayac'));
      if (!m) break;
      if (m[1] === m[2]) teslimYanitiKaybolsun = true;
      await s2.click('input[name="kiosk-secim"]');
      await s2.click('#btn-kiosk-cevap-kilitle');
      await bekle(700);
      if (m[1] === m[2]) break;
    }
    await bekle(1500);
    const kart2 = await metin2('#kiosk-bitis-kart');
    kontrol('Teslim yanıtı yolda kaybolsa da öğrenci sunucudaki fişin AYNISINI görür', Boolean(sunucuFisi) && kart2.includes(sunucuFisi), `sunucu=${sunucuFisi} | ekran=${kart2.slice(0, 160)}`);
    const liste2 = await api('/api/online-sonuclar', undefined, hb);
    const satir2 = (liste2.v.oturumlar || []).find((o) => o.ogrNo === '2023104032');
    kontrol('Öğretmen listesindeki fiş öğrencinin gördüğüyle aynı, tüm cevaplar kayıtlı',
      satir2 && satir2.teslimKodu === sunucuFisi && satir2.cevaplanan === satir2.soruSayisi, JSON.stringify(satir2 && [satir2.teslimKodu, satir2.cevaplanan, satir2.soruSayisi]));
    kontrol('Yoğunluk senaryosunda JS hatası / uyarı penceresi yok', hata2.length === 0, hata2.join(' | '));
    void gt2;
    await ctx2.close();

    // 5-7. senaryoların öğrencileri sınıf listesine eklenir (sahte numaralar)
    await api('/api/ogrenci-qr-senkron', { oturumKodu: 'GENEL', ogrenciler: ['2023104033', '2023104034', '2023104035', '2023104036', '2023104037', '2023104038'].map((n) => ({ ogrNo: n, adSoyad: `Ajan Ek ${n.slice(-2)}`, bolum: 'Test' })) }, hb);

    // ── 5) 30 öğrenci 2. tur: teslim edilmiş sınava BAŞKA cihazdan yeniden giriş (9990152) ──
    const ctx3 = await tarayici.createBrowserContext();
    const s3 = await ctx3.newPage();
    await s3.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    const hata3 = [];
    s3.on('pageerror', (e) => hata3.push(e.message));
    const metin3 = (sel) => s3.evaluate((q) => ((document.querySelector(q) || {}).textContent || '').replace(/\s+/g, ' ').trim(), sel);
    const gizli3 = (sel) => s3.evaluate((q) => { const e = document.querySelector(q); return !e || e.hidden || getComputedStyle(e).display === 'none' || e.offsetParent === null; }, sel);
    await s3.goto(`${taban}/index.html`, { waitUntil: 'networkidle0' });
    await s3.evaluate(() => document.getElementById('btn-kiosk-ogrenci-modu').click());
    await bekle(500);
    await s3.type('#kiosk-h-ogr-no', '2023104032');
    await s3.click('#btn-kiosk-h-devam');
    await bekle(500);
    await s3.type('#kiosk-h-sifre', SIFRE2);
    await s3.click('#btn-kiosk-h-giris');
    await bekle(900);
    kontrol('Başka cihazdan yeniden girişte kurallar ve "Sınava Başla" gizli', (await gizli3('#kiosk-uyari-ve-onay-kutusu')) && (await gizli3('#btn-kiosk-oturum-baslat')));
    const liste3 = await metin3('#kiosk-ogrenci-sinav-listesi');
    kontrol('Sınav kartında "Teslim edildi" ve sunucudaki teslim fişi görünür', /Teslim edildi/.test(liste3) && Boolean(sunucuFisi) && liste3.includes(sunucuFisi), liste3.slice(0, 200));
    await s3.reload({ waitUntil: 'networkidle0' });
    await bekle(900);
    kontrol('Sayfa yenilenince de "Sınava Başla" gizli kalır', await gizli3('#btn-kiosk-oturum-baslat'), await metin3('#kiosk-ogrenci-sinav-listesi'));
    const g5 = await api('/api/ogrenci-hesap/giris', { ogrNo: '2023104032', sifre: SIFRE2 });
    kontrol('Giriş yanıtı teslim edilmiş sınavı ve fişini bildirir', Array.isArray(g5.v.tamamlananSinavlar) && g5.v.tamamlananSinavlar.length === 1 && g5.v.tamamlananSinavlar[0].teslimKodu === sunucuFisi, JSON.stringify(g5.v.tamamlananSinavlar));
    await hesapAc('2023104035', 'Ajan.Test2032');
    const g6 = await api('/api/ogrenci-hesap/giris', { ogrNo: '2023104035', sifre: 'Ajan.Test2032' });
    kontrol('Sınava hiç girmemiş öğrenciye boş liste döner', Array.isArray(g6.v.tamamlananSinavlar) && g6.v.tamamlananSinavlar.length === 0, JSON.stringify(g6.v.tamamlananSinavlar));
    kontrol('Yeniden giriş senaryosunda JS hatası yok', hata3.length === 0, hata3.join(' | '));
    await ctx3.close();

    // ── 6) Sunucu ihlal kilidiyle biten sınav kırmızı başlık gösterir (9990147: "İhlal" büyük Türkçe İ) ──
    const SIFRE4 = 'Ajan.Test2030';
    await hesapAc('2023104033', SIFRE4);
    const ctx4 = await tarayici.createBrowserContext();
    const s4 = await ctx4.newPage();
    await s4.evaluateOnNewDocument(() => { window.__istekIsrarBeklemeCarpani = 0.01; });
    await s4.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    const hata4 = [];
    s4.on('pageerror', (e) => hata4.push(e.message));
    s4.on('dialog', async (dl) => { hata4.push(`dialog: ${dl.message()}`); await dl.dismiss(); });
    await s4.setRequestInterception(true);
    let kilitAt = false;
    s4.on('request', (req) => {
      if (kilitAt && req.method() === 'POST' && req.url().includes('/api/ogrenci-cevap')) {
        kilitAt = false;
        return req.respond({ status: 403, contentType: 'application/json', body: JSON.stringify({ hata: 'İhlal sınırı aşıldığı için sınavınız sonlandırıldı. Yeni cevap kabul edilmez.', ihlalKilidi: true, ihlalSayisi: 3 }) });
      }
      return req.continue();
    });
    await s4.goto(`${taban}/index.html`, { waitUntil: 'networkidle0' });
    await s4.evaluate(() => document.getElementById('btn-kiosk-ogrenci-modu').click());
    await bekle(500);
    await s4.type('#kiosk-h-ogr-no', '2023104033');
    await s4.click('#btn-kiosk-h-devam');
    await bekle(500);
    await s4.type('#kiosk-h-sifre', SIFRE4);
    await s4.click('#btn-kiosk-h-giris');
    await bekle(800);
    await s4.click('#kiosk-okudum-onay');
    await s4.click('#btn-kiosk-oturum-baslat');
    await bekle(1500);
    kilitAt = true;
    await s4.click('input[name="kiosk-secim"]');
    await s4.click('#btn-kiosk-cevap-kilitle');
    await bekle(2000);
    const kart4 = await s4.evaluate(() => { const k = document.getElementById('kiosk-bitis-kart'); return k ? { sinif: k.className, metin: k.textContent.replace(/\s+/g, ' ').trim() } : { yok: true, sayac: (document.getElementById('kiosk-soru-sayac') || {}).textContent, hataKutu: (document.getElementById('kiosk-hata-kutu') || {}).textContent, icerik: ((document.getElementById('kiosk-soru-icerik') || {}).textContent || '').slice(0, 200) }; });
    kontrol('Sunucu ihlal kilidiyle biten sınavda kırmızı "⛔ ihlal sınırı" başlığı (yeşil ✅ değil)', Boolean(kart4) && !kart4.yok && /tur-ihlal/.test(kart4.sinif) && /⛔/.test(kart4.metin) && !/✅/.test(kart4.metin), JSON.stringify(kart4).slice(0, 220));
    kontrol('İhlal senaryosunda JS hatası / uyarı penceresi yok', hata4.length === 0, hata4.join(' | '));
    await ctx4.close();

    // ── 7) Öğretmen paneli teslim sebebini ayırt eder (sunucu kendi verisine bakar) ──
    const tan = await api('/api/online-sinav-tanimla', { sinavId: 'AJAN-SEBEP', baslik: 'Sebep Testi', sureDk: 30, aktif: true, maksIhlal: 2 }, hb);
    const gt7 = await hesapAc('2023104034', 'Ajan.Test2031');
    const b7 = await api('/api/ogrenci-oturum-baslat', { ogrNo: '2023104034', adSoyad: 'Sebep Öğrenci', girisToken: gt7 });
    const t7 = b7.v.token;
    for (const tur of ['IHLAL_SEKME_UYGULAMA', 'IHLAL_TAM_EKRAN_CIKIS']) await api('/api/kiosk-log-kaydet', { token: t7, olayTuru: tur, aciklama: 'sebep testi' }, { Authorization: `Bearer ${t7}` });
    const bit7 = await api('/api/ogrenci-sinav-bitir', { token: t7, ogrNo: '2023104034', ihlalSayisi: 2 }, { Authorization: `Bearer ${t7}` });
    const s7 = ((await api('/api/online-sonuclar', undefined, hb)).v.oturumlar || []).find((o) => o.ogrNo === '2023104034');
    kontrol('İhlal sınırında biten sınav panelde "ihlal-siniri" olarak kaydedilir', tan.kod === 200 && bit7.kod === 200 && s7 && s7.teslimSebebi === 'ihlal-siniri' && s7.otomatikTeslim === true, JSON.stringify([tan.kod, bit7.kod, s7 && s7.teslimSebebi]));
    const l7 = ((await api('/api/kiosk-log-indir?sinavId=AJAN-SEBEP', undefined, hb)).v.loglar || []).filter((l) => l.ogrNo === '2023104034');
    kontrol('Öğrencinin delil zinciri GENESIS ile başlar ve tek çizgi', l7.length >= 2 && l7[0].oncekiHash === 'GENESIS-00000000' && l7.every((l, i) => i === 0 || l.oncekiHash === l7[i - 1].olayHash), JSON.stringify(l7.map((l) => [l.olayTuru, String(l.oncekiHash).slice(0, 6)])));

    // ── 8) İhlal uyarısı sade ve kalan hakkı söyler; sunucunun saydığı ihlalde de uyarı çıkar ──
    const tan8 = await api('/api/online-sinav-tanimla', { sinavId: 'AJAN-UYARI', baslik: 'Uyarı Testi', sureDk: 30, aktif: true, maksIhlal: 3 }, hb);
    const ctx8 = await tarayici.createBrowserContext();
    const s8 = await ctx8.newPage();
    await s8.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    const hata8 = [];
    s8.on('pageerror', (e) => hata8.push(e.message));
    s8.on('dialog', async (dl) => { hata8.push(`dialog: ${dl.message()}`); await dl.dismiss(); });
    await s8.setRequestInterception(true);
    let sahteKesinti = false;
    s8.on('request', async (req) => {
      if (sahteKesinti && req.method() === 'POST' && req.url().includes('/api/ogrenci-nabiz')) {
        sahteKesinti = false;
        return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ihlalSayisi: 2, maksIhlal: 3, kilitli: false, kesinti: true, sonIhlalTuru: 'IHLAL_NABIZ_KESINTISI', kalanMs: 600000 }) });
      }
      return req.continue();
    });
    const uyari8 = () => s8.evaluate(() => { const k = document.getElementById('kiosk-ihlal-uyari-kutusu'); return k && !k.hidden ? k.textContent.replace(/\s+/g, ' ').trim() : ''; });
    await s8.goto(`${taban}/index.html`, { waitUntil: 'networkidle0' });
    await s8.evaluate(() => document.getElementById('btn-kiosk-ogrenci-modu').click());
    await bekle(500);
    await s8.type('#kiosk-h-ogr-no', '2023104035');
    await s8.click('#btn-kiosk-h-devam');
    await bekle(500);
    await s8.type('#kiosk-h-sifre', 'Ajan.Test2032');
    await s8.click('#btn-kiosk-h-giris');
    await bekle(800);
    await s8.click('#kiosk-okudum-onay');
    await s8.click('#btn-kiosk-oturum-baslat');
    await bekle(1500);
    const kopyala = () => s8.evaluate(() => document.getElementById('kiosk-soru-icerik').dispatchEvent(new Event('copy', { bubbles: true, cancelable: true })));
    await kopyala();
    await bekle(500);
    const u1 = await uyari8();
    kontrol('1. ihlal uyarısı: ne olduğu + "2 hakkın kaldı; 3. ihlalde sınavın otomatik biter"', tan8.kod === 200 && /^⚠️ 1\. ihlal: kopyalama, yapıştırma ya da sağ tık denedin\. 2 hakkın kaldı; 3\. ihlalde sınavın otomatik biter\.$/.test(u1), u1);
    kontrol('Uyarıda teknik mühür / İngilizce terim yok', !/Mühür|KİOSK|visibilitychange|Fullscreen|#[0-9A-F]{6}/.test(u1), u1);
    sahteKesinti = true;
    await s8.evaluate(() => window.__kioskNabizGonder && window.__kioskNabizGonder());
    for (let i = 0; i < 30 && sahteKesinti; i++) await bekle(1000);
    await bekle(400);
    const u2 = await uyari8();
    const sayac8 = await s8.evaluate(() => (document.getElementById('kiosk-ihlal-sayac') || {}).textContent || '');
    kontrol('Sunucunun saydığı bağlantı kesintisinde de uyarı çıkar (SON UYARI, sayaç 2 / 3)', /^⚠️ SON UYARI — 2\. ihlal: sınav bağlantın 1 dakikadan uzun kesildi\. Bir ihlal daha olursa sınavın otomatik biter\.$/.test(u2) && /2 \/ 3/.test(sayac8), `${u2} | ${sayac8}`);
    const renk8 = await s8.evaluate(() => getComputedStyle(document.getElementById('kiosk-ihlal-uyari-kutusu')).fontWeight);
    kontrol('Son uyarı kalın ve belirgin', Number(renk8) >= 700, renk8);
    await kopyala();
    await bekle(2500);
    const kart8 = await s8.evaluate(() => ((document.getElementById('kiosk-bitis-kart') || {}).textContent || '').replace(/\s+/g, ' ').trim());
    kontrol('3. ihlalde sınav biter, kırmızı ihlal kartı çıkar', /⛔ Sınavın ihlal sınırı aşıldığı için sonlandırıldı/.test(kart8), kart8.slice(0, 120));
    kontrol('Uyarı senaryosunda JS hatası / uyarı penceresi yok', hata8.length === 0, hata8.join(' | '));
    await ctx8.close();

    // ── 9) Telefonda tek çıkış (Ana Ekran) = TEK ihlal: odak kaybı + uygulamadan çıkış + ekran küçülmesi aynı anda gelir ──
    const tan9 = await api('/api/online-sinav-tanimla', { sinavId: 'AJAN-AYRILIS', baslik: 'Ayrılış Testi', sureDk: 30, aktif: true, maksIhlal: 3, tamEkranZorunlu: false }, hb);
    await hesapAc('2023104036', 'Ajan.Test2036');
    const ctx9 = await tarayici.createBrowserContext();
    const s9 = await ctx9.newPage();
    await s9.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    const hata9 = [];
    s9.on('pageerror', (e) => hata9.push(e.message));
    s9.on('dialog', async (dl) => { hata9.push(`dialog: ${dl.message()}`); await dl.dismiss(); });
    await s9.goto(`${taban}/index.html`, { waitUntil: 'networkidle0' });
    await s9.evaluate(() => document.getElementById('btn-kiosk-ogrenci-modu').click());
    await bekle(500);
    await s9.type('#kiosk-h-ogr-no', '2023104036');
    await s9.click('#btn-kiosk-h-devam');
    await bekle(500);
    await s9.type('#kiosk-h-sifre', 'Ajan.Test2036');
    await s9.click('#btn-kiosk-h-giris');
    await bekle(800);
    await s9.click('#kiosk-okudum-onay');
    await s9.click('#btn-kiosk-oturum-baslat');
    await bekle(1500);
    const anaEkran = async () => {
      // Gerçek telefondaki sıra (Android, 01.01.2027 cihaz testi): önce odak kaybı, ~1 sn sonra sayfa gizlenir;
      // öğrenci dışarıda kalır (burada 3,5 sn: 3 sn'lik pencereden uzun); tam ekran çıkışı ancak DÖNÜŞTE bildirilir
      await s9.evaluate(() => window.dispatchEvent(new Event('blur')));
      await bekle(900);
      await s9.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await bekle(3500);
      await s9.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await s9.setViewport({ width: 200, height: 400, isMobile: true, hasTouch: true });
      await bekle(500);
      await s9.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      await bekle(900);
    };
    const durum9 = () => s9.evaluate(() => ({
      sayac: (document.getElementById('kiosk-ihlal-sayac') || {}).textContent || '',
      uyari: (() => { const k = document.getElementById('kiosk-ihlal-uyari-kutusu'); return k && !k.hidden ? k.textContent.replace(/\s+/g, ' ').trim() : ''; })()
    }));
    await anaEkran();
    const d91 = await durum9();
    kontrol('Tek çıkışın üç izi TEK ihlal sayılır, dönüşte gelen iz dahil (sayaç 1 / 3, sınav sürüyor)', tan9.kod === 200 && /1 \/ 3/.test(d91.sayac), JSON.stringify(d91));
    kontrol('Öğrenci 1. ihlal uyarısını görür ("2 hakkın kaldı")', /^⚠️ 1\. ihlal: sınav penceresinden çıktın\. 2 hakkın kaldı; 3\. ihlalde sınavın otomatik biter\.$/.test(d91.uyari), d91.uyari);
    await bekle(1500);
    const l9 = ((await api('/api/kiosk-log-indir?sinavId=AJAN-AYRILIS', undefined, hb)).v.loglar || []).filter((l) => l.ogrNo === '2023104036');
    const ihlalLog9 = l9.filter((l) => /^IHLAL_/.test(l.olayTuru));
    const ekIz9 = l9.filter((l) => l.olayTuru === 'AYRILIS_EK_IZ');
    kontrol('Sunucuya tek ihlal gider; diğer izler delil olarak kalır (AYRILIS_EK_IZ)', ihlalLog9.length === 1 && ekIz9.length >= 1, JSON.stringify(l9.map((l) => l.olayTuru)));
    await bekle(2600);
    await anaEkran();
    const d92 = await durum9();
    kontrol('3 sn sonra yeni bir çıkış ayrı ihlaldir (SON UYARI, 2 / 3)', /2 \/ 3/.test(d92.sayac) && /^⚠️ SON UYARI — 2\. ihlal:/.test(d92.uyari), JSON.stringify(d92));
    kontrol('Ayrılış senaryosunda JS hatası / uyarı penceresi yok', hata9.length === 0, hata9.join(' | '));
    await ctx9.close();

    // ── 10) Sunucu da birleştirir: eski sürümde kalmış telefon üç IHLAL_ kaydını art arda gönderse bile tek sayılır ──
    const gt10 = await hesapAc('2023104037', 'Ajan.Test2037');
    const b10 = await api('/api/ogrenci-oturum-baslat', { ogrNo: '2023104037', adSoyad: 'Eski Sürüm', girisToken: gt10 });
    const t10 = b10.v.token;
    const gonder10 = (tur) => api('/api/kiosk-log-kaydet', { token: t10, olayTuru: tur, aciklama: 'eski sürüm' }, { Authorization: `Bearer ${t10}` });
    const y10 = [];
    for (const tur of ['IHLAL_ODAK_KAYBI', 'IHLAL_SEKME_UYGULAMA', 'IHLAL_TAM_EKRAN_CIKIS']) y10.push((await gonder10(tur)).v.ihlalSayisi);
    kontrol('Sunucu: aynı çıkışın üç IHLAL_ kaydı tek ihlal (1, 1, 1)', JSON.stringify(y10) === '[1,1,1]', JSON.stringify(y10));
    const kopya10 = (await gonder10('IHLAL_KOPYALA_SAG_TIK')).v.ihlalSayisi;
    kontrol('Sunucu: ayrılış dışı ihlal (kopyalama) birleştirilmez, ayrı sayılır', kopya10 === 2, String(kopya10));
    await bekle(3200);
    const sonra10 = (await gonder10('IHLAL_SEKME_UYGULAMA')).v.ihlalSayisi;
    kontrol('Sunucu: 3 sn sonraki çıkış yeni ihlaldir', sonra10 === 3, String(sonra10));

    // ── 11) Kolay kullanım: öğretmen kod şeridi, numara ekranda kalır, şifre gözü ──
    const yetkisiz11 = await api('/api/ogrenci-hesap/bekleyen-kodlar');
    kontrol('Kod şeridi isteği öğretmen oturumu olmadan 401', yetkisiz11.kod === 401, String(yetkisiz11.kod));
    const ctx11 = await tarayici.createBrowserContext();
    const h11 = await ctx11.newPage();
    await h11.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    const hata11 = [];
    h11.on('pageerror', (e) => hata11.push(e.message));
    h11.on('dialog', async (dl) => { await dl.dismiss(); });
    await h11.goto(`${taban}/index.html`, { waitUntil: 'networkidle0' });
    await h11.type('#hoca-giris-kullanici', 'hoca');
    await h11.type('#hoca-giris-sifre', 'Demo!Hoca2026');
    // Göz: şifre görünür olur, tekrar basınca gizlenir
    await h11.click('#hoca-giris-sifre + .sifre-goz-btn');
    const acik11 = await h11.$eval('#hoca-giris-sifre', (e) => e.type);
    await h11.click('#hoca-giris-sifre + .sifre-goz-btn');
    const kapali11 = await h11.$eval('#hoca-giris-sifre', (e) => e.type);
    const gozSayisi = await h11.$$eval('.sifre-goz-btn', (b) => b.length);
    const sifreSayisi = await h11.$$eval('input[data-sifre-goz]', (b) => b.length);
    kontrol('Göz düğmesi şifreyi gösterir / gizler; her şifre kutusunda var', acik11 === 'text' && kapali11 === 'password' && gozSayisi === sifreSayisi && gozSayisi >= 10, `${acik11}/${kapali11} göz=${gozSayisi} kutu=${sifreSayisi}`);
    const etiket11 = await h11.$eval('#hoca-giris-sifre + .sifre-goz-btn', (b) => b.getAttribute('aria-label'));
    kontrol('Göz düğmesinin ekran okuyucu etiketi var', etiket11 === 'Şifreyi göster', etiket11);
    await h11.click('#hoca-giris-sifre + .sifre-goz-btn'); // açık bırak: girişte kendiliğinden gizlenmeli
    await h11.click('#btn-hoca-giris-yap');
    await bekle(1500);
    kontrol('Girişte açık bırakılan şifre kendiliğinden gizlenir', (await h11.$eval('#hoca-giris-sifre', (e) => e.type)) === 'password');
    const s8Sifre = await (async () => { const c = await tarayici.createBrowserContext(); const sp = await c.newPage(); await sp.goto(`${taban}/index.html`, { waitUntil: 'networkidle0' }); await sp.evaluate(() => document.getElementById('btn-kiosk-ogrenci-modu').click()); await bekle(400); await sp.type('#kiosk-h-ogr-no', '2023104035'); await sp.click('#btn-kiosk-h-devam'); await bekle(500); await sp.type('#kiosk-h-sifre', 'Ajan.Test2032'); await sp.click('#kiosk-h-sifre + .sifre-goz-btn'); await sp.click('#btn-kiosk-h-giris'); await bekle(900); const r = await sp.$eval('#kiosk-h-sifre', (e) => ({ tur: e.type, uzunluk: e.value.length })); await c.close(); return r; })();
    kontrol('Öğrenci girişinden sonra şifre gizlenir ve kutu boşaltılır', s8Sifre.tur === 'password' && s8Sifre.uzunluk === 0, JSON.stringify(s8Sifre));
    await h11.evaluate(() => { const k = document.getElementById('btn-modal-hoca-kapat'); const m = document.getElementById('modal-hoca-giris'); if (m && m.style.display !== 'none' && k) k.click(); });
    // Telefonda üst çubuk: az kullanılanlar "⋯" arkasında, hiçbir düğme üst üste binmez
    const gor11 = (id) => h11.evaluate((i) => { const e = document.getElementById(i); return Boolean(e && e.offsetParent !== null && getComputedStyle(e).display !== 'none'); }, id);
    const ekOnce = { ek: await gor11('btn-baglam-ek'), sil: await gor11('btn-aktif-dersi-sil'), donem: await gor11('aktif-donem-sec') };
    await h11.click('#btn-baglam-ek'); await bekle(200);
    const ekSonra = { sil: await gor11('btn-aktif-dersi-sil'), donem: await gor11('aktif-donem-sec'), basit: await gor11('btn-gorunum-modu') };
    const cakisma11 = await h11.evaluate(() => { const r = [...document.querySelectorAll('#sabit-kayit-onay-cubuk .sabit-kayit-ic *')].filter((e) => e.offsetParent && e.matches('button, select, .rozet, .kayit-durum-etiket')).map((e) => e.getBoundingClientRect()); let n = 0; for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) { const a = r[i], c = r[j]; if (a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1) n++; } return n + (document.documentElement.scrollWidth > innerWidth + 1 ? 100 : 0); });
    await h11.click('#btn-baglam-ek');
    kontrol('Telefonda "⋯" az kullanılanları gizler/açar, üst çubukta çakışma yok', ekOnce.ek && !ekOnce.sil && !ekOnce.donem && ekSonra.sil && ekSonra.donem && ekSonra.basit && cakisma11 === 0, JSON.stringify({ ekOnce, ekSonra, cakisma11 }));
    await h11.evaluate(() => { const b = document.getElementById('btn-ornek-dersle-dene'); if (b && b.offsetParent) b.click(); });
    await bekle(1500);
    const oku11 = await h11.evaluate(() => { const a = document.getElementById('btn-telefon-kagit-oku'); const r = a.getBoundingClientRect(); return { gorunur: a.offsetParent !== null && r.height >= 44 && r.right <= innerWidth + 1, href: a.getAttribute('href') }; });
    kontrol('Telefonda "Kağıdı telefonla oku" düğmesi görünür ve seçili sınavın okuyucusunu açar', oku11.gorunur && /^optik-mobil\.html#setup=/.test(oku11.href), JSON.stringify(oku11).slice(0, 160));
    const masaCtx = await tarayici.createBrowserContext(); const masa = await masaCtx.newPage(); await masa.setViewport({ width: 1366, height: 800 });
    await masa.goto(`${taban}/index.html`, { waitUntil: 'networkidle0' });
    const masaGor = await masa.evaluate(() => ({ oku: getComputedStyle(document.getElementById('btn-telefon-kagit-oku')).display, ek: getComputedStyle(document.getElementById('btn-baglam-ek')).display }));
    await masaCtx.close();
    kontrol('Masaüstünde "Kağıdı telefonla oku" ve "⋯" görünmez', masaGor.oku === 'none' && masaGor.ek === 'none', JSON.stringify(masaGor));
    // Öğrenci 2023104038 ilk kayıt kodu istesin → öğretmenin üst şeridinde görünsün
    await api('/api/ogrenci-hesap/kayit-baslat', { ogrNo: '2023104038', eposta: 'ogr2023104038@deneme.edu.tr', telefon: '0555 000 00 38', sifre: 'Ajan.Test2038', sifreTekrar: 'Ajan.Test2038' });
    const kod11 = ((await kodlar()).find((x) => x.ogrNo === '2023104038') || {}).kod;
    await h11.evaluate(() => window.__bekleyenKodSeridiYenile && window.__bekleyenKodSeridiYenile());
    await bekle(800);
    const bant11 = await h11.evaluate(() => { const b = document.getElementById('bant-bekleyen-kodlar'); return { gorunur: Boolean(b && !b.hidden && b.offsetParent !== null), metin: b ? b.textContent.replace(/\s+/g, ' ').trim() : '' }; });
    kontrol('Kod bekleyen öğrenci öğretmenin üst şeridinde görünür (numara + kod)', Boolean(kod11) && bant11.gorunur && bant11.metin.includes('2023104038') && bant11.metin.includes(kod11) && /ilk giriş/.test(bant11.metin), JSON.stringify(bant11));
    const kendiliginden11 = await h11.evaluate(() => typeof window.__bekleyenKodSeridiYenile === 'function');
    kontrol('Şerit kendiliğinden yenilenir (Yenile düğmesi gerekmez)', kendiliginden11);
    // Aynı cihazda öğrenci ekranı açılırsa şerit gizlenir (kod öğrenciye görünmez)
    await h11.evaluate(() => document.getElementById('btn-kiosk-ogrenci-modu').click());
    await bekle(600);
    const ogrBant11 = await h11.evaluate(() => { const b = document.getElementById('bant-bekleyen-kodlar'); return Boolean(b && b.offsetParent !== null && !b.hidden); });
    const ogrMetin11 = await h11.evaluate((k) => document.body.innerText.includes(k), kod11 || 'YOK');
    kontrol('Öğrenci ekranında şerit ve kod görünmez', !ogrBant11 && !ogrMetin11, `bant=${ogrBant11} kodSayfada=${ogrMetin11}`);
    // Numara ekranda kalır, kilitlenir; "Değiştir" ile düzenlenir
    await h11.type('#kiosk-h-ogr-no', '2023104038');
    await h11.click('#btn-kiosk-h-devam');
    await bekle(700);
    const no11 = await h11.evaluate(() => { const n = document.getElementById('kiosk-h-ogr-no'); const g = (id) => { const e = document.getElementById(id); return Boolean(e && !e.hidden && e.offsetParent !== null); }; return { gorunur: g('kiosk-h-ogr-no'), kilitli: n.readOnly, deger: n.value, devam: g('btn-kiosk-h-devam'), degistir: g('btn-kiosk-h-numara-degistir'), kayit: g('kiosk-h-adim-kayit') || g('kiosk-h-adim-kod') }; });
    kontrol('Sonraki adımda numara görünür ve kilitli; "Değiştir" var, "Devam" yok', no11.gorunur && no11.kilitli && no11.deger === '2023104038' && !no11.devam && no11.degistir && no11.kayit, JSON.stringify(no11));
    await h11.click('#btn-kiosk-h-numara-degistir');
    await bekle(300);
    const no11b = await h11.evaluate(() => { const g = (id) => { const e = document.getElementById(id); return Boolean(e && !e.hidden && e.offsetParent !== null); }; return { kilitli: document.getElementById('kiosk-h-ogr-no').readOnly, devam: g('btn-kiosk-h-devam'), sonraki: g('kiosk-h-adim-kayit') || g('kiosk-h-adim-kod') || g('kiosk-h-adim-giris') }; });
    kontrol('"Değiştir" numarayı yeniden yazılabilir yapar, sonraki adım kapanır', !no11b.kilitli && no11b.devam && !no11b.sonraki, JSON.stringify(no11b));
    kontrol('Kolay kullanım senaryosunda JS hatası yok', hata11.length === 0, hata11.join(' | '));
    await ctx11.close();

    // ── 12) Sınav bilgileri doğru: eksik soru uyarısı, öğrencide gerçek soru sayısı/ders adı, delil paneli sunucudan ──
    const ctx12 = await tarayici.createBrowserContext();
    const h12 = await ctx12.newPage();
    await h12.setViewport({ width: 1366, height: 860 });
    const hata12 = [];
    h12.on('pageerror', (e) => hata12.push(e.message));
    h12.on('dialog', async (dl) => { await dl.accept(); });
    await h12.goto(`${taban}/index.html`, { waitUntil: 'networkidle0' });
    await h12.type('#hoca-giris-kullanici', 'hoca');
    await h12.type('#hoca-giris-sifre', 'Demo!Hoca2026');
    await h12.click('#btn-hoca-giris-yap');
    await bekle(1500);
    await h12.evaluate(() => { const k = document.getElementById('btn-modal-hoca-kapat'); const m = document.getElementById('modal-hoca-giris'); if (m && m.style.display !== 'none' && k) k.click(); });
    await h12.evaluate(() => { const b = document.getElementById('btn-ornek-dersle-dene'); if (b && b.offsetParent) b.click(); });
    await bekle(1500);
    await h12.evaluate(() => document.querySelector('.sekme-btn[data-sekme="sekme-online"]').click());
    await bekle(2000);
    const sunucuLog12 = (await api('/api/kiosk-log-indir?format=json&sinavId=TUMU', undefined, hb)).v.loglar || [];
    const sunucuIhlal12 = sunucuLog12.filter((l) => /^IHLAL_/.test(l.olayTuru)).length;
    const rozet12 = await h12.$eval('#rozet-delil-log-sayisi', (e) => e.textContent.trim());
    kontrol('Delil paneli öğrenci cihazlarından gelen sunucu kayıtlarını sayar (0 Log değil)', sunucuIhlal12 > 0 && rozet12 === `${sunucuLog12.length} Log (${sunucuIhlal12} İhlal)`, `${rozet12} · sunucu ${sunucuLog12.length}/${sunucuIhlal12}`);
    // TXT indirme de sunucu kayıtlarını içerir
    await h12.evaluate(() => { window.__indirilen = []; const eskiUrl = URL.createObjectURL; URL.createObjectURL = function (b) { if (b && b.text) window.__indirilen.push(b.text()); return eskiUrl.call(URL, b); }; const eski = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) return; return eski.call(this); }; });
    await h12.evaluate(() => document.getElementById('btn-delil-log-txt-indir').click());
    await bekle(1200);
    const txt12 = await h12.evaluate(async () => (await Promise.all(window.__indirilen)).join('\n'));
    const ihlalliNo12 = (sunucuLog12.find((l) => /^IHLAL_/.test(l.olayTuru)) || {}).ogrNo || 'YOK';
    kontrol('İndirilen resmi delil raporu sunucu kayıtlarını içerir', txt12.includes(ihlalliNo12), `uzunluk=${txt12.length} aranan=${ihlalliNo12}`);
    // Bankada olmayandan fazla D/Y iste → uyarı + listede gerçek sayı
    const yaz12 = async (id, deger) => h12.evaluate((i, v) => { const e = document.getElementById(i); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, id, deger);
    await yaz12('online-sinav-kodu', 'AJAN-EKSIK');
    await yaz12('online-sinav-baslik', 'Eksik Soru Testi');
    await yaz12('online-dy-sayisi', '30');
    await yaz12('online-test-sayisi', '5');
    await h12.evaluate(() => document.getElementById('btn-online-baslat').click());
    await bekle(2500);
    const sd12 = (await api('/api/online-sinav-durum')).v;
    const bilgi12 = await h12.$eval('#etiket-online-tanim-bilgi', (e) => e.textContent);
    const satir12 = await h12.evaluate(() => { const r = [...document.querySelectorAll('#tablo-tanimli-online-sinavlar tr')].find((t) => t.textContent.includes('AJAN-EKSIK')); return r ? r.textContent.replace(/\s+/g, ' ') : ''; });
    kontrol('Bankada yeterli soru yoksa öğretmen açık uyarı görür', sd12.sinavId === 'AJAN-EKSIK' && /Bankada yeterli soru yok/.test(bilgi12) && /30 D\/Y istendi/.test(bilgi12) && bilgi12.includes(`${sd12.soruSayisi} soruyla`), `${bilgi12} · sunucu=${sd12.soruSayisi}`);
    kontrol('Sınav listesinde gerçek soru sayısı ve "istendi" notu', satir12.includes(`${sd12.soruSayisi} Soru`) && /35 istendi/.test(satir12), satir12);
    kontrol('Eksik soru senaryosunda JS hatası yok', hata12.length === 0, hata12.join(' | '));
    await ctx12.close();
    // Öğrenci cihazı: formun hazır değerleri (10+10, GENEL) değil, sunucunun bilgisi
    const ctx12b = await tarayici.createBrowserContext();
    const o12 = await ctx12b.newPage();
    await o12.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await o12.goto(`${taban}/index.html`, { waitUntil: 'networkidle0' });
    await o12.evaluate(() => document.getElementById('btn-kiosk-ogrenci-modu').click());
    await bekle(400);
    await o12.type('#kiosk-h-ogr-no', '2023104035');
    await o12.click('#btn-kiosk-h-devam');
    await bekle(500);
    await o12.type('#kiosk-h-sifre', 'Ajan.Test2032');
    await o12.click('#btn-kiosk-h-giris');
    await bekle(1800);
    const kart12 = await o12.evaluate(() => { const k = document.getElementById('kiosk-ogrenci-sinav-listesi'); return k ? k.textContent.replace(/\s+/g, ' ') : ''; });
    await ctx12b.close();
    kontrol('Öğrenci kartında sunucunun gerçek soru sayısı var, hazır 10+10 yok', kart12.includes(`Soru: ${sd12.soruSayisi}`) && !/10 DY, 10 Test/.test(kart12), kart12.slice(0, 240));
    kontrol('Öğrenci kartında "GENEL — Genel Ders" yerine dersin adı', !kart12.includes('Genel Ders') && (!sd12.dersAd || kart12.includes(sd12.dersAd)), `dersAd=${sd12.dersAd} · ${kart12.slice(0, 160)}`);
  } catch (e) {
    kontrol('Test akışı hatasız tamamlanır', false, e && e.stack);
  } finally {
    await tarayici.close();
    server.close();
  }
  console.log(`\nSONUÇ: ${gecen} geçti, ${hata} hata`);
  process.exit(hata ? 1 : 0);
})();
