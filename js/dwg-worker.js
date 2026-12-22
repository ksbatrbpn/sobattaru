/*
 * SOBAT TARU — pembaca DWG/DXF (Web Worker modul).
 * Membaca berkas gambar ukur CAD dengan LibreDWG (WebAssembly, js/vendor/libredwg) lalu
 * mengirim ringkasan geometri dalam satuan gambar (belum dikonversi ke koordinat geografis):
 *   rings : poligon tertutup (LWPOLYLINE/POLYLINE tertutup, batas HATCH)
 *   lines : garis terbuka (LINE, polyline terbuka) untuk dibentuk menjadi bidang
 *   texts : teks (TEXT, MTEXT, atribut blok) untuk label dan pencarian bidang
 * Konversi koordinat dan pembentukan bidang dilakukan di js/dwg-bidang.js.
 */
import { LibreDwg, Dwg_File_Type } from './vendor/libredwg/dist/libredwg-web.js';

var lib = null;
function libReady() {
  if (!lib) lib = LibreDwg.create(new URL('./vendor/libredwg/wasm', import.meta.url).href);
  return lib;
}

// Busur pada polyline (bulge) dipecah menjadi beberapa titik agar bentuk bidang tetap tepat.
function arcPoints(a, b, bulge) {
  var out = [], theta = 4 * Math.atan(bulge), dx = b[0] - a[0], dy = b[1] - a[1], chord = Math.hypot(dx, dy);
  if (!chord || !isFinite(theta)) return out;
  var r = chord / (2 * Math.sin(Math.abs(theta) / 2)), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  var h = Math.sqrt(Math.max(0, r * r - chord * chord / 4)), nx = -dy / chord, ny = dx / chord, sgn = (bulge > 0) === (Math.abs(theta) < Math.PI) ? 1 : -1;
  var cx = mx + sgn * h * nx, cy = my + sgn * h * ny, a0 = Math.atan2(a[1] - cy, a[0] - cx);
  var steps = Math.max(4, Math.min(48, Math.ceil(Math.abs(theta) / (Math.PI / 24))));
  for (var i = 1; i < steps; i++) { var t = a0 + theta * i / steps; out.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); }
  return out;
}
function withBulges(vs, closed) {
  var pts = [];
  for (var i = 0; i < vs.length; i++) {
    var v = vs[i], p = [v.x, v.y]; pts.push(p);
    var nextI = i + 1 < vs.length ? i + 1 : (closed ? 0 : -1);
    if (nextI >= 0 && v.bulge) { var n = vs[nextI]; pts = pts.concat(arcPoints(p, [n.x, n.y], v.bulge)); }
  }
  return pts;
}
function samePt(a, b) { return Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6; }
function clean(pts) {
  var out = [];
  pts.forEach(function (p) { if (isFinite(p[0]) && isFinite(p[1]) && (!out.length || !samePt(out[out.length - 1], p))) out.push([p[0], p[1]]); });
  return out;
}
// Kode format MTEXT ({\fArial|b1;…}, \P, \H2.5x; dsb.) dibuang, menyisakan teks biasa.
function plainText(s) {
  return String(s == null ? '' : s)
    .replace(/\\[Pp]/g, ' ').replace(/\\[A-Za-z][^;\\{}]*;/g, '').replace(/\\[~ ]/g, ' ').replace(/\\S([^;]*)\^([^;]*);/g, '$1/$2')
    .replace(/\\([\\{}])/g, '$1').replace(/[{}]/g, '').replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[uUoO]/g, '')
    .replace(/\s+/g, ' ').trim();
}

export function extract(db) {
  var rings = [], lines = [], texts = [], layers = {}, skipped = {}, blocks = 0;
  var ms = null;
  try { ((db.tables && db.tables.BLOCK_RECORD && db.tables.BLOCK_RECORD.entries) || []).forEach(function (b) { if (/^\*model_space$/i.test(b.name)) ms = b.handle; }); } catch (_e) {}
  var ents = db.entities || [];
  if (ms && ents.some(function (e) { return e.ownerBlockRecordSoftId === ms; })) ents = ents.filter(function (e) { return e.ownerBlockRecordSoftId === ms || !e.ownerBlockRecordSoftId; });
  function lay(e) { var n = String(e.layer || '0'); if (!layers[n]) layers[n] = { rings: 0, lines: 0, texts: 0 }; return n; }
  function addRing(e, pts, src) {
    pts = clean(pts); if (pts.length > 1 && samePt(pts[0], pts[pts.length - 1])) pts.pop();
    if (pts.length < 3) return;
    var n = lay(e); layers[n].rings++; rings.push({ layer: n, src: src, pts: pts });
  }
  function addLine(e, pts) {
    pts = clean(pts); if (pts.length < 2) return;
    var n = lay(e); layers[n].lines++; lines.push({ layer: n, pts: pts });
  }
  function addText(e, text, p, h) {
    text = plainText(text); if (!text || !p || !isFinite(p.x) || !isFinite(p.y)) return;
    var n = lay(e); layers[n].texts++; texts.push({ layer: n, text: text.slice(0, 200), x: p.x, y: p.y, h: Number(h) || 0 });
  }
  function textPos(t) {
    var aligned = (t.halign || t.valign) && t.endPoint && (t.endPoint.x || t.endPoint.y);
    return aligned ? t.endPoint : t.startPoint;
  }
  ents.forEach(function (e) {
    if (e.isVisible === false) return;
    try {
      switch (e.type) {
        case 'LWPOLYLINE': {
          var vs = e.vertices || [], closed = !!(e.flag & 512);
          var pts = withBulges(vs, closed);
          if (!closed && pts.length > 3 && samePt(pts[0], pts[pts.length - 1])) closed = true;
          if (closed) addRing(e, pts, 'polyline'); else addLine(e, pts);
          break;
        }
        case 'POLYLINE2D': case 'POLYLINE3D': {
          if (e.flag & (16 | 64)) { skipped.mesh = (skipped.mesh || 0) + 1; break; }
          var vv = (e.vertices || []).filter(function (v) { return !(v.flag & 128) && !(v.flag & 16); });
          var c2 = !!(e.flag & 1), p2 = withBulges(vv, c2);
          if (!c2 && p2.length > 3 && samePt(p2[0], p2[p2.length - 1])) c2 = true;
          if (c2) addRing(e, p2, 'polyline'); else addLine(e, p2);
          break;
        }
        case 'LINE':
          if (e.startPoint && e.endPoint) addLine(e, [[e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]]);
          break;
        case 'HATCH':
          (e.boundaryPaths || []).forEach(function (bp) {
            if (bp.vertices && bp.vertices.length) { addRing(e, withBulges(bp.vertices, true), 'hatch'); return; }
            var pts = [];
            (bp.edges || []).forEach(function (ed) { if (ed.type === 1 && ed.start && ed.end) { if (!pts.length) pts.push([ed.start.x, ed.start.y]); pts.push([ed.end.x, ed.end.y]); } });
            if (pts.length >= 3) addRing(e, pts, 'hatch');
          });
          break;
        case 'TEXT':
          addText(e, e.text, textPos(e), e.textHeight);
          break;
        case 'MTEXT':
          addText(e, e.text, e.insertionPoint, e.textHeight);
          break;
        case 'INSERT':
          blocks++;
          (e.attribs || []).forEach(function (a) { var t = a.text || {}; addText(a.layer ? a : e, t.text, textPos(t), t.textHeight); });
          break;
        default:
          skipped[e.type] = (skipped[e.type] || 0) + 1;
      }
    } catch (_err) { skipped.error = (skipped.error || 0) + 1; }
  });
  var h = db.header || {}, units = h.INSUNITS;
  return { rings: rings, lines: lines, texts: texts, layers: layers, skipped: skipped, blocks: blocks, units: units, total: ents.length };
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined') {
  self.onmessage = function (ev) {
    var msg = ev.data || {};
    libReady().then(function (L) {
      self.postMessage({ id: msg.id, progress: 'parse' });
      var ptr = L.dwg_read_data(msg.buffer, msg.kind === 'dxf' ? Dwg_File_Type.DXF : Dwg_File_Type.DWG);
      if (ptr == null) throw new Error('Berkas tidak dapat dibaca. Pastikan berkas DWG/DXF tidak rusak.');
      var db = L.convert(ptr);
      try { L.dwg_free(ptr); } catch (_e) {}
      self.postMessage({ id: msg.id, ok: true, data: extract(db) });
    }).catch(function (err) {
      self.postMessage({ id: msg.id, ok: false, error: String(err && err.message || err || 'Gagal membaca berkas') });
    });
  };
}
