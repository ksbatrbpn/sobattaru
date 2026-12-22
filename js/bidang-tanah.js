/*
 * SOBAT TARU — layer "Bidang Tanah" dari satu berkas PMTiles (vector tiles), tanpa unduh penuh.
 *
 * Tahap uji coba (opsi A): berkas bidang.pmtiles disimpan di folder Drive SOBAT TARU dan dibaca
 * per potongan (header HTTP Range) lewat Drive API dengan token Google petugas. Yang diambil hanya
 * potongan area yang sedang dilihat. Akses dijaga Google: hanya akun yang diberi akses folder.
 *
 * Berkas dibuat dari ZIP SHP per kecamatan oleh skrip konversi (ogr2ogr + tippecanoe) di repo privat;
 * data bidang tidak pernah disimpan di repo publik ini.
 *
 * Untuk pengujian lokal: buka http://localhost:.../?bidang=/jalur/bidang.pmtiles (hanya di localhost).
 * Tahap 2 (Cloudflare R2 + Worker) cukup mengisi CONFIG.URL dan tiket; sisa modul tetap sama.
 *
 * Menyediakan window.sobatBidangTanahEntry() → {label, layer} untuk pohon layer.
 */
(function () {
  'use strict';
  var L = window.L;
  if (!L) return;

  var CONFIG = {
    // ID berkas bidang.pmtiles di Drive. Kosong → petugas memilih berkasnya sekali lewat Google Picker.
    FILE_ID: '',
    // Tahap 2: URL Worker R2 (mis. https://bidang.ksbatrbpn.workers.dev/bidang.pmtiles). Kosong = pakai Drive.
    URL: '',
    MIN_ZOOM: 14,
    LAYER: 'bidang',
    LIB: 'js/vendor/bidang-tiles-lib.js?v=1',
    PARALLEL: 6
  };
  var STORE = 'sobatBidangTanahFile';
  var LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  var paramUrl = (function () {
    try { return LOCAL ? new URLSearchParams(location.search).get('bidang') || '' : ''; } catch (e) { return ''; }
  })();

  var STYLE = { color: '#ffd166', weight: 1.2, opacity: 0.95, fillColor: '#ffd166', fillOpacity: 0.08 };
  var STYLE_PILIH = { color: '#00e5ff', weight: 3, opacity: 1, fillColor: '#00e5ff', fillOpacity: 0.18 };
  var FIELD_LABEL = {
    NIB: 'NIB', NIBEL: 'NIB', NIB_BARU: 'NIB', TIPEHAK: 'Jenis hak', TIPE_HAK: 'Jenis hak', HAK: 'Jenis hak',
    JENISHAK: 'Jenis hak', JENIS_HAK: 'Jenis hak', NOHAK: 'Nomor hak', NO_HAK: 'Nomor hak', NOMORHAK: 'Nomor hak',
    LUASTERTUL: 'Luas tertulis', LUAS_TERTULIS: 'Luas tertulis', LUAS: 'Luas', LUASPETA: 'Luas peta', LUAS_PETA: 'Luas peta',
    DESA: 'Desa/Kel.', KELURAHAN: 'Desa/Kel.', DESA_KEL: 'Desa/Kel.', KECAMATAN: 'Kecamatan', PENGGUNAAN: 'Penggunaan'
  };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmtNum(n) { return Number(n).toLocaleString('id-ID', { maximumFractionDigits: 1 }); }
  function tanggalId(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    if (!m) return iso || '';
    var bln = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    return Number(m[3]) + ' ' + bln[Number(m[2]) - 1] + ' ' + m[1];
  }
  function lonLatToTile(lon, lat, z) {
    var n = Math.pow(2, z), r = lat * Math.PI / 180;
    var x = Math.floor((lon + 180) / 360 * n);
    var y = Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
    return { x: Math.max(0, Math.min(n - 1, x)), y: Math.max(0, Math.min(n - 1, y)) };
  }

  /* ---------- Pustaka ---------- */
  var libPromise = null;
  function loadLib() {
    if (window.SobatBidangLib) return Promise.resolve(window.SobatBidangLib);
    if (libPromise) return libPromise;
    libPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = CONFIG.LIB; s.async = true;
      s.onload = function () { window.SobatBidangLib ? resolve(window.SobatBidangLib) : reject(new Error('Pustaka layer bidang tidak siap.')); };
      s.onerror = function () { libPromise = null; reject(new Error('Pustaka layer bidang gagal dimuat. Periksa koneksi.')); };
      document.head.appendChild(s);
    });
    return libPromise;
  }

  /* ---------- Statistik kecepatan (untuk menilai uji coba Drive) ---------- */
  var stats = { n: 0, ms: 0, bytes: 0 };
  function catat(ms, bytes) { stats.n++; stats.ms += ms; stats.bytes += bytes; }

  /* ---------- Sumber: Drive per potongan ---------- */
  function driveErr(status) {
    var e = new Error(status === 403 || status === 404 ? 'akses' : 'Drive menolak permintaan (kode ' + status + ').');
    e.status = status; return e;
  }
  function DriveSource(id, version) { this.id = id; this.version = version || ''; }
  DriveSource.prototype.getKey = function () { return 'drive:' + this.id + ':' + this.version; };
  DriveSource.prototype.getBytes = function (offset, length, signal) {
    var url = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(this.id) + '?alt=media&supportsAllDrives=true';
    var t0 = performance.now();
    function attempt(again) {
      return window.sobatDrive.getToken().then(function (tok) {
        return fetch(url, { headers: { Authorization: 'Bearer ' + tok, Range: 'bytes=' + offset + '-' + (offset + length - 1) }, signal: signal });
      }).then(function (r) {
        if (r.status === 401 && !again) { window.sobatDrive.dropToken(); return attempt(true); }
        if (r.status !== 206 && r.status !== 200) throw driveErr(r.status);
        return r.arrayBuffer().then(function (buf) {
          // 200 = Drive mengirim seluruh berkas (Range diabaikan): tetap bisa dipakai, tapi lambat.
          if (r.status === 200) { stats.fullBody = true; if (buf.byteLength > length) buf = buf.slice(offset, offset + length); }
          catat(performance.now() - t0, buf.byteLength);
          return { data: buf };
        });
      });
    }
    return attempt(false);
  };
  // Sumber URL biasa (uji lokal, atau Worker R2 di tahap 2), dengan catatan waktu yang sama.
  function UrlSource(url) { this.url = url; }
  UrlSource.prototype.getKey = function () { return this.url; };
  UrlSource.prototype.getBytes = function (offset, length, signal) {
    var t0 = performance.now();
    return fetch(this.url, { headers: { Range: 'bytes=' + offset + '-' + (offset + length - 1) }, signal: signal }).then(function (r) {
      if (r.status !== 206 && r.status !== 200) throw new Error('Server menolak permintaan (kode ' + r.status + ').');
      return r.arrayBuffer().then(function (buf) {
        if (r.status === 200) { stats.fullBody = true; if (buf.byteLength > length) buf = buf.slice(offset, offset + length); }
        catat(performance.now() - t0, buf.byteLength);
        return { data: buf };
      });
    });
  };
  function driveMeta(id) {
    return window.sobatDrive.getToken().then(function (tok) {
      return fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?fields=id,name,size,version,modifiedTime&supportsAllDrives=true', { headers: { Authorization: 'Bearer ' + tok } });
    }).then(function (r) {
      if (!r.ok) throw driveErr(r.status);
      return r.json();
    });
  }
  function simpanBerkas(f) { try { localStorage.setItem(STORE, JSON.stringify({ id: f.id, name: f.name })); } catch (e) {} }
  function berkasTersimpan() { try { return JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { return null; } }
  function lupakanBerkas() { try { localStorage.removeItem(STORE); } catch (e) {} }

  // Sumber Drive: berkas dari CONFIG, atau yang pernah dipilih, atau minta petugas memilih.
  // Dengan scope drive.file, aplikasi baru boleh membaca berkas setelah dipilih lewat Picker sekali.
  function bukaDrive(status) {
    if (!window.sobatDrive || !window.sobatDrive.getToken) return Promise.reject(new Error('Modul Google Drive belum siap. Muat ulang halaman.'));
    var dipilih = berkasTersimpan();
    var id = (dipilih && dipilih.id) || CONFIG.FILE_ID;
    function pilih(alasan) {
      status(alasan || 'Pilih berkas bidang.pmtiles di folder SOBAT TARU…', 'busy');
      return window.sobatDrive.pickOne('Pilih berkas bidang.pmtiles').then(function (f) {
        if (!f) throw new Error('batal');
        if (!/\.pmtiles$/i.test(f.name || '')) throw new Error('Berkas ' + f.name + ' bukan .pmtiles. Pilih bidang.pmtiles.');
        simpanBerkas(f);
        return driveMeta(f.id);
      });
    }
    status('Menghubungkan ke Google Drive…', 'busy');
    var langkah = id ? driveMeta(id).catch(function (e) {
      if (e.status === 403 || e.status === 404) { lupakanBerkas(); return pilih('Pilih sekali berkas bidang.pmtiles agar SOBAT TARU boleh membacanya…'); }
      throw e;
    }) : pilih();
    return langkah.then(function (meta) {
      if (!dipilih || dipilih.id !== meta.id) simpanBerkas(meta);
      return { src: new DriveSource(meta.id, meta.version), nama: meta.name, diubah: meta.modifiedTime, ukuran: Number(meta.size) || 0 };
    });
  }

  /* ---------- Layer ---------- */
  var BidangLayer = L.Layer.extend({
    initialize: function () {
      this._tiles = {}; this._refs = {}; this._feat = {}; this._queue = []; this._running = 0; this._dz = null;
      this._pm = null; this._info = null; this._starting = null;
    },
    onAdd: function (map) {
      this._map = map;
      if (!map.getPane('bidangPane')) { var p = map.createPane('bidangPane'); p.style.zIndex = 560; /* di atas overlayPane (550 di qgis2web.css) agar bidang bisa diklik */ }
      this._renderer = this._renderer || L.canvas({ pane: 'bidangPane', padding: 0.2, tolerance: 2 });
      var self = this;
      this._geo = L.geoJSON(null, {
        pane: 'bidangPane', renderer: this._renderer, style: function () { return STYLE; },
        onEachFeature: function (f, lyr) { self._last = lyr; lyr.on('click', function (e) { L.DomEvent.stop(e); self._pilih(lyr, e.latlng); }); }
      }).addTo(map);
      this._pill();
      map.on('moveend', this._update, this);
      this._mulai();
    },
    onRemove: function (map) {
      map.off('moveend', this._update, this);
      this._hapusSemua();
      if (this._geo) { map.removeLayer(this._geo); this._geo = null; }
      if (this._pillEl) { this._pillEl.remove(); this._pillEl = null; }
      if (this._popup) map.closePopup(this._popup);
      this._pilihan = null;
    },
    _mulai: function () {
      var self = this;
      if (this._pm) { this._update(); return; }
      if (this._starting) return;
      var status = this._status.bind(this);
      status('Memuat layer bidang…', 'busy');
      this._starting = loadLib().then(function (lib) {
        var url = paramUrl || CONFIG.URL;
        if (url) return { src: new UrlSource(url), nama: url.split('/').pop(), lib: lib };
        return bukaDrive(status).then(function (s) { s.lib = lib; return s; });
      }).then(function (s) {
        self._pm = new s.lib.PMTiles(s.src);
        self._sumber = s;
        return Promise.all([self._pm.getHeader(), self._pm.getMetadata().catch(function () { return {}; })]);
      }).then(function (hm) {
        var h = hm[0], meta = hm[1] || {}, info = {};
        try { info = JSON.parse(meta.description || '{}') || {}; } catch (e) {}
        self._header = h;
        self._info = { tanggal: info.tanggal_data || (self._sumber.diubah || '').slice(0, 10), jumlah: info.jumlah_bidang || 0, minZoom: Math.max(CONFIG.MIN_ZOOM, h.minZoom), maxZoom: h.maxZoom };
        self._starting = null;
        sinkronLabel();
        if (self._map) self._update();
      }).catch(function (e) {
        self._starting = null; self._pm = null;
        var m = e && e.message;
        if (m === 'batal') { self._status('Berkas belum dipilih. Ketuk di sini untuk memilih bidang.pmtiles.', 'retry'); return; }
        if (m === 'akses') { self._status('Akun ini tidak punya akses ke berkas bidang. Minta admin membagikan folder SOBAT TARU, lalu ketuk di sini.', 'retry'); return; }
        if (m === 'closed' || m === 'blocked' || m === 'denied' || m === 'gagal' || m === 'izin-drive' || m === 'profil') { self._status(window.sobatDrive.loginMessage(e) + ' Ketuk di sini untuk mencoba lagi.', 'retry'); return; }
        self._status((m || 'Layer bidang gagal dimuat.') + ' Ketuk di sini untuk mencoba lagi.', 'retry');
      });
    },
    _update: function () {
      var map = this._map;
      if (!map || !this._pm || !this._info) return;
      var z = map.getZoom(), info = this._info;
      if (z < info.minZoom) {
        this._hapusSemua();
        this._status('Perbesar peta ke tingkat desa untuk melihat Bidang Tanah.', 'hint');
        return;
      }
      // Satu tingkat di bawah zoom peta: tiap potongan menutup 512 px layar, jadi permintaan ke Drive 4x lebih sedikit.
      var dz = Math.max(info.minZoom, Math.min(Math.floor(z) - 1, info.maxZoom));
      var b = map.getBounds().pad(0.1);
      var a = lonLatToTile(b.getWest(), b.getNorth(), dz), c = lonLatToTile(b.getEast(), b.getSouth(), dz);
      var mau = {}, baru = [], cx = (a.x + c.x) / 2, cy = (a.y + c.y) / 2;
      for (var x = a.x; x <= c.x; x++) for (var y = a.y; y <= c.y; y++) {
        var k = dz + '/' + x + '/' + y; mau[k] = true;
        if (!this._tiles[k]) baru.push({ k: k, z: dz, x: x, y: y, d: Math.abs(x - cx) + Math.abs(y - cy) });
      }
      var self = this;
      Object.keys(this._tiles).forEach(function (k) { if (!mau[k]) self._lepas(k); });
      this._queue = this._queue.filter(function (t) { return mau[t.k]; });
      baru.sort(function (p, q) { return p.d - q.d; }).forEach(function (t) {
        self._tiles[t.k] = { ids: [], ctl: null, done: false };
        self._queue.push(t);
      });
      this._jalan();
      this._ringkas();
    },
    _jalan: function () {
      var self = this;
      while (this._running < CONFIG.PARALLEL && this._queue.length) {
        (function (t) {
          var tile = self._tiles[t.k];
          if (!tile) return;
          tile.ctl = typeof AbortController === 'function' ? new AbortController() : null;
          self._running++;
          self._pm.getZxy(t.z, t.x, t.y, tile.ctl && tile.ctl.signal).then(function (res) {
            if (self._tiles[t.k] !== tile) return;
            tile.done = true;
            if (res && res.data) self._tambah(t, tile, res.data);
          }).catch(function (e) {
            if (self._tiles[t.k] === tile) { delete self._tiles[t.k]; if (e && e.name !== 'AbortError') self._gagal = e; }
          }).then(function () {
            self._running--; self._jalan(); self._ringkas();
          });
        })(this._queue.shift());
      }
    },
    _dekode: function (t, data) {
      var lib = window.SobatBidangLib;
      var vt = new lib.VectorTile(new lib.Pbf(new Uint8Array(data)));
      return vt.layers[CONFIG.LAYER] || vt.layers[Object.keys(vt.layers)[0]];
    },
    _tambah: function (t, tile, data) {
      var lyr = this._dekode(t, data);
      if (!lyr) return;
      for (var i = 0; i < lyr.length; i++) {
        var f = lyr.feature(i), id = f.id != null ? f.id : t.k + '#' + i;
        tile.ids.push(id);
        if (this._refs[id]) { this._refs[id]++; continue; }
        this._refs[id] = 1;
        var gj = f.toGeoJSON(t.x, t.y, t.z);
        gj.id = id;
        this._last = null;
        this._geo.addData(gj);
        if (this._last) { this._feat[id] = this._last; if (this._pilihan && this._pilihan.id === id) this._last.setStyle(STYLE_PILIH); }
      }
    },
    _lepas: function (k) {
      var tile = this._tiles[k];
      delete this._tiles[k];
      if (!tile) return;
      if (tile.ctl && !tile.done) { try { tile.ctl.abort(); } catch (e) {} }
      var self = this;
      tile.ids.forEach(function (id) {
        if (--self._refs[id] > 0) return;
        delete self._refs[id];
        var l = self._feat[id]; delete self._feat[id];
        if (l && self._geo && !(self._pilihan && self._pilihan.id === id && self._popup && self._map.hasLayer(self._popup))) self._geo.removeLayer(l);
        else if (l) self._sisa = l;
      });
    },
    _hapusSemua: function () {
      var self = this;
      this._queue = [];
      Object.keys(this._tiles).forEach(function (k) { self._lepas(k); });
      if (this._geo) this._geo.clearLayers();
      this._refs = {}; this._feat = {};
    },
    _ringkas: function () {
      if (!this._map || !this._info || this._map.getZoom() < this._info.minZoom) return;
      var tunggu = this._queue.length + this._running;
      var n = Object.keys(this._refs).length;
      if (tunggu) { this._status('Memuat bidang… ' + fmtNum(n) + ' tampil, ' + tunggu + ' potongan lagi', 'busy'); return; }
      if (this._gagal) { var m = this._gagal.message; this._gagal = null; this._status('Sebagian potongan gagal dimuat' + (m ? ' (' + m + ')' : '') + '. Geser peta untuk mencoba lagi.', 'warn'); return; }
      var cepat = stats.n ? ' · rata-rata ' + Math.round(stats.ms / stats.n) + ' ms per potongan' : '';
      this._status(fmtNum(n) + ' bidang tampil' + (this._info.tanggal ? ' · data per ' + tanggalId(this._info.tanggal) : '') + cepat, 'ok');
    },
    _pill: function () {
      if (this._pillEl) return;
      var el = L.DomUtil.create('button', 'bt-pill', this._map.getContainer());
      el.type = 'button';
      L.DomEvent.disableClickPropagation(el);
      var self = this;
      el.addEventListener('click', function () { if (el.dataset.state === 'retry') self._mulai(); });
      this._pillEl = el;
    },
    _status: function (text, state) {
      if (!this._pillEl) return;
      this._pillEl.textContent = text;
      this._pillEl.dataset.state = state || '';
      this._pillEl.disabled = state !== 'retry';
      clearTimeout(this._pillT);
      this._pillEl.classList.add('show');
      var el = this._pillEl;
      if (state === 'ok') this._pillT = setTimeout(function () { el.classList.remove('show'); }, 4000);
    },
    _pilih: function (lyr, latlng) {
      var f = lyr.feature, self = this;
      if (this._pilihan && this._pilihan.lyr) {
        try { this._pilihan.lyr.setStyle(STYLE); } catch (e) {}
        if (this._sisa === this._pilihan.lyr && this._geo) { this._geo.removeLayer(this._sisa); this._sisa = null; }
      }
      lyr.setStyle(STYLE_PILIH); lyr.bringToFront();
      this._pilihan = { id: f.id, lyr: lyr };
      var p = f.properties || {}, rows = '';
      Object.keys(p).forEach(function (k) {
        var v = p[k];
        if (v === '' || v == null) return;
        if (/^LUAS/.test(k) && !isNaN(v)) v = fmtNum(v) + ' m²';
        rows += '<tr><th>' + esc(FIELD_LABEL[k] || k) + '</th><td>' + esc(v) + '</td></tr>';
      });
      var html = '<div class="bt-pop"><b>Bidang Tanah</b><table>' + rows + '</table>' +
        (this._info && this._info.tanggal ? '<small>Data per ' + esc(tanggalId(this._info.tanggal)) + '. Untuk ukur batas resmi, tetap pakai data asli.</small>' : '') +
        '<button type="button" class="bt-go">Analisis bidang ini</button>' +
        (typeof window.identifikasiLokasi === 'function' ? '<button type="button" class="bt-cek">Cek tata ruang di titik ini</button>' : '') + '</div>';
      this._popup = L.popup({ maxWidth: 280, className: 'bt-popup' }).setLatLng(latlng).setContent(html).openOn(this._map);
      var btn = this._popup.getElement() && this._popup.getElement().querySelector('.bt-go');
      var cek = this._popup.getElement() && this._popup.getElement().querySelector('.bt-cek');
      if (cek) cek.addEventListener('click', function () { self._map.closePopup(); window.identifikasiLokasi(latlng); });
      if (btn) btn.addEventListener('click', function () { btn.disabled = true; btn.textContent = 'Menyiapkan…'; self._analisis(f, latlng).catch(function (e) { btn.disabled = false; btn.textContent = 'Analisis bidang ini'; self._status((e && e.message) || 'Bidang gagal disiapkan.', 'warn'); }); });
    },
    // Ambil geometri paling detail (zoom data tertinggi), lalu serahkan ke alur Unggah seperti KML biasa.
    _analisis: function (f, latlng) {
      var self = this, z = this._info.maxZoom, t = lonLatToTile(latlng.lng, latlng.lat, z);
      return this._pm.getZxy(z, t.x, t.y).then(function (res) {
        var gj = null;
        if (res && res.data) {
          var lyr = self._dekode({ z: z, x: t.x, y: t.y }, res.data);
          for (var i = 0; lyr && i < lyr.length; i++) { var g = lyr.feature(i); if (g.id === f.id) { gj = g.toGeoJSON(t.x, t.y, z); break; } }
        }
        gj = gj || { type: 'Feature', properties: f.properties, geometry: f.geometry };
        var p = gj.properties || {}, nama = String(p.NIB || p.NIBEL || p.NIB_BARU || 'bidang').replace(/[^A-Za-z0-9_-]+/g, '_');
        if (self._map) self._map.closePopup();
        serahkan(keKml(gj, 'Bidang ' + (p.NIB || p.NIBEL || p.NIB_BARU || '')), 'Bidang_' + nama + '.kml');
      });
    }
  });

  function xml(s) { return esc(s); }
  function ring(c) { return '<LinearRing><coordinates>' + c.map(function (p) { return p[0] + ',' + p[1]; }).join(' ') + '</coordinates></LinearRing>'; }
  function poly(rings) { return '<Polygon><outerBoundaryIs>' + ring(rings[0]) + '</outerBoundaryIs>' + rings.slice(1).map(function (r) { return '<innerBoundaryIs>' + ring(r) + '</innerBoundaryIs>'; }).join('') + '</Polygon>'; }
  function keKml(gj, nama) {
    var g = gj.geometry || {}, p = gj.properties || {};
    var geom = g.type === 'Polygon' ? poly(g.coordinates) : g.type === 'MultiPolygon' ? '<MultiGeometry>' + g.coordinates.map(poly).join('') + '</MultiGeometry>' : '';
    var ext = Object.keys(p).map(function (k) { return '<Data name="' + xml(k) + '"><value>' + xml(p[k]) + '</value></Data>'; }).join('');
    return '<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>' + xml(nama) + '</name><Placemark><name>' + xml(nama) + '</name>' + (ext ? '<ExtendedData>' + ext + '</ExtendedData>' : '') + geom + '</Placemark></Document></kml>';
  }
  function serahkan(text, fileName) {
    var input = document.getElementById('uploadFile');
    if (!input) throw new Error('Kotak unggah tidak ditemukan.');
    var file;
    try { file = new File([text], fileName, { type: 'application/vnd.google-earth.kml+xml' }); } catch (e) { file = new Blob([text], { type: 'application/vnd.google-earth.kml+xml' }); file.name = fileName; }
    var dt = new DataTransfer(); dt.items.add(file); input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /* ---------- Gaya ---------- */
  var css =
    '.bt-pill{position:absolute;left:50%;top:70px;transform:translate(-50%,-8px);z-index:800;max-width:min(92vw,460px);padding:8px 14px;border:0;border-radius:999px;background:rgba(13,40,35,.88);color:#fff;font:600 12.5px/1.35 Arial,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.25);opacity:0;pointer-events:none;transition:opacity .2s,transform .2s;text-align:center}' +
    '.bt-pill.show{opacity:1;transform:translate(-50%,0)}.bt-pill[data-state=retry]{pointer-events:auto;cursor:pointer;background:#8a3b12}.bt-pill[data-state=warn]{background:#8a5a12}' +
    '.bt-pill:disabled{cursor:default}' +
    '.bt-popup .leaflet-popup-content{margin:12px 14px;font:13px/1.4 Arial,sans-serif;color:#1f2d2a}.bt-pop table{border-collapse:collapse;margin:6px 0;width:100%}' +
    '.bt-pop th{text-align:left;font-weight:600;color:#5f6f69;padding:2px 10px 2px 0;white-space:nowrap;vertical-align:top}.bt-pop td{padding:2px 0;word-break:break-word}' +
    '.bt-pop small{display:block;color:#6b7b76;font-size:11px;margin-bottom:8px}' +
    '.bt-cek{width:100%;margin-top:6px;border:1px solid #c9d6d2;border-radius:9px;background:#fff;color:#0f6957;font:700 12.5px Arial,sans-serif;padding:8px 10px;cursor:pointer}' +
    '.bt-go{width:100%;border:0;border-radius:9px;background:#0f7a63;color:#fff;font:700 12.5px Arial,sans-serif;padding:9px 10px;cursor:pointer}.bt-go:disabled{opacity:.6;cursor:wait}' +
    '@media(max-width:640px){.bt-pill{top:164px}}';
  var st = document.createElement('style'); st.id = 'bidang-tanah-style'; st.textContent = css; document.head.appendChild(st);

  /* ---------- Entri pohon layer ---------- */
  var layer = new BidangLayer();
  function sub() {
    var i = layer._info;
    if (i && i.tanggal) return 'Data per ' + tanggalId(i.tanggal) + (i.jumlah ? ' · ' + fmtNum(i.jumlah) + ' bidang' : '');
    return 'Uji coba · akun Google kantor · tampil mulai tingkat desa';
  }
  function sinkronLabel() {
    var el = document.querySelectorAll('.bt-layer-sub');
    for (var i = 0; i < el.length; i++) el[i].textContent = sub();
  }
  window.sobatBidangTanahEntry = function () {
    return {
      label: '<span class="st-lyr-ico" style="--c:#e0a100"><i class="fas fa-vector-square" aria-hidden="true"></i></span>Bidang Tanah<small class="st-layer-sub bt-layer-sub">' + esc(sub()) + '</small>',
      layer: layer
    };
  };
  window.sobatBidangTanah = { layer: layer, config: CONFIG, stats: stats, lupakanBerkas: lupakanBerkas };
})();
