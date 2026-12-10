/* Lui - lite.js (Lui 1.1 Lite) — hızlı, kısa yanıtlar
   (zeka.js'den türetildi)
   Yanıtları Vikipedi'den (Türkçe) alır.
   Dönüş: { durum: 'ok' | 'hata' | 'yok', metin: '...', kaynak?: 'url', baslik?: '...' } */
(function () {
  const WIKI = 'https://tr.wikipedia.org/w/api.php';

  /* ================= YANIT ================= */
  // Soru kalıplarını temizleyip aranacak konuyu bul
  function konuBul(soru) {
    let k = soru.toLowerCase().replace(/[?!.,;:"]/g, ' ');
    k = k.replace(/\b(nedir|neydi|nedir\?|kimdir|kimdi|kim|ne|nasıl|nerede|nerde|hakkında|bilgi|ver|anlat|söyle|bana|bir|bu|şu|o|mu|mı|mi|mü|için|nedir)\b/g, ' ');
    k = k.replace(/\s+/g, ' ').trim();
    return k || soru.trim();
  }

  async function yanit(soru, secenek) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { durum: 'hata', metin: 'Bağlantı hatası: İnternet bağlantın yok gibi görünüyor. Bağlantını kontrol edip tekrar dene.' };
    }

    const konu = konuBul(soru);
    const url = WIKI + '?action=query&format=json&origin=*&generator=search'
      + '&gsrsearch=' + encodeURIComponent(konu) + '&gsrlimit=1'
      + '&prop=extracts|info&exintro=1&explaintext=1&exsentences=3&inprop=url';

    const kontrol = new AbortController();
    const zamanAsimi = setTimeout(() => kontrol.abort(), 12000);

    try {
      const r = await fetch(url, { signal: kontrol.signal });
      if (!r.ok) throw new Error('http ' + r.status);
      const veri = await r.json();
      const sayfalar = veri && veri.query && veri.query.pages ? Object.values(veri.query.pages) : [];
      if (!sayfalar.length || !sayfalar[0].extract) {
        return { durum: 'yok', metin: 'Yanıt bulunamadı. Bu konuda bir bilgi bulamadım, soruyu farklı yazmayı dene.' };
      }
      const s = sayfalar[0];
      return { durum: 'ok', baslik: s.title, metin: s.extract.trim(), kaynak: s.fullurl };
    } catch (e) {
      if (e && e.name === 'AbortError') {
        return { durum: 'hata', metin: 'Bağlantı hatası: Yanıt zamanında gelmedi. Biraz sonra tekrar dene.' };
      }
      return { durum: 'hata', metin: 'Bağlantı hatası: Yanıt alınamadı. İnternet bağlantını kontrol et.' };
    } finally {
      clearTimeout(zamanAsimi);
    }
  }

  window.LuiModeller = window.LuiModeller || {};
  window.LuiModeller.lite = { yanit };
})();
