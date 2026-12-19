/* SOBAT TARU — layer bahaya, kerentanan & risiko bencana inaRISK (BNPB).
 * Sumber: ArcGIS ImageServer publik BNPB, https://gis.bnpb.go.id/server/rest/services/inarisk/
 * Gambar diminta per ubin lewat /exportImage (f=image) sehingga tampil sebagai <img> biasa: tidak butuh izin CORS.
 * Modul ini menyediakan satu entri untuk pohon layer (kelompok "Kebencanaan") lewat window.sobatInariskEntry(). */
(function () {
  'use strict';
  var L = window.L;
  if (!L) return;

  var BASE = 'https://gis.bnpb.go.id/server/rest/services/inarisk/';
  // Ubin hanya diminta di sekitar NTB agar hemat kuota & tidak membebani server BNPB.
  var BOUNDS = L.latLngBounds([-9.25, 115.55], [-8.0, 119.65]);
  var KINDS = [
    { id: 'bahaya', name: 'Bahaya' },
    { id: 'kerentanan', name: 'Kerentanan' },
    { id: 'risiko', name: 'Risiko' }
  ];
  var HAZARDS = [
    { id: 'banjir', name: 'Banjir' },
    { id: 'banjir_bandang', name: 'Banjir bandang' },
    { id: 'tanah_longsor', name: 'Tanah longsor' },
    { id: 'gempabumi', name: 'Gempa bumi' },
    { id: 'tsunami', name: 'Tsunami' },
    { id: 'letusan_gunungapi', name: 'Letusan gunung api' },
    { id: 'cuaca_ekstrim', name: 'Cuaca ekstrem' },
    { id: 'gelombang_ekstrim_dan_abrasi', name: 'Gelombang ekstrem & abrasi' },
    { id: 'kekeringan', name: 'Kekeringan' },
    { id: 'kebakaran_hutan_dan_lahan', name: 'Kebakaran hutan & lahan' },
    { id: 'likuefaksi', name: 'Likuefaksi' },
    { id: 'multi', name: 'Multi bahaya (gabungan)' }
  ];
  var KEY = 'sobatTaruInarisk';
  var saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) {}
  var state = {
    kind: KINDS.some(function (k) { return k.id === saved.kind; }) ? saved.kind : 'bahaya',
    hazard: HAZARDS.some(function (h) { return h.id === saved.hazard; }) ? saved.hazard : 'banjir',
    opacity: saved.opacity >= 0.1 && saved.opacity <= 1 ? Number(saved.opacity) : 0.65,
    status: '', statusClass: '', loaded: 0, errors: 0
  };
  function persist() { try { localStorage.setItem(KEY, JSON.stringify({ kind: state.kind, hazard: state.hazard, opacity: state.opacity })); } catch (e) {} }
  function serviceUrl() { return BASE + 'layer_' + state.kind + '_' + state.hazard + '/ImageServer'; }
  function find(list, id) { return list.filter(function (x) { return x.id === id; })[0]; }
  function label() {
    var k = find(KINDS, state.kind), h = find(HAZARDS, state.hazard);
    return k.name + ' ' + h.name.charAt(0).toLowerCase() + h.name.slice(1);
  }

  var InariskLayer = L.TileLayer.extend({
    onAdd: function (map) {
      if (!map.getPane('inariskPane')) {
        map.createPane('inariskPane');
        // Di atas peta dasar (200), di bawah seluruh poligon tata ruang (400+).
        map.getPane('inariskPane').style.zIndex = 390;
        map.getPane('inariskPane').style.pointerEvents = 'none';
      }
      L.TileLayer.prototype.onAdd.call(this, map);
      if (!BOUNDS.intersects(map.getBounds())) setStatus('Perbesar/geser peta ke wilayah NTB untuk melihat layer.');
    },
    getTileUrl: function (coords) {
      var map = this._map, size = this.getTileSize(),
        nw = L.CRS.EPSG3857.project(map.unproject(coords.scaleBy(size), coords.z)),
        se = L.CRS.EPSG3857.project(map.unproject(coords.add([1, 1]).scaleBy(size), coords.z));
      return serviceUrl() + '/exportImage?bbox=' + [nw.x, se.y, se.x, nw.y].join(',')
        + '&bboxSR=3857&imageSR=3857&size=' + size.x + ',' + size.y + '&format=png32&transparent=true&f=image';
    }
  });

  var layer = new InariskLayer('', {
    pane: 'inariskPane', opacity: state.opacity, bounds: BOUNDS,
    minZoom: 6, maxZoom: 28, maxNativeZoom: 17, tileSize: 256, className: 'inarisk-tiles',
    attribution: 'inaRISK &copy; BNPB'
  });
  layer.on('loading', function () { state.loaded = 0; state.errors = 0; setStatus('Memuat ' + label() + '…', 'loading'); });
  layer.on('tileload', function () { state.loaded++; });
  layer.on('tileerror', function () { state.errors++; });
  layer.on('load', function () {
    if (state.errors && !state.loaded) setStatus('Server inaRISK BNPB tidak merespons. Coba lagi nanti.', 'error');
    else setStatus('Tampil: ' + label());
  });
  layer.on('remove', function () { setStatus(''); });

  /* ---------- Tampilan di pohon layer ---------- */
  function setStatus(text, cls) {
    state.status = text || ''; state.statusClass = cls || '';
    document.querySelectorAll('[data-inarisk-status]').forEach(function (node) {
      node.textContent = state.status; node.hidden = !state.status;
      node.className = 'inarisk-status' + (state.statusClass ? ' ' + state.statusClass : '');
    });
  }
  function legendHtml() {
    var title = state.kind === 'bahaya' ? 'Indeks bahaya' : state.kind === 'kerentanan' ? 'Indeks kerentanan' : 'Indeks risiko';
    return '<div class="inarisk-legend-title">' + title + ' ' + find(HAZARDS, state.hazard).name.toLowerCase() + '</div>'
      + '<div class="inarisk-ramp"></div><div class="inarisk-ramp-labels"><span>Rendah</span><span>Sedang</span><span>Tinggi</span></div>';
  }
  // Pohon layer dapat menggambar ulang label dari teks aslinya; nilai pilihan dikembalikan dari state.
  function sync() {
    document.querySelectorAll('.inarisk-box').forEach(function (box) {
      var kind = box.querySelector('[data-inarisk-kind]'), hazard = box.querySelector('[data-inarisk-hazard]'),
        range = box.querySelector('[data-inarisk-opacity]'), out = box.querySelector('[data-inarisk-opacity-out]');
      if (kind) kind.value = state.kind;
      if (hazard) hazard.value = state.hazard;
      if (range) range.value = Math.round(state.opacity * 100);
      if (out) out.textContent = Math.round(state.opacity * 100) + '%';
    });
    document.querySelectorAll('[data-inarisk-legend-body]').forEach(function (node) { node.innerHTML = legendHtml(); });
    setStatus(state.status, state.statusClass);
  }
  function changeSource() {
    persist(); sync();
    if (layer._map) layer.redraw();
  }

  var labelHtml = '<div class="sigap-layer-title"><span><span class="st-lyr-ico" style="--c:#d1495b"><i class="fas fa-exclamation-triangle" aria-hidden="true"></i></span>Risiko Bencana inaRISK'
    + '<small class="st-layer-sub">BNPB • bahaya, kerentanan, risiko</small></span>'
    + '<span class="sigap-layer-tools"><button class="sigap-layer-tool" type="button" data-inarisk-info aria-expanded="false"><i class="fas fa-info-circle"></i> Info</button></span></div>'
    + '<div class="inarisk-box">'
    + '<div class="inarisk-controls">'
    + '<label>Jenis<select data-inarisk-kind aria-label="Jenis peta inaRISK">' + KINDS.map(function (k) { return '<option value="' + k.id + '">' + k.name + '</option>'; }).join('') + '</select></label>'
    + '<label>Bencana<select data-inarisk-hazard aria-label="Jenis bencana inaRISK">' + HAZARDS.map(function (h) { return '<option value="' + h.id + '">' + h.name + '</option>'; }).join('') + '</select></label>'
    + '<label class="inarisk-opacity">Transparansi<input type="range" min="10" max="100" step="5" data-inarisk-opacity aria-label="Transparansi layer inaRISK"><output data-inarisk-opacity-out></output></label>'
    + '</div>'
    + '<div data-inarisk-legend-body>' + legendHtml() + '</div>'
    + '<p class="inarisk-status" data-inarisk-status hidden></p>'
    + '<div class="inarisk-note" data-inarisk-note hidden>Kajian risiko bencana BNPB (inaRISK), skala nasional. Gunakan sebagai informasi awal, bukan pengganti kajian detail atau dokumen KRB resmi. '
    + '<a href="https://inarisk.bnpb.go.id/" target="_blank" rel="noopener">Buka inaRISK <i class="fas fa-external-link-alt" aria-hidden="true"></i></a></div>'
    + '</div>';

  // Kontrol di dalam baris layer tidak boleh ikut menyalakan/mematikan layer.
  function inBox(e) { return e.target.closest && e.target.closest('.inarisk-box, [data-inarisk-info]'); }
  ['click', 'mousedown', 'touchstart', 'dblclick', 'pointerdown'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      if (!inBox(e)) return;
      e.stopPropagation();
      if (type === 'click' && !(e.target.closest('a'))) {
        var info = e.target.closest('[data-inarisk-info]');
        if (info || e.target.closest('.inarisk-box') && !/^(SELECT|INPUT|OPTION|OUTPUT)$/.test(e.target.tagName)) e.preventDefault();
        if (info) {
          var title = info.closest('.sigap-layer-title'), note = title && title.parentNode.querySelector('[data-inarisk-note]');
          if (note) { note.hidden = !note.hidden; info.setAttribute('aria-expanded', String(!note.hidden)); }
        }
      }
    }, true);
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.matches('[data-inarisk-kind]')) { state.kind = t.value; changeSource(); }
    else if (t.matches('[data-inarisk-hazard]')) { state.hazard = t.value; changeSource(); }
    else if (t.matches('[data-inarisk-opacity]')) persist();
  });
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (!t.matches('[data-inarisk-opacity]')) return;
    state.opacity = Number(t.value) / 100; layer.setOpacity(state.opacity);
    document.querySelectorAll('[data-inarisk-opacity-out]').forEach(function (o) { o.textContent = t.value + '%'; });
  });

  var css = document.createElement('style');
  css.textContent = '.inarisk-box{margin-top:6px}'
    + '.inarisk-controls{display:grid;grid-template-columns:1fr 1fr;gap:6px}'
    + '.inarisk-controls label{display:flex;flex-direction:column;gap:3px;color:#40576e;font-size:10.5px;font-weight:700}'
    + '.inarisk-controls select{width:100%;min-height:30px;padding:4px 6px;border:1px solid #cfdeeb;border-radius:8px;background:#fff;color:#173752;font-size:11.5px}'
    + '.inarisk-controls .inarisk-opacity{grid-column:1/-1;flex-direction:row;align-items:center;gap:8px}'
    + '.inarisk-opacity input{flex:1;min-width:0;accent-color:#d1495b}.inarisk-opacity output{min-width:34px;text-align:right;font-weight:700;color:#173752}'
    + '.inarisk-legend-title{margin:7px 0 4px;color:#173752;font-size:10.5px;font-weight:800}'
    + '.inarisk-ramp{height:11px;border:1px solid rgba(20,38,61,.3);border-radius:3px;background:linear-gradient(90deg,#38a800,#a3d600,#ffff00,#ffaa00,#ff0000)}'
    + '.inarisk-ramp-labels{display:flex;justify-content:space-between;margin-top:2px;color:#435971;font-size:10px}'
    + '.inarisk-status{margin:6px 0 0;color:#40576e;font-size:10.5px}.inarisk-status[hidden]{display:none}'
    + '.inarisk-status.loading{color:#5b6f84}.inarisk-status.error{color:#a33a2a;font-weight:700}'
    + '.inarisk-note{margin:6px 0 0;color:#5b6f84;font-size:10px;line-height:1.4}.inarisk-note[hidden]{display:none}'
    + '.inarisk-note a{color:#0870bd;font-weight:700;text-decoration:none}'
    // Legenda mengambang: cukup judul & gradasi warna.
    + '.st-legend-item .inarisk-controls,.st-legend-item .inarisk-status,.st-legend-item .inarisk-note,.st-legend-item .sigap-layer-tools{display:none!important}';
  document.head.appendChild(css);

  window.sobatInarisk = { layer: layer, sync: sync, bounds: BOUNDS };
  window.sobatInariskEntry = function () {
    // Setelah pohon layer digambar ulang (mis. layer ditambah dari kode), kembalikan pilihan pengguna.
    if (window.map) window.map.on('layeradd layerremove', function () { setTimeout(sync, 0); });
    setTimeout(sync, 0);
    return { label: labelHtml, layer: layer };
  };
})();
