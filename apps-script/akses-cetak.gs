/**
 * SOBAT TARU — Profil akses cetak & rekap aktivitas cetak (Google Apps Script).
 *
 * Cara pasang (sekali saja):
 *  1. Buat Google Sheet baru, mis. "SOBAT TARU – Akses Cetak".
 *  2. Ekstensi → Apps Script. Hapus isi Code.gs, tempel seluruh isi berkas ini, Simpan.
 *  3. Pilih fungsi `siapkan` di toolbar lalu klik Jalankan. Izinkan akses yang diminta.
 *     Fungsi ini membuat sheet "Akses" (dengan dropdown profil) serta "Rekap Umum",
 *     "Rekap Peta Analisis", "Rekap Telaah Spasial", dan "Buku Tamu" (akun yang masuk + status Izinkan/Blokir),
 *     serta kunci rahasia untuk kode verifikasi.
 *  4. Terapkan → Deployment baru → jenis "Aplikasi web":
 *       - Jalankan sebagai: Saya
 *       - Yang memiliki akses: Siapa saja
 *     Salin URL aplikasi web (berakhiran /exec) dan masukkan ke js/akses-cetak.js (SCRIPT_URL).
 *  5. Setelah skrip diubah, perbarui deployment yang sama (Kelola deployment → Edit → Versi baru)
 *     agar URL tidak berubah.
 *
 * Mengatur akses: isi sheet "Akses" (Email, Nama, Profil, Aktif). Email yang tidak ada di sana
 * otomatis berprofil "Umum" (hanya Cetak Ringkas). Tidak perlu mengubah kode.
 */

var CLIENT_ID = '215764276450-da9eusoo0cj74jkitj5md7nrlvpideqa.apps.googleusercontent.com';
var SHEET_AKSES = 'Akses';
// Rekap dipisah per tema. Sheet lama "Rekap" otomatis diganti nama menjadi "Rekap Umum".
var REKAP_UMUM = 'Rekap Umum';
var REKAP_SHEETS = [REKAP_UMUM, 'Rekap Peta Analisis', 'Rekap Telaah Spasial'];
var REKAP_LAMA = 'Rekap';
// Buku Tamu: setiap akun yang masuk (termasuk Umum), dengan kolom Status Izinkan/Blokir.
var SHEET_TAMU = 'Buku Tamu';
var TAMU_KOLOM = ['Email', 'Nama', 'Profil', 'Pertama Masuk', 'Terakhir Masuk', 'Jumlah Masuk', 'Status', 'Catatan'];
var STATUS_PILIHAN = ['Izinkan', 'Blokir'];
var PREFIX = 'ST';

// Izin tiap profil. "Umum" berlaku untuk semua akun yang tidak terdaftar di sheet Akses.
var PROFIL = {
  'Umum':           ['ringkas'],
  'Pegawai Kantah': ['ringkas', 'lengkap'],
  'Peta Analisis':  ['ringkas', 'lengkap', 'analisis'],
  'Telaah Spasial': ['ringkas', 'lengkap', 'telaah'],
  'Semua':          ['ringkas', 'lengkap', 'analisis', 'telaah'],
  'Diblokir':       []
};
var PROFIL_PILIHAN = ['Pegawai Kantah', 'Peta Analisis', 'Telaah Spasial', 'Semua'];

// Jenis cetak → izin yang dibutuhkan.
var JENIS = {
  ringkas:  {label: 'Cetak Ringkas', izin: 'ringkas', sheet: REKAP_UMUM},
  lengkap:  {label: 'Cetak Hasil Analisis', izin: 'lengkap', sheet: REKAP_UMUM},
  eksplor:  {label: 'Cetak 1 Halaman (Eksplorasi Bidang)', izin: 'lengkap', sheet: REKAP_UMUM},
  analisis: {label: 'Peta Analisis', izin: 'analisis', sheet: 'Rekap Peta Analisis'},
  telaah:   {label: 'Peta Telaah Spasial', izin: 'telaah', sheet: 'Rekap Telaah Spasial'}
};

var REKAP_KOLOM = ['No. Register', 'Waktu', 'Email', 'Nama', 'Profil', 'Jenis Cetak', 'Desa/Kelurahan', 'Kecamatan', 'Koordinat', 'Luas (m²)', 'Keterangan', 'Kode Verifikasi'];

/* ---------------- Penyiapan ---------------- */
function siapkan() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var akses = ss.getSheetByName(SHEET_AKSES) || ss.insertSheet(SHEET_AKSES);
  if (akses.getLastRow() === 0) {
    akses.appendRow(['Email', 'Nama', 'Profil', 'Aktif', 'Catatan']);
    var me = Session.getActiveUser().getEmail();
    if (me) akses.appendRow([me, 'Admin', 'Semua', true, 'Pemilik sheet']);
  }
  akses.setFrozenRows(1);
  akses.getRange('A1:E1').setFontWeight('bold').setBackground('#0b4f44').setFontColor('#ffffff');
  akses.getRange('C2:C1000').setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(PROFIL_PILIHAN, true).setAllowInvalid(false)
      .setHelpText('Pilih profil akses. Akun yang tidak terdaftar otomatis berprofil Umum.').build());
  akses.getRange('D2:D1000').insertCheckboxes();
  akses.setColumnWidth(1, 260); akses.setColumnWidth(2, 200); akses.setColumnWidth(3, 150); akses.setColumnWidth(5, 260);

  REKAP_SHEETS.forEach(function (nama) { sheetRekap(nama); });
  sheetTamu();

  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('RAHASIA')) props.setProperty('RAHASIA', Utilities.getUuid() + Utilities.getUuid());
  SpreadsheetApp.getUi && ss.toast('Sheet Akses dan Rekap siap. Lanjutkan dengan Terapkan → Deployment baru.', 'SOBAT TARU', 8);
}

// Ambil sheet rekap; dibuat otomatis (dengan judul kolom) bila belum ada.
function sheetRekap(nama) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(nama);
  if (!sh && nama === REKAP_UMUM) {
    var lama = ss.getSheetByName(REKAP_LAMA);
    if (lama) { lama.setName(REKAP_UMUM); sh = lama; }
  }
  if (!sh) sh = ss.insertSheet(nama);
  if (sh.getLastRow() === 0) {
    sh.appendRow(REKAP_KOLOM);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, REKAP_KOLOM.length).setFontWeight('bold').setBackground('#0b4f44').setFontColor('#ffffff');
  }
  return sh;
}

function sheetTamu() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_TAMU);
  if (sh) return sh;
  sh = ss.insertSheet(SHEET_TAMU);
  sh.appendRow(TAMU_KOLOM);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, TAMU_KOLOM.length).setFontWeight('bold').setBackground('#0b4f44').setFontColor('#ffffff');
  sh.getRange('G2:G5000').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STATUS_PILIHAN, true).setAllowInvalid(false)
    .setHelpText('Blokir: akun tidak dapat mencetak apa pun. Izinkan: akses sesuai profil.').build());
  sh.setColumnWidth(1, 240); sh.setColumnWidth(2, 180); sh.setColumnWidth(8, 220);
  return sh;
}

// Daftar email yang diblokir disimpan di cache (5 menit) agar pemeriksaan tidak membaca sheet setiap kali.
// Cache dikosongkan otomatis saat kolom Status di Buku Tamu diubah (lihat onEdit).
function daftarBlokir() {
  var cache = CacheService.getScriptCache(), hit = cache.get('blokir');
  if (hit !== null) return JSON.parse(hit);
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_TAMU), list = [];
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 7).getValues().forEach(function (r) {
      if (String(r[6]).trim().toLowerCase() === 'blokir') list.push(String(r[0]).trim().toLowerCase());
    });
  }
  cache.put('blokir', JSON.stringify(list), 300);
  return list;
}
function onEdit(e) {
  try {
    if (e && e.range && e.range.getSheet().getName() === SHEET_TAMU) CacheService.getScriptCache().remove('blokir');
  } catch (err) {}
}

// Dicatat hanya saat pengguna benar-benar masuk (bukan setiap pembaruan profil di latar).
function catatTamu(p) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = sheetTamu(), now = new Date();
    var cell = sh.getRange('A:A').createTextFinder(p.email).matchEntireCell(true).matchCase(false).findNext();
    if (cell && cell.getRow() > 1) {
      var r = cell.getRow(), n = Number(sh.getRange(r, 6).getValue()) || 0;
      sh.getRange(r, 2, 1, 1).setValue(p.nama);
      sh.getRange(r, 3, 1, 1).setValue(p.profil);
      sh.getRange(r, 5, 1, 2).setValues([[now, n + 1]]);
    } else {
      var at = sh.getLastRow() + 1;
      sh.getRange(at, 1, 1, 3).setNumberFormat('@');
      sh.getRange(at, 1, 1, 7).setValues([[p.email, p.nama, p.profil, now, now, 1, 'Izinkan']]);
      sh.getRange(at, 4, 1, 2).setNumberFormat('dd/MM/yyyy HH:mm');
    }
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- Endpoint ---------------- */
function doPost(e) {
  var body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return json({ok: false, pesan: 'Permintaan tidak valid.'}); }
  try {
    if (body.aksi === 'profil') return json(aksiProfil(body));
    if (body.aksi === 'catat') return json(aksiCatat(body));
    return json({ok: false, pesan: 'Aksi tidak dikenal.'});
  } catch (err) {
    return json({ok: false, pesan: String(err && err.message || err)});
  }
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  try {
    if (p.aksi === 'cek') return json(aksiCek(p));
    return json({ok: true, layanan: 'SOBAT TARU akses cetak'});
  } catch (err) {
    return json({ok: false, pesan: String(err && err.message || err)});
  }
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------------- Identitas Google ---------------- */
// Token akses dari Google Identity Services diperiksa langsung ke Google: harus diterbitkan untuk
// aplikasi SOBAT TARU (CLIENT_ID), masih berlaku, dan emailnya terverifikasi.
function akun(token) {
  if (!token || typeof token !== 'string' || token.length > 4096) throw new Error('Silakan masuk dengan Google terlebih dahulu.');
  var cache = CacheService.getScriptCache();
  var key = 'tk_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token)).slice(0, 40);
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token), {muteHttpExceptions: true});
  if (res.getResponseCode() !== 200) throw new Error('Sesi Google berakhir. Silakan masuk lagi.');
  var info = JSON.parse(res.getContentText());
  if (info.aud !== CLIENT_ID && info.azp !== CLIENT_ID) throw new Error('Token bukan untuk SOBAT TARU.');
  if (!info.email || String(info.email_verified) !== 'true') throw new Error('Email akun Google belum terverifikasi.');
  var out = {email: String(info.email).toLowerCase()};
  var ttl = Math.max(30, Math.min(600, Number(info.expires_in) || 0) - 30);
  cache.put(key, JSON.stringify(out), ttl);
  return out;
}

// Profil menurut sheet Akses saja (tanpa melihat status Blokir). Inilah yang ditulis di kolom Profil Buku Tamu,
// sehingga kolom Profil tidak ikut berubah menjadi "Diblokir"; status blokir cukup terlihat di kolom Status.
function profilDari(email, namaGoogle) {
  var p = profilAkses(email, namaGoogle);
  if (daftarBlokir().indexOf(email) >= 0) return {email: p.email, nama: p.nama, profil: 'Diblokir', izin: [], dasar: p.profil};
  return p;
}
function profilAkses(email, namaGoogle) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_AKSES);
  var rows = sh ? sh.getDataRange().getValues() : [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (String(r[0]).trim().toLowerCase() !== email) continue;
    var aktif = r[3] === '' || r[3] === true || String(r[3]).toUpperCase() === 'TRUE';
    var profil = String(r[2]).trim();
    if (!aktif || !PROFIL[profil]) break;
    return {email: email, nama: String(r[1]).trim() || namaGoogle || email, profil: profil, izin: PROFIL[profil]};
  }
  return {email: email, nama: namaGoogle || email, profil: 'Umum', izin: PROFIL['Umum']};
}

function aksiProfil(b) {
  var a = akun(b.token);
  var p = profilDari(a.email, teks(b.nama, 80));
  if (b.masuk) { try { catatTamu({email: p.email, nama: p.nama, profil: p.dasar || p.profil}); } catch (err) {} }
  return {ok: true, email: p.email, nama: p.nama, profil: p.profil, izin: p.izin};
}

/* ---------------- Catat cetakan ---------------- */
function aksiCatat(b) {
  var a = akun(b.token);
  var p = profilDari(a.email, teks(b.nama, 80));
  var j = JENIS[b.jenis];
  if (!j) throw new Error('Jenis cetak tidak dikenal.');
  if (p.izin.indexOf(j.izin) < 0) return {ok: false, ditolak: true, profil: p.profil, pesan: 'Profil ' + p.profil + ' tidak dapat ' + j.label + '.'};
  var d = b.data || {};
  var row = {
    desa: teks(d.desa, 80), kecamatan: teks(d.kecamatan, 80), koordinat: teks(d.koordinat, 60),
    luas: Number(d.luas) > 0 ? Math.round(Number(d.luas) * 100) / 100 : '', ket: teks(d.ket, 200)
  };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var now = new Date(), tahun = Utilities.formatDate(now, 'Asia/Makassar', 'yyyy');
    var props = PropertiesService.getScriptProperties(), k = 'NOMOR_' + tahun;
    var n = Number(props.getProperty(k) || 0) + 1;
    props.setProperty(k, String(n));
    var noreg = PREFIX + '-' + tahun + '-' + ('0000' + n).slice(-5);
    var kode = tandaTangan([noreg, p.email, j.label, row.desa, row.kecamatan, row.koordinat, row.luas]);
    var sh = sheetRekap(j.sheet);
    // Baris ditulis sebagai teks biasa (format @) agar isian tidak pernah dibaca sebagai rumus.
    var at = sh.getLastRow() + 1;
    sh.getRange(at, 1, 1, REKAP_KOLOM.length).setNumberFormat('@');
    sh.getRange(at, 2).setNumberFormat('dd/MM/yyyy HH:mm:ss');
    sh.getRange(at, 10).setNumberFormat('#,##0.##');
    sh.getRange(at, 1, 1, REKAP_KOLOM.length).setValues([[noreg, now, p.email, p.nama, p.profil, j.label, row.desa, row.kecamatan, row.koordinat, row.luas, row.ket, kode]]);
    return {ok: true, noreg: noreg, kode: kode, waktu: now.toISOString(), nama: p.nama, email: p.email, profil: p.profil, jenis: j.label};
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- Cek keaslian (halaman verifikasi QR) ---------------- */
function aksiCek(q) {
  var no = teks(q.no, 30).toUpperCase();
  if (!/^[A-Z]+-\d{4}-\d{3,}$/.test(no)) return {ok: true, terdaftar: false};
  // Nomor register dicari di semua sheet rekap (termasuk nomor lama sebelum rekap dipisah).
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = null, cell = null;
  REKAP_SHEETS.concat([REKAP_LAMA]).some(function (nama) {
    var s = ss.getSheetByName(nama);
    var c = s && s.getRange('A:A').createTextFinder(no).matchEntireCell(true).findNext();
    if (c) { sh = s; cell = c; return true; }
    return false;
  });
  if (!cell) return {ok: true, terdaftar: false, noreg: no};
  var r = sh.getRange(cell.getRow(), 1, 1, REKAP_KOLOM.length).getValues()[0];
  var kode = tandaTangan([r[0], r[2], r[5], r[6], r[7], r[8], r[9]]);
  var cocok = !q.k || String(q.k).toUpperCase() === kode;
  return {
    ok: true, terdaftar: true, sah: cocok && kode === String(r[11]), noreg: r[0],
    waktu: r[1] instanceof Date ? r[1].toISOString() : String(r[1]),
    pencetak: r[3], email: samarkan(r[2]), profil: r[4], jenis: r[5],
    desa: r[6], kecamatan: r[7], koordinat: r[8], luas: r[9], keterangan: r[10]
  };
}

function tandaTangan(parts) {
  var rahasia = PropertiesService.getScriptProperties().getProperty('RAHASIA');
  if (!rahasia) throw new Error('Jalankan fungsi siapkan() terlebih dahulu.');
  var sig = Utilities.computeHmacSha256Signature(parts.map(function (x) { return String(x == null ? '' : x); }).join('|'), rahasia);
  return sig.slice(0, 5).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('').toUpperCase();
}

function samarkan(email) {
  var s = String(email || ''), at = s.indexOf('@');
  if (at < 1) return s;
  return s.charAt(0) + '***' + s.slice(at);
}

function teks(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max || 100);
}
