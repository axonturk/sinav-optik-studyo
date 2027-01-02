/* ==========================================================================
   HIZLI SINAV PANELİ TESTİ (telefon ekranı, 394 px)
   Online Sınav sekmesinin başındaki kart: hazır sınavı "Şimdi başlat" / "Saat kur" / "Durdur".
   - Durum her zaman sunucudan okunur; onay penceresi vazgeçilince hiçbir şey değişmez
   - Şimdi başlat → sunucu açık; öğrenci girer, panel "sınavda" sayar
   - Durdur → yeni cevap alınmaz; yeniden başlatınca aynı sürüm, öğrenci devam eder
   - Saat kur → sunucuda kurulu ama öğrenci saatinden önce giremez; öğrenci kartında "⏰ … başlar"
   - Hatalı saat (bitiş < başlangıç) açıkça uyarılır
   Öğrenci adları/numaraları örnek (demo) veridir.
   Çalıştırma: node hizli-panel-test.js
   ========================================================================== */
'use strict';
process.env.SINAV_OGRENCI_HESAP_ZORUNLU = '0';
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
const hpTarihTR = (t) => t.split('-').reverse().join('.');
const trParca = (ms) => { const d = new Date(ms + 3 * 3600000); const i = (n) => String(n).padStart(2, '0'); return { tarih: `${d.getUTCFullYear()}-${i(d.getUTCMonth() + 1)}-${i(d.getUTCDate())}`, saat: `${i(d.getUTCHours())}:${i(d.getUTCMinutes())}` }; };

(async () => {
  console.log('=== HIZLI SINAV PANELİ TESTİ ===');
  const server = await baslatSunucu(0);
  const taban = `http://127.0.0.1:${server.address().port}`;
  const api = async (yol, govde, baslik = {}) => {
    const r = await fetch(taban + yol, { method: govde === undefined ? 'GET' : 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, baslik), body: govde === undefined ? undefined : JSON.stringify(govde) });
    return { kod: r.status, v: await r.json().catch(() => ({})) };
  };
  const tarayici = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  const hatalar = [];
  try {
    const s = await tarayici.newPage();
    await s.setViewport({ width: 394, height: 800, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    s.on('pageerror', (e) => hatalar.push(e.message));
    let onayCevabi = true;
    const onaylar = [];
    s.on('dialog', async (d) => { onaylar.push(d.message()); if (d.type() === 'confirm') { if (onayCevabi) await d.accept(); else await d.dismiss(); } else await d.accept(); });
    await s.goto(`${taban}/index.html`, { waitUntil: 'networkidle0' });
    await s.evaluate(() => {
      const ac = document.getElementById('btn-hoca-giris-ac'); if (ac) ac.click();
      const u = document.getElementById('hoca-giris-kullanici'); const p = document.getElementById('hoca-giris-sifre');
      if (u) u.value = 'hoca'; if (p) p.value = 'Demo!Hoca2026';
      const b = document.getElementById('btn-hoca-giris-yap'); if (b) b.click();
    });
    await bekle(500);
    await s.evaluate(() => { const k = document.getElementById('btn-modal-hoca-kapat'); if (k) k.click(); });
    await s.evaluate(() => document.querySelector('[data-sekme="sekme-online"]').click());
    await bekle(400);
    // Tanımlı sınav yoksa masaüstündeki gibi bir tane kaydet (bilgisayarda hazırlanmış sınavın yerine)
    if ((await s.$eval('#rozet-tanimli-online-sayisi', (e) => e.textContent.trim())) === '0 Sınav') {
      await s.evaluate(() => { document.getElementById('online-sinav-baslik').value = 'Hızlı Panel Vize'; document.getElementById('online-sinav-kodu').value = 'HIZLI-VIZE'; document.getElementById('online-sure-dk').value = '30'; document.getElementById('btn-online-tanimla-kaydet').click(); });
      await bekle(500);
    }
    const panel = () => s.evaluate(() => {
      const m = (id) => ((document.getElementById(id) || {}).textContent || '').replace(/\s+/g, ' ').trim();
      const b = document.getElementById('hp-ana-dugme');
      const k = document.getElementById('hizli-sinav-paneli').getBoundingClientRect();
      return {
        rozet: m('hp-sunucu-rozet'), dugme: b.textContent.trim(), pasif: b.disabled, bilgi: m('hp-sinav-bilgi'), mesaj: m('hp-mesaj'),
        secim: document.getElementById('hp-sinav-sec').value, secenek: document.getElementById('hp-sinav-sec').options.length,
        saatGorunur: !document.getElementById('hp-saat-alani').hidden, canliGorunur: !document.getElementById('hp-canli').hidden,
        sinavda: m('hp-sayi-sinavda'), teslim: m('hp-sayi-teslim'), ustte: k.top < 400, dugmeYuk: Math.round(b.getBoundingClientRect().height),
        tasma: document.documentElement.scrollWidth > innerWidth, ilkKart: (() => { const sek = document.getElementById('sekme-online'); return sek.firstElementChild === document.getElementById('hizli-sinav-paneli'); })(), top: Math.round(k.top)
      };
    });
    const bekleDurum = async (kosul) => { let d; for (let i = 0; i < 30; i++) { d = await panel(); if (kosul(d)) return d; await bekle(200); } return d; };
    await s.evaluate(() => window.scrollTo(0, 0));
    let d = await bekleDurum((x) => /Sınav açık/.test(x.rozet));
    kontrol('Panel Online Sınav sekmesinin en üstünde, telefonda taşma yok, ana düğme büyük (≥ 48 px)', d.ilkKart && !d.tasma && d.dugmeYuk >= 48, JSON.stringify(d));
    kontrol('Başka sınav açıkken: düğme "Şimdi başlat", panel o sınavın kapanacağını açıkça yazar', /Sınav açık/.test(d.rozet) && /Şimdi başlat/.test(d.dugme) && d.secim && !d.pasif && /açık\. Bu sınavı başlatırsanız o sınav kapanır/.test(d.bilgi), JSON.stringify(d));
    kontrol('Seçili sınavın özeti görünür (soru sayısı, süre, ihlal sınırı)', /soru/.test(d.bilgi) && /dk/.test(d.bilgi) && /ihlal sınırı/.test(d.bilgi), d.bilgi);
    const sinavId = d.secim;

    // Vazgeçilen onay: hiçbir şey değişmez
    onayCevabi = false;
    await s.click('#hp-ana-dugme');
    await bekle(600);
    const vaz = await api('/api/online-sinav-durum');
    kontrol('Onay penceresinde vazgeçilirse hiçbir şey değişmez (önceki sınav açık kalır)', vaz.v.aktif === true && vaz.v.sinavId !== sinavId && /kapanacak/.test(onaylar[onaylar.length - 1] || '') && /başlatılsın mı/.test(onaylar[onaylar.length - 1] || ''), JSON.stringify([vaz.v.aktif, vaz.v.sinavId, onaylar.slice(-1)]));
    onayCevabi = true;

    // Şimdi başlat
    await s.click('#hp-ana-dugme');
    d = await bekleDurum((x) => /durdur/i.test(x.dugme));
    const acik = await api('/api/online-sinav-durum');
    const bitisMs = Date.parse(`${acik.v.bitis}:00+03:00`);
    kontrol('"Şimdi başlat" → sunucuda açık; düğme "Sınavı durdur", başarı mesajı', acik.v.aktif === true && acik.v.sinavId === sinavId && /durdur/i.test(d.dugme) && /açıldı/.test(d.mesaj), JSON.stringify([acik.v.aktif, acik.v.sinavId, d]));
    kontrol('Onay penceresi giriş saatini ve süreyi Türkiye saatiyle söyler', /Türkiye saati/.test(onaylar[onaylar.length - 1]) && /Süre: \d+ dk/.test(onaylar[onaylar.length - 1]), onaylar[onaylar.length - 1]);
    kontrol('Giriş aralığı en az 60 dk açık (Türkiye saatiyle hesaplandı)', bitisMs - Date.now() > 55 * 60000 && bitisMs - Date.now() < 65 * 60000 + 60 * 60000, `${acik.v.baslangic} – ${acik.v.bitis}`);
    kontrol('Panel rozetinde "Sınav açık" ve giriş aralığı', /Sınav açık/.test(d.rozet) && /Giriş aralığı/.test(d.bilgi), JSON.stringify(d));
    const surum1 = acik.v.sinavSurumId;

    // Öğrenci girer → panel sayar
    const ot = await api('/api/ogrenci-oturum-baslat', { ogrNo: '2023104015', adSoyad: 'Zeynep Kaya' });
    kontrol('Öğrenci açık sınava girer', ot.kod === 200, JSON.stringify(ot.v).slice(0, 160));
    const TB = { Authorization: `Bearer ${ot.v.token}` };
    await api('/api/ogrenci-cevap', { token: ot.v.token, soruId: ot.v.sorular[0].id, secim: ot.v.sorular[0].tur === 'dy' ? 'D' : 'A' }, TB);
    await s.evaluate(() => document.querySelector('[data-sekme="sekme-online"]').click());
    d = await bekleDurum((x) => x.canliGorunur && x.sinavda === '1');
    kontrol('Panel canlı sayı gösterir: 1 sınavda, 0 teslim', d.canliGorunur && d.sinavda === '1' && d.teslim === '0', JSON.stringify(d));

    // Durdur
    await s.click('#hp-ana-dugme');
    d = await bekleDurum((x) => /Şimdi başlat/.test(x.dugme));
    const dur = await api('/api/online-sinav-durum');
    kontrol('"Sınavı durdur" → sunucuda kapalı; mesaj cevapların korunduğunu söyler', dur.v.aktif === false && /durduruldu/.test(d.mesaj) && /korunur/.test(onaylar[onaylar.length - 1]), JSON.stringify([dur.v.aktif, d.mesaj]));
    const cevapDur = await api('/api/ogrenci-cevap', { token: ot.v.token, soruId: ot.v.sorular[1].id, secim: ot.v.sorular[1].tur === 'dy' ? 'D' : 'A' }, TB);
    kontrol('Durdurulmuşken yeni cevap alınmaz', cevapDur.kod === 403, String(cevapDur.kod));

    // Yeniden başlat → aynı sürüm, öğrenci devam eder
    await s.click('#hp-ana-dugme');
    d = await bekleDurum((x) => /durdur/i.test(x.dugme));
    const yeniden = await api('/api/online-sinav-durum');
    const cevapDevam = await api('/api/ogrenci-cevap', { token: ot.v.token, soruId: ot.v.sorular[1].id, secim: ot.v.sorular[1].tur === 'dy' ? 'D' : 'A' }, TB);
    kontrol('Yeniden başlatınca aynı sürüm; öğrenci kaldığı yerden cevap verir', yeniden.v.sinavSurumId === surum1 && cevapDevam.kod === 200, JSON.stringify([surum1, yeniden.v.sinavSurumId, cevapDevam.kod]));
    await s.click('#hp-ana-dugme');
    await bekleDurum((x) => /Şimdi başlat/.test(x.dugme));

    // Saat kur: hatalı saat
    await s.evaluate(() => { const r = document.querySelector('input[name="hp-mod"][value="saatli"]'); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); });
    d = await panel();
    kontrol('"Saat kur" seçilince tarih/başlangıç/bitiş alanları açılır, dolu gelir; düğme "Saati kur ve aç"', d.saatGorunur && /Saati kur/.test(d.dugme) && await s.evaluate(() => Boolean(document.getElementById('hp-tarih').value && document.getElementById('hp-bas-saat').value && document.getElementById('hp-bit-saat').value)), JSON.stringify(d));
    const ileri = Date.now() + 2 * 3600000;
    const P = trParca(ileri);
    const Pb = trParca(ileri - 3600000);
    await s.evaluate((t, b, e) => { document.getElementById('hp-tarih').value = t; document.getElementById('hp-bas-saat').value = b; document.getElementById('hp-bit-saat').value = e; }, P.tarih, P.saat, Pb.saat);
    const onaySayisi = onaylar.length;
    await s.click('#hp-ana-dugme');
    await bekle(400);
    d = await panel();
    kontrol('Bitiş başlangıçtan önceyse açık uyarı; onay sorulmaz, sınav açılmaz', /Bitiş saati başlangıç/.test(d.mesaj) && onaylar.length === onaySayisi && (await api('/api/online-sinav-durum')).v.aktif === false, JSON.stringify(d));
    // Saat kur: 1 saat sonra, 1 saat
    const basMs = Date.now() + 3600000;
    const B1 = trParca(basMs);
    const B2 = trParca(basMs + 3600000);
    await s.evaluate((t, b, e) => { document.getElementById('hp-tarih').value = t; document.getElementById('hp-bas-saat').value = b; document.getElementById('hp-bit-saat').value = e; }, B1.tarih, B1.saat, B2.tarih === B1.tarih ? B2.saat : '23:59');
    await s.click('#hp-ana-dugme');
    d = await bekleDurum((x) => /durdur/i.test(x.dugme));
    const kurulu = await api('/api/online-sinav-durum');
    kontrol('"Saati kur ve aç" → sunucuda kurulu; başlangıç tam seçilen saat (Türkiye saati)', kurulu.v.aktif === true && kurulu.v.baslangic === `${B1.tarih}T${B1.saat}` && /Kuruldu/.test(d.mesaj) && new RegExp(`başlangıç ${B1.saat}`).test(d.rozet), JSON.stringify([kurulu.v.baslangic, kurulu.v.bitis, d.rozet, d.mesaj]));
    const erken = await api('/api/ogrenci-oturum-baslat', { ogrNo: '2023104024', adSoyad: 'Mehmet Demir' });
    kontrol('Saatinden önce yeni öğrenci giremez ("henüz başlamadı")', erken.kod === 403 && /henüz/i.test(erken.v.hata || ''), JSON.stringify(erken.v).slice(0, 140));
    // Öğrenci ekranı: kartta "⏰ … başlar"
    const o = await tarayici.newPage();
    await o.setViewport({ width: 394, height: 800, isMobile: true, hasTouch: true });
    o.on('pageerror', (e) => hatalar.push(e.message));
    await o.goto(`${taban}/index.html`, { waitUntil: 'networkidle0' });
    await o.evaluate(() => document.getElementById('btn-kiosk-ogrenci-modu').click());
    await bekle(800);
    await o.evaluate(() => { const n = document.getElementById('kiosk-ogr-no'); if (n) { n.value = '2023104024'; n.dispatchEvent(new Event('input', { bubbles: true })); } });
    let kartMetni = '';
    for (let i = 0; i < 20 && !/Başlangıç:/.test(kartMetni); i++) { await bekle(300); kartMetni = await o.evaluate(() => ((document.getElementById('kiosk-ogrenci-sinav-listesi') || {}).innerText || '').replace(/\s+/g, ' ')); }
    kontrol('Öğrenci kartında "⏰ Başlangıç: <tarih> <saat>" yazar (yeşil "Girilebilir" değil)', new RegExp(`Başlangıç: ${hpTarihTR(B1.tarih)} ${B1.saat}`).test(kartMetni) && !/Sınava Girilebilir/.test(kartMetni), kartMetni.slice(0, 200));
    await o.close();
    await s.click('#hp-ana-dugme');
    await bekleDurum((x) => /Saati kur/.test(x.dugme));
    kontrol('Kurulu sınav durdurulabilir', (await api('/api/online-sinav-durum')).v.aktif === false);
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
