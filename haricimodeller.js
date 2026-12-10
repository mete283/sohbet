/* Lui - haricimodeller.js
   Herkese açık, ücretsiz, anahtarsız, tarayıcıdan doğrudan çalışan harici modeller.
   Dönüş: { durum: 'ok' | 'hata', metin: '...', kaynak?: 'url', limit?: true }
   - Model kimlikleri sağlayıcının /models listesinden bulunur (sürüm adı değişse de çalışır).
   - Yedekleme (limit/hata olunca sıradaki modele geçme) SADECE "Otomatik" modunda çalışır.
   - Seçili model hata verirse yalnızca hata mesajı gösterilir; limite takılan model Otomatik'te 60 sn atlanır. */
(function () {
  'use strict';
  window.LuiModeller = window.LuiModeller || {};
  const M = window.LuiModeller;

  const offlineMi = () => typeof navigator !== 'undefined' && navigator.onLine === false;
  const hata = (m, limit) => ({ durum: 'hata', metin: m, limit: !!limit });
  const ok = (m, ekstra) => Object.assign({ durum: 'ok', metin: String(m || '').trim() }, ekstra || {});
  const OFFLINE = 'Bağlantı hatası: İnternet bağlantın yok gibi görünüyor. Bağlantını kontrol edip tekrar dene.';
  const ZAMAN = 'Bağlantı hatası: Yanıt zamanında gelmedi. Biraz sonra tekrar dene.';
  const SISTEM = 'Sen yardımcı bir yapay zeka asistanısın. Türkçe yanıt ver. Net ol.';
  const numerik = (x, y) => x.localeCompare(y, 'en', { numeric: true });

  /* İsteğe bağlı: kendi CORS vekilin (örn. Cloudflare Worker). Örn: window.LUI_PROXY = 'https://ad.kullanici.workers.dev/?u=';
     Doluysa yalnızca "vekil: true" işaretli sağlayıcıların (Kilo) istekleri bu adres üzerinden gider. */
  const vekilli = (url, o) => (o && o.vekil && window.LUI_PROXY) ? window.LUI_PROXY + encodeURIComponent(url) : url;

  async function fetchJSON(url, opts, ms) {
    const k = new AbortController();
    const t = setTimeout(() => k.abort(), ms || 18000);
    try {
      const r = await fetch(url, Object.assign({}, opts, { signal: k.signal }));
      if (!r.ok) { const e = new Error('http ' + r.status); e.status = r.status; throw e; }
      return await r.json();
    } finally { clearTimeout(t); }
  }

  /* Akıl yürüten modellerin <think>…</think> kısmını yanıttan ayıklar */
  function temizle(m) {
    return String(m || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*?<\/think>/i, '').trim();
  }

  async function openaiChat(baseUrl, model, sistem, soru, maxTokens, temp, ms, basliklar, vekil) {
    const veri = await fetchJSON(vekilli(baseUrl.replace(/\/$/, '') + '/chat/completions', { vekil: vekil }), {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, basliklar || {}),
      body: JSON.stringify({
        model: model,
        messages: [{ role: 'system', content: sistem }, { role: 'user', content: soru }],
        temperature: temp, max_tokens: maxTokens
      })
    }, ms);
    const c = veri && veri.choices && veri.choices[0] && veri.choices[0].message && veri.choices[0].message.content;
    const t = temizle(c);
    if (!t) throw new Error('boş yanıt');
    return t;
  }

  /* Sağlayıcının /models listesi (önbellekli). Dizi, {data:[]} veya {models:[]} biçimlerini kabul eder. */
  const listeler = {};
  function modelListesi(base, vekil) {
    if (!listeler[base]) {
      listeler[base] = fetchJSON(vekilli(base.replace(/\/$/, '') + '/models', { vekil: vekil }), { method: 'GET' }, 15000)
        .then(v => {
          const dz = Array.isArray(v) ? v : ((v && (v.data || v.models)) || []);
          return dz.map(x => typeof x === 'string' ? x : (x && (x.id || x.name))).filter(Boolean);
        })
        .catch(e => { delete listeler[base]; throw e; });
    }
    return listeler[base];
  }

  /* Ortak model üretici
     o.ad, o.saglayici, o.base, o.kaynak
     o.sabit  → model kimliği sabit
     o.desenler (+ o.filtre) → /models listesinden ilk eşleşen desenin en yüksek sürümü */
  function saglayici(o) {
    const m = {
      ad: o.ad,
      yanit: async function (soru) {
        if (offlineMi()) return hata(OFFLINE);
        try {
          let id = o.sabit;
          if (!id) {
            let idler = [];
            try { idler = await modelListesi(o.base, o.vekil); } catch (e) { if (!o.yedekId) throw e; }
            const uygun = idler.filter(i => !o.filtre || o.filtre.test(i));
            for (const d of o.desenler) {
              const bulunan = uygun.filter(i => d.test(i)).sort(numerik);
              if (bulunan.length) { id = bulunan[bulunan.length - 1]; break; }
            }
            if (!id && o.yedekId) id = o.yedekId;
            if (!id) return hata(o.ad + ' şu an ' + o.saglayici + ' listesinde görünmüyor. Başka model dene.');
          }
          const t = await openaiChat(o.base, id, o.sistem || SISTEM, soru, o.maxTokens || 1024,
            o.temp == null ? 0.7 : o.temp, o.ms || 30000, o.basliklar, o.vekil);
          return ok(t, { kaynak: o.kaynak });
        } catch (e) {
          if (e && e.name === 'AbortError') return hata(ZAMAN);
          if (e && (e.status === 429 || e.status === 402)) return hata('Rate limit: ' + o.ad + ' için istek sınırı doldu. Biraz bekle veya başka model dene.', true);
          if (e && (e.status === 401 || e.status === 403)) return hata(o.ad + ' bu sağlayıcıda anahtar istiyor (HTTP ' + e.status + '). Anahtarsız kullanılamıyor.');
          if (e && !e.status && e.name === 'TypeError') return hata('Bağlantı hatası: ' + o.ad + ' tarayıcıdan ulaşılamadı (muhtemelen ' + (o.saglayici || 'sağlayıcı') + ' bu siteden gelen isteğe izin vermiyor / CORS). Başka model dene.');
          return hata('Bağlantı hatası: ' + o.ad + ' yanıt veremedi' + (e && e.status ? ' (HTTP ' + e.status + ')' : '') + '. Başka model dene.');
        }
      }
    };
    return m;
  }

  /* ---------- apiaifree.com ---------- */
  M.freeai = saglayici({ ad: 'FreeAI', base: 'https://api.apiaifree.com/v1', sabit: 'free-ai', ms: 22000,
    sistem: 'Sen yardımcı bir yapay zeka asistanısın. Türkçe yanıt ver. Kısa ve net ol.', kaynak: 'https://apiaifree.com' });
  M.freeaifast = saglayici({ ad: 'FreeAI Fast', base: 'https://api.apiaifree.com/v1', sabit: 'free-ai', ms: 16000,
    sistem: 'Çok kısa ve net Türkçe yanıt ver. En fazla 3-4 cümle.', maxTokens: 280, temp: 0.5, kaynak: 'https://apiaifree.com' });

  /* ---------- apillmfree.com (iki adres sırayla denenir) ---------- */
  M.llmfree = {
    ad: 'LLM Free',
    yanit: async function (soru) {
      if (offlineMi()) return hata(OFFLINE);
      let son = null;
      for (const base of ['https://api.apillmfree.com/v1', 'https://api.keyapiaifree.com/v1']) {
        try {
          const m = await openaiChat(base, 'free-ai',
            'Sen yardımcı bir yapay zeka asistanısın. Türkçe yanıt ver. Kısa ve net ol.', soru, 1024, 0.7, 20000);
          return ok(m, { kaynak: base });
        } catch (e) { son = e; }
      }
      if (son && son.name === 'AbortError') return hata(ZAMAN);
      if (son && son.status === 429) return hata('Rate limit: LLM Free için istek sınırı doldu.', true);
      return hata('Bağlantı hatası: LLM Free yanıt veremedi. Başka bir model seçmeyi dene.');
    }
  };

  /* ---------- Pollinations (eski anahtarsız metin adresi) · IP başına limitli ---------- */
  M.pollinations = saglayici({ ad: 'Pollinations', saglayici: 'Pollinations', base: 'https://text.pollinations.ai',
    desenler: [/./], kaynak: 'https://pollinations.ai', ms: 30000 });
  /* Pollinations'ın adresi /v1 değil /openai olduğundan sohbet isteği özel yönlendirilir */
  (function () {
    const ham = M.pollinations;
    ham.yanit = async function (soru) {
      if (offlineMi()) return hata(OFFLINE);
      try {
        let id = 'openai';
        try {
          const idler = await modelListesi('https://text.pollinations.ai');
          if (idler.length) id = idler[0];
        } catch (_) {}
        const t = await openaiChat('https://text.pollinations.ai/openai', id, SISTEM, soru, 1024, 0.7, 30000);
        return ok(t, { kaynak: 'https://pollinations.ai' });
      } catch (e) {
        if (e && e.name === 'AbortError') return hata(ZAMAN);
        if (e && (e.status === 429 || e.status === 402)) return hata('Rate limit: Pollinations anahtarsız kullanımda istekler arasında en az 45 sn bekler. Biraz sonra tekrar dene.', true);
        return hata('Bağlantı hatası: Pollinations yanıt veremedi. Başka model dene.');
      }
    };
  })();

  /* ---------- Kilo Gateway · anahtarsız ücretsiz modeller · IP başına saatte ~200 istek ---------- */
  const KILO = 'https://api.kilo.ai/api/gateway';
  const kiloBasliklar = { 'Authorization': 'Bearer anonymous' };
  const kilo = (ad, desenler, ekstra) => saglayici(Object.assign({
    ad: ad, saglayici: 'Kilo Gateway', base: KILO, basliklar: kiloBasliklar,
    filtre: /(:free$)|(\/free$)/i, desenler: desenler, vekil: true, kaynak: 'https://kilo.ai/gateway', ms: 45000
  }, ekstra || {}));
  M.kilo_auto     = kilo('Kilo Auto Free', [/^kilo-auto\/free$/i]);
  M.kilo_nemotron = kilo('Nemotron', [/nemotron.*lightning.*:free$/i, /nemotron.*:free$/i], { maxTokens: 1536, ms: 60000 });

  /* ================= Limit dinlenmesi + otomatik yedekleme ================= */
  /* Otomatik sırası: hızlı ve hafifler önde, yavaş akıl yürütenler sonda */
  const SIRA = ['freeai', 'llmfree', 'pollinations', 'kilo_auto', 'kilo_nemotron'];
  const TUM = SIRA.concat(['freeaifast']);

  const HAM = {};
  TUM.forEach(k => { HAM[k] = M[k].yanit.bind(M[k]); });

  const SOGUMA = {};
  const sogumada = k => (SOGUMA[k] || 0) > Date.now();
  const sogut = (k, limit) => { SOGUMA[k] = Date.now() + (limit ? 60000 : 20000); };

  async function zincir(soru, haric) {
    const bas = Date.now();
    for (const k of SIRA) {
      if (k === haric || sogumada(k)) continue;
      if (Date.now() - bas > 60000) break;
      try {
        const r = await HAM[k](soru);
        if (r && r.durum === 'ok' && r.metin) { r.model = M[k].ad; return r; }
        sogut(k, r && r.limit);
      } catch (_) { sogut(k, false); }
    }
    return null;
  }

  /* Seçilen model tek başına çalışır: başarısız olursa başka modele geçilmez, sadece hata mesajı döner.
     Başarısızlık yine de kaydedilir, böylece Otomatik modu o modeli kısa süre atlar. */
  TUM.forEach(k => {
    M[k].yanit = async function (soru) {
      const r = await HAM[k](soru);
      if (!r || r.durum !== 'ok') sogut(k, r && r.limit);
      return r || hata('Bağlantı hatası: ' + M[k].ad + ' yanıt veremedi.');
    };
  });

  /* Otomatik: sırayla dener, ilk çalışan modelin yanıtını verir */
  M.auto = {
    ad: 'Otomatik',
    yanit: async function (soru) {
      if (offlineMi()) return hata(OFFLINE);
      const r = await zincir(soru, null);
      return r || hata('Bağlantı hatası: Hiçbir model şu an yanıt veremedi. Biraz sonra tekrar dene.');
    }
  };
})();
