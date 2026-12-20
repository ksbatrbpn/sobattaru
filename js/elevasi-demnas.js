/* SOBAT TARU — elevasi (mdpl) dari DEMNAS Badan Informasi Geospasial.
 * Sumber: ArcGIS ImageServer publik BIG, https://geoservices.big.go.id/raster/rest/services/DEMNAS/DEM_Indonesia/ImageServer
 * Nilai diambil lewat /getSamples saat titik/bidang dianalisis, lalu ditampilkan di panel hasil analisis
 * (elemen [data-st-elev]) dan di laporan PDF. Tidak ada data yang diunduh/di-host sendiri.
 * Cadangan: bila DEMNAS tidak merespons (server BIG sering lambat/tidak dapat dihubungi dari luar jaringannya),
 * elevasi dibaca dari AWS Terrain Tiles (format Terrarium, SRTM ±30 m di Indonesia), yang mengizinkan CORS.
 * Catatan: pada resolusi asli (±8 m) layanan BIG saat ini mengembalikan nilai kosong (1.13e+38), sehingga
 * nilai diminta dari tingkat overview pertama (±16 m). Bila tetap kosong, dicoba tingkat yang lebih kasar. */
(function () {
  'use strict';
  var SERVICE = 'https://geoservices.big.go.id/raster/rest/services/DEMNAS/DEM_Indonesia/ImageServer';
  var PIXEL_STEPS = [0.0002, 0.002]; // derajat: overview ±16 m, cadangan ±220 m
  var TIMEOUT = 7000;
  var TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/', TERRARIUM_Z = 14;
  // Setelah DEMNAS gagal, langsung pakai cadangan selama 10 menit agar panel tidak menunggu lama.
  var DEMNAS_PAUSE = 10 * 60 * 1000, demnasDownUntil = 0;
  var EXTENT = { xmin: 94.75, ymin: -11.25, xmax: 141, ymax: 6.25 };
  var cache = Object.create(null), pending = Object.create(null), jsonpSeq = 0, useJsonp = false;

  function key(lat, lng) { return Number(lat).toFixed(6) + ',' + Number(lng).toFixed(6); }
  function inExtent(lat, lng) { return lng >= EXTENT.xmin && lng <= EXTENT.xmax && lat >= EXTENT.ymin && lat <= EXTENT.ymax; }
  function sampleUrl(lat, lng, pixel) {
    return SERVICE + '/getSamples?geometry=' + encodeURIComponent(JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }))
      + '&geometryType=esriGeometryPoint&pixelSize=' + encodeURIComponent(JSON.stringify({ x: pixel, y: pixel, spatialReference: { wkid: 4326 } }))
      + '&interpolation=RSP_BilinearInterpolation&returnFirstValueOnly=true&outFields=&f=json';
  }

  // Ambil JSON: fetch biasa (CORS) dulu; bila diblokir browser, pakai JSONP (parameter callback ArcGIS).
  function viaFetch(url) {
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, TIMEOUT);
    return fetch(url, { mode: 'cors', credentials: 'omit', signal: ctrl ? ctrl.signal : undefined })
      .then(function (res) { clearTimeout(timer); if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); },
        function (err) { clearTimeout(timer); throw err; });
  }
  function viaJsonp(url) {
    return new Promise(function (resolve, reject) {
      var name = '__sobatDemnas' + (++jsonpSeq), script = document.createElement('script'), timer;
      function done(err, data) {
        clearTimeout(timer); if (script.parentNode) script.parentNode.removeChild(script);
        window[name] = function () {}; // abaikan balasan terlambat
        setTimeout(function () { try { delete window[name]; } catch (e) { window[name] = undefined; } }, 30000);
        if (err) reject(err); else resolve(data);
      }
      window[name] = function (data) { done(null, data); };
      script.onerror = function () { done(new Error('Server DEMNAS BIG tidak dapat dihubungi')); };
      timer = setTimeout(function () { done(new Error('Waktu tunggu server DEMNAS BIG habis')); }, TIMEOUT);
      script.src = url + '&callback=' + name;
      document.head.appendChild(script);
    });
  }
  function getJson(url) {
    if (useJsonp) return viaJsonp(url);
    return viaFetch(url).catch(function (err) {
      // Waktu habis/HTTP galat: server memang tidak menjawab, langsung ke cadangan.
      if (!err || err.name !== 'TypeError') throw err;
      useJsonp = true; // TypeError umumnya penolakan CORS: coba JSONP
      return viaJsonp(url);
    });
  }

  // Hasil: {value: number|null (null = perairan/tanpa data), resolution: meter}
  function parseSample(data) {
    if (!data || data.error) throw new Error((data && data.error && data.error.message) || 'Respons DEMNAS tidak valid');
    var s = data.samples && data.samples[0];
    if (!s || s.value == null || /nodata/i.test(String(s.value))) return { value: null };
    var v = Number(s.value);
    if (!isFinite(v) || Math.abs(v) > 1e6) return { broken: true }; // nilai kosong 1.13e+38 dari layanan
    return { value: v, resolution: s.resolution ? Number(s.resolution) * 111320 : null };
  }
  function demnas(lat, lng) {
    var step = 0;
    function attempt() {
      return getJson(sampleUrl(lat, lng, PIXEL_STEPS[step])).then(parseSample).then(function (r) {
        if (r.broken && ++step < PIXEL_STEPS.length) return attempt();
        if (r.broken) throw new Error('DEMNAS tanpa nilai');
        if (r.value != null) r.source = 'DEMNAS BIG';
        return r;
      });
    }
    return attempt();
  }

  // Cadangan: satu ubin PNG Terrarium, elevasi = (R*256 + G + B/256) - 32768.
  var tileCache = Object.create(null);
  function terrariumTile(x, y) {
    var k = x + '/' + y;
    if (!tileCache[k]) {
      tileCache[k] = new Promise(function (resolve, reject) {
        var img = new Image(), timer = setTimeout(function () { reject(new Error('Waktu tunggu ubin elevasi habis')); }, 15000);
        img.crossOrigin = 'anonymous';
        img.onload = function () {
          clearTimeout(timer);
          try {
            var c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
            var ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
            resolve({ data: ctx.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height });
          } catch (e) { reject(e); }
        };
        img.onerror = function () { clearTimeout(timer); reject(new Error('Ubin elevasi gagal dimuat')); };
        img.src = TERRARIUM + TERRARIUM_Z + '/' + k + '.png';
      });
      tileCache[k].catch(function () { delete tileCache[k]; });
    }
    return tileCache[k];
  }
  function terrarium(lat, lng) {
    var n = Math.pow(2, TERRARIUM_Z), rad = lat * Math.PI / 180,
      fx = (lng + 180) / 360 * n, fy = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n,
      x = Math.floor(fx), y = Math.floor(fy);
    return terrariumTile(x, y).then(function (t) {
      // Interpolasi bilinear dari 4 piksel terdekat dalam ubin yang sama.
      var px = Math.min(t.w - 1.001, Math.max(0, (fx - x) * t.w - 0.5)), py = Math.min(t.h - 1.001, Math.max(0, (fy - y) * t.h - 0.5)),
        x0 = Math.floor(px), y0 = Math.floor(py), dx = px - x0, dy = py - y0;
      function at(ix, iy) { var i = (iy * t.w + ix) * 4, d = t.data; return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768; }
      var v = at(x0, y0) * (1 - dx) * (1 - dy) + at(x0 + 1, y0) * dx * (1 - dy) + at(x0, y0 + 1) * (1 - dx) * dy + at(x0 + 1, y0 + 1) * dx * dy;
      // Laut pada data ini bernilai ≤ 0: anggap perairan/tanpa data.
      if (!isFinite(v) || v <= 0) return { value: null };
      return { value: v, resolution: 30, source: 'SRTM (AWS Terrain Tiles)', fallback: true };
    });
  }

  function lookup(lat, lng) {
    lat = Number(lat); lng = Number(lng);
    var k = key(lat, lng);
    if (cache[k]) return Promise.resolve(cache[k]);
    if (pending[k]) return pending[k];
    if (!inExtent(lat, lng)) return Promise.resolve({ value: null, outside: true });
    var first = Date.now() < demnasDownUntil ? Promise.reject(new Error('DEMNAS dilewati sementara')) : demnas(lat, lng);
    pending[k] = first.catch(function (err) {
      if (!/dilewati/.test(err && err.message)) demnasDownUntil = Date.now() + DEMNAS_PAUSE;
      return terrarium(lat, lng);
    }).then(function (r) { cache[k] = r; delete pending[k]; return r; },
      function (err) { delete pending[k]; throw err; });
    return pending[k];
  }

  function fmt(v) { return v.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 }); }
  function resText(r) { return r.resolution ? ' • resolusi ±' + Math.round(r.resolution) + ' m' : ''; }
  function srcText(r) { return (r.source || 'DEMNAS BIG') + resText(r); }

  // Isi semua [data-st-elev data-lat data-lng] di dalam root.
  function fillNode(node) {
    var lat = Number(node.getAttribute('data-lat')), lng = Number(node.getAttribute('data-lng'));
    if (!isFinite(lat) || !isFinite(lng)) return;
    node.className = 'st-elev loading';
    node.innerHTML = 'memuat…';
    lookup(lat, lng).then(function (r) {
      if (r.value == null) {
        node.className = 'st-elev muted';
        node.textContent = r.outside ? 'di luar cakupan data elevasi' : 'tidak ada data (kemungkinan perairan)';
        return;
      }
      node.className = 'st-elev';
      node.innerHTML = '<code>±' + fmt(r.value) + ' mdpl</code><small>' + srcText(r) + (r.fallback ? ' (DEMNAS BIG tidak merespons)' : '') + '</small>';
    }).catch(function () {
      node.className = 'st-elev error';
      node.innerHTML = 'data elevasi tidak dapat dimuat <button type="button" class="st-elev-retry">Coba lagi</button>';
      node.querySelector('button').addEventListener('click', function (e) { e.preventDefault(); fillNode(node); });
    });
  }
  function fill(root) {
    (root || document).querySelectorAll('[data-st-elev]').forEach(fillNode);
  }

  window.sobatElevasi = {
    lookup: lookup,
    fill: fill,
    // Untuk laporan PDF: teks elevasi bila nilainya sudah termuat, selain itu ''.
    reportText: function (lat, lng) {
      var r = cache[key(lat, lng)];
      return r && r.value != null ? 'Elevasi ±' + fmt(r.value) + ' mdpl (' + srcText(r) + ')' : '';
    }
  };

  var css = document.createElement('style');
  css.textContent = '.st-coords span.st-elev{color:var(--st-ink,#173752)}'
    + '.st-elev small{display:block;color:var(--st-muted,#5b6f84);font-size:10.5px;font-weight:400}'
    + '.st-coords span.st-elev.loading,.st-coords span.st-elev.muted,.st-elev.loading,.st-elev.muted{color:var(--st-muted,#5b6f84);font-size:12px}'
    + '.st-coords span.st-elev.error,.st-elev.error{color:#a33a2a;font-size:12px}'
    + '.st-elev-retry{margin-left:4px;padding:0;border:0;background:none;color:#0870bd;font:inherit;font-weight:700;text-decoration:underline;cursor:pointer}';
  document.head.appendChild(css);
})();
