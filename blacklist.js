/* Lui - blacklist.js
   Cihaz modeli (User-Agent) bazlı yasak.
   - until: sabit bitiş (ISO tarih/saat) → o ana kadar yasak, sonra bir daha ban yok
   - permanent: true → süresiz
   - durationMs: (opsiyonel) ilk yakalanmadan itibaren süre; until yoksa kullanılır
   - Sunucu UTC saati tercih edilir; alınamazsa cihaz saati
*/
(function () {
  'use strict';

  /* ========== YASAK LİSTESİ ==========
     until  : 'YYYY-MM-DDTHH:mm:ss+03:00'  (İstanbul) veya herhangi ISO
     permanent: true
     durationMs: sadece until yoksa, ilk tespit anından itibaren
  */
  const YASAKLAR = [
    {
      id: 'redmi-note13',
      ad: 'Redmi Note 13',
      modeller: [
        'redmi note 13',
        'redmi note13',
        '2312dra50g',
        '23117ra68g',
        '2312crad3g',
        '23090ra98g',
        '23124ra7eo',
        '2312fpca6g',
        '24040rn64g',
        '24090ra29g',
        'm2312dra50g',
        'm23117ra68g'
      ],
      // Yarın (10 Aralık 2026) öğleden sonra 13:20 İstanbul saati
      until: '2026-12-10T13:20:00+03:00',
      neden: 'Bu cihaz modeli geçici olarak erişim kısıtlamasına alındı.'
    },
    {
      id: 'vivo-y04',
      ad: 'Vivo Y04',
      modeller: ['v2430', 'v2431', 'v2531', 'vivo y04', 'vivo y04s'],
      // Redmi Note 13 ile aynı bitiş: 10 Aralık 2026 13:20 İstanbul saati
      until: '2026-12-10T00:00:00+03:00',
      neden: 'Bu cihaz modeli test amaçlı geçici olarak kısıtlandı.'
    }
    // Kalıcı örnek:
    // { id: 'ornek', ad: 'Örnek', modeller: ['xxx'], permanent: true, neden: 'Kalıcı engel.' },
  ];

  // Sık giriş-çıkış koruması (tüm cihazlar için)
  // pencereMs içinde adet kadar giriş yapılırsa banMs kadar geçici ban atılır
  const HIZLI_GIRIS = {
    acik: true,
    adet: 6,                    // bu kadar giriş...
    pencereMs: 2 * 60 * 1000,   // ...bu süre içinde olursa
    banMs: 10 * 60 * 1000       // ban süresi (20 dk için 20 * 60 * 1000)
  };
  const HIZLI_KEY = 'lui_hizli_v1';

  const STORAGE_KEY = 'lui_blacklist_v1';
  const INFO_PAGE = 'blacklistinfo.html';
  const OK_PAGE = 'index.html';

  function ua() {
    try { return (navigator.userAgent || '') + ' ' + (navigator.platform || ''); }
    catch (_) { return ''; }
  }

  function eslesme(kural) {
    const t = ua().toLowerCase();
    return (kural.modeller || []).some(m => t.indexOf(String(m).toLowerCase()) !== -1);
  }

  function okuKayit() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const o = raw ? JSON.parse(raw) : {};
      return (o && typeof o === 'object') ? o : {};
    } catch (_) { return {}; }
  }

  function yazKayit(o) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(o)); } catch (_) {}
  }

  function parseUntil(s) {
    if (!s) return null;
    const t = Date.parse(s);
    return (typeof t === 'number' && !isNaN(t)) ? t : null;
  }

  async function sunucuZamani() {
    const kaynaklar = [
      async () => {
        const r = await fetch('https://worldtimeapi.org/api/timezone/Etc/UTC', { cache: 'no-store' });
        if (!r.ok) throw new Error('wt');
        const j = await r.json();
        return Date.parse(j.utc_datetime || j.datetime);
      },
      async () => {
        const r = await fetch('https://timeapi.io/api/Time/current/zone?timeZone=UTC', { cache: 'no-store' });
        if (!r.ok) throw new Error('ta');
        const j = await r.json();
        if (j.dateTime) return Date.parse(j.dateTime);
        if (j.year) return Date.UTC(j.year, j.month - 1, j.day, j.hour, j.minute, j.seconds || 0);
        throw new Error('ta-parse');
      },
      async () => {
        const r = await fetch('https://www.cloudflare.com/cdn-cgi/trace', { method: 'GET', cache: 'no-store' });
        const d = r.headers.get('date');
        if (!d) throw new Error('cf');
        return Date.parse(d);
      }
    ];

    // Üç kaynağı AYNI ANDA dene, ilk geçerli cevabı al (hızlı)
    const t0 = Date.now();
    const sonuc = await new Promise(function (resolve) {
      let bitti = 0;
      let cozuldu = false;
      const bitir = function (v) { if (!cozuldu) { cozuldu = true; resolve(v); } };
      setTimeout(function () { bitir(null); }, 2500);
      kaynaklar.forEach(function (fn) {
        fn().then(function (t) {
          if (typeof t === 'number' && !isNaN(t) && t > 1e12) bitir(t + (Date.now() - t0));
          else if (++bitti === kaynaklar.length) bitir(null);
        }).catch(function () {
          if (++bitti === kaynaklar.length) bitir(null);
        });
      });
    });
    if (sonuc != null) return sonuc;
    return null;
  }

  function git(url) {
    try { location.replace(url); } catch (_) { location.href = url; }
  }

  async function kontrol() {
    const eslesen = YASAKLAR.filter(eslesme);

    const simdiSunucu = await sunucuZamani();
    const simdi = simdiSunucu != null ? simdiSunucu : Date.now();

    const kayit = okuKayit();
    let aktifYasak = null;

    for (const k of eslesen) {
      // 1) Kalıcı
      if (k.permanent) {
        aktifYasak = {
          kural: k,
          bitis: null,
          permanent: true,
          neden: k.neden || 'Bu cihaz kalıcı olarak engellenmiştir.'
        };
        break;
      }

      // 2) Sabit bitiş tarihi (until)
      const sabitBitis = parseUntil(k.until);
      if (sabitBitis != null) {
        if (simdi < sabitBitis) {
          aktifYasak = {
            kural: k,
            bitis: sabitBitis,
            permanent: false,
            neden: k.neden || 'Bu cihaz modeli geçici olarak kısıtlandı.'
          };
          break;
        }
        // Süre dolmuş → eski duration kaydını da temizle
        if (kayit[k.id]) {
          delete kayit[k.id];
          yazKayit(kayit);
        }
        continue;
      }

      // 3) Eski stil: ilk yakalanmadan itibaren durationMs
      if (k.durationMs && k.durationMs > 0) {
        const onceki = kayit[k.id];
        let bitis = onceki && typeof onceki.banUntil === 'number' ? onceki.banUntil : null;

        if (bitis == null) {
          bitis = simdi + k.durationMs;
          kayit[k.id] = { banUntil: bitis, startedAt: simdi, ad: k.ad };
          yazKayit(kayit);
        }

        if (simdi < bitis) {
          aktifYasak = {
            kural: k,
            bitis: bitis,
            permanent: false,
            neden: k.neden || 'Bu cihaz modeli geçici olarak kısıtlandı.'
          };
          break;
        }

        // Süre doldu: kaydı SİLME, yoksa tekrar 5 dk ban başlar
        continue;
      }
    }

    // Sık giriş-çıkış kontrolü (model yasağı yoksa)
    if (!aktifYasak && HIZLI_GIRIS.acik) {
      let h = { girisler: [], banUntil: null };
      try {
        const raw = localStorage.getItem(HIZLI_KEY);
        const o = raw ? JSON.parse(raw) : null;
        if (o && typeof o === 'object') h = { girisler: Array.isArray(o.girisler) ? o.girisler : [], banUntil: o.banUntil || null };
      } catch (_) {}

      if (h.banUntil && simdi < h.banUntil) {
        // Ban sürerken yeni giriş sayılmaz (süre uzamaz)
        aktifYasak = { kural: { ad: 'Bu cihaz' }, bitis: h.banUntil, permanent: false,
          neden: 'Çok sık giriş-çıkış yapıldığı için geçici olarak kısıtlandı.' };
      } else {
        h.banUntil = null;
        h.girisler = h.girisler.filter(function (t) { return typeof t === 'number' && simdi - t < HIZLI_GIRIS.pencereMs && t <= simdi + 60000; });
        h.girisler.push(simdi);
        if (h.girisler.length >= HIZLI_GIRIS.adet) {
          h.banUntil = simdi + HIZLI_GIRIS.banMs;
          h.girisler = [];
          aktifYasak = { kural: { ad: 'Bu cihaz' }, bitis: h.banUntil, permanent: false,
            neden: 'Çok sık giriş-çıkış yapıldığı için geçici olarak kısıtlandı.' };
        }
        try { localStorage.setItem(HIZLI_KEY, JSON.stringify(h)); } catch (_) {}
      }
    }

    if (aktifYasak) {
      try {
        sessionStorage.setItem('lui_ban_info', JSON.stringify({
          ad: aktifYasak.kural.ad,
          permanent: !!aktifYasak.permanent,
          banUntil: aktifYasak.bitis,
          serverNow: simdi,
          clientNow: Date.now(),
          neden: aktifYasak.neden
        }));
      } catch (_) {}
      git(INFO_PAGE);
      return;
    }

    try { sessionStorage.removeItem('lui_ban_info'); } catch (_) {}
    git(OK_PAGE);
  }

  kontrol().catch(function () {
    git(OK_PAGE);
  });
})();
