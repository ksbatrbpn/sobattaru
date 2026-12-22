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
 * Akses SHP di Google Drive kantor memakai login yang sama. Saat profil dibaca, skrip memeriksa apakah
 * email itu termasuk orang yang dibagikan folder SHP (DRIVE_FOLDER_ID) lalu mengirim drive: true/false.
 * Menambah/mencabut petugas cukup lewat tombol Bagikan di folder itu (terbaca paling lambat 5 menit).
 * Setelah memperbarui skrip ini, jalankan fungsi `ujiAksesDrive` sekali dari editor dan izinkan akses
 * Google Drive, lalu perbarui deployment. Akun pemilik skrip harus pemilik/editor folder SHP.
 *
 * Mengatur akses: isi sheet "Akses" (Email, Nama, Profil, Aktif). Email yang tidak ada di sana
 * otomatis berprofil "Umum" (hanya Cetak Ringkas). Tidak perlu mengubah kode.
 *
 * Bidang bermasalah disimpan di FILE Google Sheet TERPISAH, agar petugas pengisi data sengketa tidak
 * dapat membuka atau mengubah sheet Akses. Cara pasang (sekali saja):
 *   a. Di editor Apps Script ini, pilih fungsi `buatFileBidangBermasalah` lalu Jalankan. Fungsi membuat file
 *      "SOBAT TARU – Bidang Bermasalah" di Drive Anda dan mencatat ID-nya di Properti skrip (BM_SHEET_ID).
 *      URL file tampil di Log eksekusi. (Bila sudah punya file sendiri: jalankan `pasangFileBidangBermasalah`
 *      setelah mengisi ID-nya di fungsi itu.)
 *   b. Bagikan file itu (Editor) hanya kepada petugas pengisi data sengketa. Jangan bagikan file Akses ini.
 *   c. Perbarui deployment (Kelola deployment → Edit → Versi baru).
 * Kolom: NIB (cukup 5 digit terakhir), Kecamatan, Desa/Kelurahan, Status, Keterangan, Selesai.
 * Saat pengguna yang sudah masuk (semua profil kecuali Diblokir) mengunggah SHP berisi lebih dari satu bidang,
 * SOBAT TARU mengirim kunci bidang di SHP itu dan Apps Script hanya mengembalikan bidang yang tercatat.
 * Profil Umum hanya menerima status; Keterangan hanya untuk profil pegawai. Pengguna yang belum masuk
 * tidak menerima data ini. Centang kolom Selesai bila masalahnya sudah selesai.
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
// Folder Google Drive berisi ZIP SHP kantor (sama dengan FOLDER_ID di js/drive-shp.js).
var DRIVE_FOLDER_ID = '1nVtNV6fEqvFB0taMM7-GJZphP46rFV3u';
var DRIVE_CACHE_DETIK = 300;
// Bidang bermasalah (sengketa, konflik, perkara, blokir, sita). Hanya dibaca oleh profil yang punya izin 'bermasalah'.
var SHEET_BM = 'Bidang Bermasalah';
var BM_KOLOM = ['NIB', 'Kecamatan', 'Desa/Kelurahan', 'Status', 'Keterangan', 'Selesai', 'Dicatat oleh', 'Tanggal Dicatat'];
var BM_STATUS = ['Sengketa', 'Konflik', 'Perkara', 'Blokir', 'Sita', 'Lainnya'];
// Batas pengaman agar register tidak dapat disedot lewat API: satu permintaan paling banyak sekitar
// satu kecamatan, dan tiap akun paling banyak BM_BATAS_JAM pemeriksaan per jam.
var BM_MAKS_NIB = 30000;
var BM_BATAS_JAM = 30;
// Jumlah bidang yang boleh diperiksa per akun dalam 6 jam (± beberapa kecamatan).
var BM_BATAS_6JAM = 100000;

// Izin tiap profil. "Umum" berlaku untuk semua akun yang tidak terdaftar di sheet Akses.
var PROFIL = {
// 'bermasalah' = melihat tanda bidang bermasalah (sheet "Bidang Bermasalah") di peta; bukan izin cetak.
// 'bm_edit' = membuka dashboard dan mengubah sheet Bidang Bermasalah. 'admin' = dashboard admin penuh.
  'Umum':           ['ringkas', 'bermasalah'],
  'Pegawai Kantah': ['ringkas', 'lengkap', 'bermasalah', 'bm_edit'],
  'Peta Analisis':  ['ringkas', 'lengkap', 'analisis', 'bermasalah', 'bm_edit'],
  'Telaah Spasial': ['ringkas', 'lengkap', 'telaah', 'bermasalah', 'bm_edit'],
  'Semua':          ['ringkas', 'lengkap', 'analisis', 'telaah', 'bermasalah', 'bm_edit'],
  'Admin':          ['ringkas', 'lengkap', 'analisis', 'telaah', 'bermasalah', 'bm_edit', 'admin'],
  'Diblokir':       []
};
var PROFIL_PILIHAN = ['Pegawai Kantah', 'Peta Analisis', 'Telaah Spasial', 'Semua', 'Admin'];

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

// Sheet Bidang Bermasalah ada di file terpisah (ID di Properti skrip BM_SHEET_ID), bukan di file Akses ini.
function fileBermasalah() {
  var id = PropertiesService.getScriptProperties().getProperty('BM_SHEET_ID');
  if (!id) throw new Error('File Bidang Bermasalah belum dipasang. Jalankan buatFileBidangBermasalah() di Apps Script.');
  return SpreadsheetApp.openById(id);
}

// Jalankan sekali dari editor: membuat file terpisah, menyiapkan sheet, dan mencatat ID-nya.
function buatFileBidangBermasalah() {
  var props = PropertiesService.getScriptProperties(), lama = props.getProperty('BM_SHEET_ID');
  if (lama) { Logger.log('File Bidang Bermasalah sudah terpasang: https://docs.google.com/spreadsheets/d/' + lama); return; }
  var ss = SpreadsheetApp.create('SOBAT TARU – Bidang Bermasalah');
  var pertama = ss.getSheets()[0];
  siapkanSheetBermasalah(ss);
  if (pertama.getName() !== SHEET_BM) ss.deleteSheet(pertama);
  props.setProperty('BM_SHEET_ID', ss.getId());
  Logger.log('File Bidang Bermasalah dibuat: ' + ss.getUrl() + ' — bagikan (Editor) hanya kepada petugas pengisi data sengketa.');
}

// Bila sudah punya file sendiri: isi ID file (bagian URL di antara /d/ dan /edit), lalu jalankan sekali.
function pasangFileBidangBermasalah() {
  var id = 'ISI_ID_FILE_DI_SINI';
  var ss = SpreadsheetApp.openById(id);
  siapkanSheetBermasalah(ss);
  PropertiesService.getScriptProperties().setProperty('BM_SHEET_ID', id);
  Logger.log('File Bidang Bermasalah terpasang: ' + ss.getUrl());
}

function sheetBermasalah() {
  return siapkanSheetBermasalah(fileBermasalah());
}

// Kolom NIB berformat teks agar NIB 14 digit tidak berubah menjadi notasi ilmiah.
function siapkanSheetBermasalah(ss) {
  var sh = ss.getSheetByName(SHEET_BM);
  if (sh) return sh;
  sh = ss.insertSheet(SHEET_BM);
  sh.appendRow(BM_KOLOM);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, BM_KOLOM.length).setFontWeight('bold').setBackground('#9b1c1c').setFontColor('#ffffff');
  sh.getRange('A2:A10000').setNumberFormat('@');
  sh.getRange('D2:D10000').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(BM_STATUS, true).setAllowInvalid(true)
    .setHelpText('Jenis masalah bidang. Boleh diisi teks lain bila tidak ada di daftar.').build());
  sh.getRange('F2:F10000').insertCheckboxes();
  sh.getRange('H2:H10000').setNumberFormat('dd/MM/yyyy');
  sh.setColumnWidth(1, 170); sh.setColumnWidth(2, 140); sh.setColumnWidth(3, 170); sh.setColumnWidth(4, 110); sh.setColumnWidth(5, 340); sh.setColumnWidth(7, 160);
  sh.getRange('A1').setNote('Cukup 5 digit terakhir NIB (NIB lengkap juga boleh). Bidang dicocokkan dari 5 digit terakhir NIB + Desa/Kelurahan + Kecamatan, jadi kedua kolom wilayah wajib diisi sesuai nama di SHP.');
  sh.getRange('F1').setNote('Centang bila masalah sudah selesai: bidang tidak lagi ditandai merah. Baris tanpa centang tetap ditandai.');
  return sh;
}

// NIB → hanya angka. Angka dari sel bernilai number ditulis tanpa notasi ilmiah.
function nibAngka(v) {
  if (typeof v === 'number') return isFinite(v) ? v.toFixed(0) : '';
  return String(v == null ? '' : v).replace(/\D/g, '');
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
    if (body.aksi === 'bermasalah') return json(aksiBermasalah(body));
    if (body.aksi === 'kunjungan') return json(aksiKunjungan(body));
    if (DASHBOARD_AKSI[body.aksi]) return json(DASHBOARD_AKSI[body.aksi](body));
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

function profilDari(email, namaGoogle) {
  if (daftarBlokir().indexOf(email) >= 0) return {email: email, nama: namaGoogle || email, profil: 'Diblokir', izin: []};
  // Pemilik skrip (akun yang men-deploy) selalu Admin, agar dashboard tidak pernah terkunci.
  if (email === emailPemilik()) return {email: email, nama: namaGoogle || email, profil: 'Admin', izin: PROFIL['Admin']};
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
  // Admin dapat menutup sementara akses akun Umum (yang tidak terdaftar di sheet Akses) dari dashboard.
  if (pengaturan().umumDitutup) return {email: email, nama: namaGoogle || email, profil: 'Diblokir', izin: [], alasan: 'umum-ditutup'};
  return {email: email, nama: namaGoogle || email, profil: 'Umum', izin: PROFIL['Umum']};
}

function aksiProfil(b) {
  var a = akun(b.token);
  var p = profilDari(a.email, teks(b.nama, 80));
  if (b.masuk) { try { catatTamu(p); } catch (err) {} try { catatMasuk(p); } catch (err) {} }
  return {ok: true, email: p.email, nama: p.nama, profil: p.profil, izin: p.izin, alasan: p.alasan || '', drive: p.profil === 'Diblokir' ? false : aksesDrive(p.email)};
}

/* ---------------- Akses SHP di Google Drive kantor ---------------- */
// Daftar email yang dibagikan folder SHP (pemilik, editor, pelihat/komentator). Disimpan 5 menit.
// null = folder tidak dapat dibaca skrip (belum diizinkan / bukan pemilik), sehingga aplikasi tidak menebak.
function anggotaDrive() {
  var cache = CacheService.getScriptCache(), hit = cache.get('drive_anggota');
  if (hit) return JSON.parse(hit);
  var out = null;
  try {
    var f = DriveApp.getFolderById(DRIVE_FOLDER_ID), emails = [];
    var akses = f.getSharingAccess();
    var publik = akses === DriveApp.Access.ANYONE || akses === DriveApp.Access.ANYONE_WITH_LINK;
    var pemilik = f.getOwner();
    if (pemilik) emails.push(pemilik.getEmail());
    f.getEditors().concat(f.getViewers()).forEach(function (u) { emails.push(u.getEmail()); });
    out = {publik: publik, email: emails.map(function (e) { return String(e || '').trim().toLowerCase(); }).filter(String)};
  } catch (err) {
    console.warn('Folder SHP tidak dapat dibaca: ' + err);
    return null;
  }
  cache.put('drive_anggota', JSON.stringify(out), DRIVE_CACHE_DETIK);
  return out;
}
function aksesDrive(email) {
  var a = anggotaDrive();
  if (!a) return null;
  return a.publik || a.email.indexOf(String(email || '').toLowerCase()) >= 0;
}
// Jalankan sekali dari editor setelah memperbarui skrip, untuk memberi izin Drive dan memeriksa folder.
function ujiAksesDrive() {
  CacheService.getScriptCache().remove('drive_anggota');
  var a = anggotaDrive();
  if (!a) { Logger.log('Folder SHP tidak dapat dibaca. Pastikan akun pemilik skrip adalah pemilik/editor folder ' + DRIVE_FOLDER_ID); return; }
  Logger.log('Folder SHP terbaca. ' + a.email.length + ' akun punya akses' + (a.publik ? ' (folder masih publik!)' : '') + ':\n' + a.email.join('\n'));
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

/* ---------------- Bidang bermasalah ---------------- */
// Kunci pencocokan: 5 digit terakhir NIB + desa/kelurahan + kecamatan (nama dinormalkan).
// Contoh: "00012|KUANG|TALIWANG". NIB lengkap (≥ 10 digit) yang sama persis juga dianggap cocok.
function namaWilayah(v) {
  return String(v == null ? '' : v).toUpperCase()
    .replace(/^\s*(KECAMATAN|KEC|DESA|DS|KELURAHAN|KEL)(\.|\s)+/, '')
    .replace(/[^A-Z0-9]/g, '');
}
function nib5(d) { d = String(d || ''); return d ? ('00000' + d).slice(-5) : ''; }
function kunciBidang(nibDigit, desa, kec) {
  var n = nib5(nibDigit), ds = namaWilayah(desa), kc = namaWilayah(kec);
  return n && ds && kc ? n + '|' + ds + '|' + kc : '';
}

// Masukan: kunci (5 digit NIB|desa|kecamatan) dan NIB lengkap bidang pada SHP yang sedang dibuka.
// Keluaran: hanya bidang yang tercatat dan belum selesai.
function aksiBermasalah(b) {
  var a = akun(b.token);
  var p = profilDari(a.email, teks(b.nama, 80));
  if (p.izin.indexOf('bermasalah') < 0) return {ok: false, ditolak: true, profil: p.profil, pesan: 'Profil ' + p.profil + ' tidak dapat melihat bidang bermasalah.'};
  var kunci = Array.isArray(b.kunci) ? b.kunci : [], nibs = Array.isArray(b.nib) ? b.nib : [];
  if (kunci.length > BM_MAKS_NIB || nibs.length > BM_MAKS_NIB) throw new Error('SHP terlalu besar untuk diperiksa sekaligus. Unggah per kecamatan atau per desa.');
  var cache = CacheService.getScriptCache(), ck = 'bmj_' + a.email, n = Number(cache.get(ck) || 0);
  if (n >= BM_BATAS_JAM) return {ok: false, pesan: 'Pemeriksaan bidang bermasalah sudah ' + n + ' kali dalam satu jam terakhir. Coba lagi nanti.'};
  var dk = 'bmd_' + a.email, total = Number(cache.get(dk) || 0), jumlah = Math.max(kunci.length, nibs.length);
  if (total + jumlah > BM_BATAS_6JAM) return {ok: false, pesan: 'Batas pemeriksaan bidang bermasalah untuk akun ini sudah tercapai. Coba lagi beberapa jam lagi.'};
  cache.put(ck, String(n + 1), 3600);
  cache.put(dk, String(total + jumlah), 21600);
  // Keterangan (isi perkara/nama pihak) hanya untuk pegawai; profil Umum hanya melihat status.
  var pegawai = p.izin.indexOf('lengkap') >= 0;
  var cariKunci = {}, cariNib = {};
  kunci.forEach(function (k) { k = String(k || ''); if (k.length <= 200) cariKunci[k] = true; });
  nibs.forEach(function (n) { var d = nibAngka(n); if (d.length >= 10 && d.length <= 20) cariNib[d] = true; });
  var sh = sheetBermasalah(), daftar = [];
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues().forEach(function (r) {
      var d = nibAngka(r[0]);
      if (!d) return;
      var selesai = r[5] === true || /^(true|ya|selesai)$/i.test(String(r[5]).trim());
      if (selesai) return;
      var k = kunciBidang(d, r[2], r[1]);
      var cocokKunci = k && cariKunci[k], cocokNib = d.length >= 10 && cariNib[d];
      if (!cocokKunci && !cocokNib) return;
      daftar.push({kunci: cocokKunci ? k : '', nib: cocokNib ? d : '', nib5: nib5(d), kecamatan: teks(r[1], 80), desa: teks(r[2], 80), status: teks(r[3], 40) || 'Bermasalah', ket: pegawai ? teks(r[4], 300) : ''});
    });
  }
  return {ok: true, profil: p.profil, daftar: daftar, waktu: new Date().toISOString()};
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

/* ================================================================
 * Dashboard SOBAT TARU (dashboard.html)
 *
 *  - Semua profil pegawai (izin 'bm_edit'): melihat & mengubah sheet Bidang Bermasalah.
 *  - Profil Admin (izin 'admin', serta pemilik skrip): mengelola sheet Akses dan status Buku Tamu,
 *    menutup sementara akses Umum, dan melihat infografis kunjungan, Telaah Spasial, Peta Analisis.
 * Setiap perubahan dari dashboard dicatat di sheet "Log Admin".
 * Setelah memperbarui skrip, jalankan `siapkanDashboard` sekali dari editor, lalu perbarui deployment.
 * ================================================================ */
var SHEET_MASUK = 'Log Masuk';
var MASUK_KOLOM = ['Waktu', 'Email', 'Profil'];
var SHEET_KUNJUNGAN = 'Kunjungan Harian';
var KUNJUNGAN_KOLOM = ['Tanggal', 'Kunjungan', 'HP', 'Desktop'];
var SHEET_LOG_ADMIN = 'Log Admin';
var LOG_ADMIN_KOLOM = ['Waktu', 'Email', 'Aksi', 'Rincian'];
var TZ = 'Asia/Makassar';
var DASH_VERSI = '1';

function emailPemilik() {
  var cache = CacheService.getScriptCache(), hit = cache.get('pemilik');
  if (hit !== null) return hit;
  var e = '';
  try { e = String(Session.getEffectiveUser().getEmail() || '').toLowerCase(); } catch (err) {}
  cache.put('pemilik', e, 21600);
  return e;
}

var _pengaturan = null;
function pengaturan() {
  if (_pengaturan) return _pengaturan;
  try { _pengaturan = JSON.parse(PropertiesService.getScriptProperties().getProperty('PENGATURAN') || '{}'); } catch (err) { _pengaturan = {}; }
  return _pengaturan;
}

function sheetDenganKolom(nama, kolom, warna) {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(nama);
  if (sh) return sh;
  sh = ss.insertSheet(nama);
  sh.appendRow(kolom);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, kolom.length).setFontWeight('bold').setBackground(warna || '#0b4f44').setFontColor('#ffffff');
  return sh;
}

// Sheet tambahan dan dropdown profil "Admin". Dipanggil otomatis sekali; boleh juga dijalankan manual dari editor.
function siapkanDashboard() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var akses = ss.getSheetByName(SHEET_AKSES);
  if (akses) {
    akses.getRange('C2:C1000').setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(PROFIL_PILIHAN, true).setAllowInvalid(false)
        .setHelpText('Pilih profil akses. Akun yang tidak terdaftar otomatis berprofil Umum. Admin = dashboard admin.').build());
  }
  sheetDenganKolom(SHEET_MASUK, MASUK_KOLOM);
  sheetDenganKolom(SHEET_KUNJUNGAN, KUNJUNGAN_KOLOM).getRange('A:A').setNumberFormat('@');
  sheetDenganKolom(SHEET_LOG_ADMIN, LOG_ADMIN_KOLOM, '#5b3a00');
  sheetTamu();
  PropertiesService.getScriptProperties().setProperty('DASH_VERSI', DASH_VERSI);
  Logger.log('Dashboard siap. Pemilik skrip (selalu Admin): ' + emailPemilik());
}
function pastikanDashboard() {
  if (PropertiesService.getScriptProperties().getProperty('DASH_VERSI') === DASH_VERSI) return;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('DASH_VERSI') !== DASH_VERSI) siapkanDashboard();
  } finally { lock.releaseLock(); }
}

// Nilai dari dashboard ditulis sebagai teks; awalan = + - @ diberi tanda kutip agar tidak dibaca sebagai rumus.
function sel(v, max) {
  var t = teks(v, max);
  return /^[=+\-@]/.test(t) ? "'" + t : t;
}
function tgl(v) {
  if (v instanceof Date) return v.toISOString();
  return v === '' || v == null ? '' : String(v);
}
function emailSah(v) {
  var e = String(v || '').trim().toLowerCase();
  if (!/^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/.test(e) || e.length > 120) throw new Error('Alamat email tidak valid.');
  return e;
}
// Baris pertama setelah data terakhir. getLastRow() tidak dipakai karena kotak centang kosong
// (mis. kolom Aktif/Selesai yang dipasang sampai baris 1000/10000) ikut dihitung sebagai isi.
function barisSetelahData(sh, kolom) {
  var last = sh.getLastRow();
  if (last < 2) return 2;
  var v = sh.getRange(2, 1, last - 1, kolom).getValues();
  for (var i = v.length - 1; i >= 0; i--) {
    for (var j = 0; j < kolom; j++) if (String(v[i][j]).trim() !== '') return i + 3;
  }
  return 2;
}

function catatAdmin(email, aksi, rincian) {
  try { CacheService.getScriptCache().remove('dash_stat'); } catch (err) {}
  try {
    var sh = sheetDenganKolom(SHEET_LOG_ADMIN, LOG_ADMIN_KOLOM, '#5b3a00'), at = sh.getLastRow() + 1;
    sh.getRange(at, 2, 1, 3).setNumberFormat('@');
    sh.getRange(at, 1, 1, 4).setValues([[new Date(), email, aksi, sel(rincian, 400)]]);
    sh.getRange(at, 1).setNumberFormat('dd/MM/yyyy HH:mm:ss');
  } catch (err) { console.warn('Log Admin gagal: ' + err); }
}

// Setiap kali akun benar-benar masuk (untuk grafik login harian).
function catatMasuk(p) {
  var sh = sheetDenganKolom(SHEET_MASUK, MASUK_KOLOM), at = sh.getLastRow() + 1;
  sh.getRange(at, 2, 1, 2).setNumberFormat('@');
  sh.getRange(at, 1, 1, 3).setValues([[new Date(), p.email, p.profil]]);
  sh.getRange(at, 1).setNumberFormat('dd/MM/yyyy HH:mm');
}

// Penghitung kunjungan anonim: satu kali per sesi peramban, tanpa email/nama/IP.
function aksiKunjungan(b) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(4000)) return {ok: false};
  try {
    var sh = sheetDenganKolom(SHEET_KUNJUNGAN, KUNJUNGAN_KOLOM), hari = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    var hp = b && b.perangkat === 'hp' ? 1 : 0, last = sh.getLastRow();
    if (last > 1 && String(sh.getRange(last, 1).getDisplayValue()) === hari) {
      var r = sh.getRange(last, 2, 1, 3).getValues()[0];
      sh.getRange(last, 2, 1, 3).setValues([[(Number(r[0]) || 0) + 1, (Number(r[1]) || 0) + hp, (Number(r[2]) || 0) + (1 - hp)]]);
    } else {
      sh.getRange(last + 1, 1).setNumberFormat('@');
      sh.getRange(last + 1, 1, 1, 4).setValues([[hari, 1, hp, 1 - hp]]);
    }
    return {ok: true};
  } finally { lock.releaseLock(); }
}

/* ---------- Pintu masuk dashboard ---------- */
function penggunaDashboard(b, perlu) {
  var a = akun(b.token);
  var p = profilDari(a.email, teks(b.nama, 80));
  if (p.izin.indexOf(perlu) < 0) {
    var e = new Error(perlu === 'admin' ? 'Fitur ini khusus admin SOBAT TARU.' : 'Dashboard hanya untuk akun pegawai yang terdaftar di sheet Akses.');
    throw e;
  }
  pastikanDashboard();
  return p;
}

var DASHBOARD_AKSI = {
  dash_muat: function (b) {
    var p = penggunaDashboard(b, 'bm_edit'), admin = p.izin.indexOf('admin') >= 0;
    var out = {ok: true, saya: {email: p.email, nama: p.nama, profil: p.profil, admin: admin, pemilik: p.email === emailPemilik()}, bm: daftarBm()};
    if (admin) {
      out.profilPilihan = PROFIL_PILIHAN;
      out.izinProfil = PROFIL;
      out.akses = daftarAkses();
      out.tamu = daftarTamu();
      out.pengaturan = {umumDitutup: !!pengaturan().umumDitutup};
      out.statistik = statistik();
    }
    out.waktu = new Date().toISOString();
    return out;
  },

  dash_akses_simpan: function (b) {
    var p = penggunaDashboard(b, 'admin');
    var email = emailSah(b.email), profil = String(b.profil || '').trim();
    if (PROFIL_PILIHAN.indexOf(profil) < 0) throw new Error('Profil tidak dikenal.');
    var aktif = b.aktif !== false;
    var lock = LockService.getScriptLock(); lock.waitLock(15000);
    try {
      var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_AKSES);
      var rows = sh.getDataRange().getValues(), at = 0;
      for (var i = 1; i < rows.length; i++) if (String(rows[i][0]).trim().toLowerCase() === email) { at = i + 1; break; }
      var baru = !at;
      if (baru) at = barisSetelahData(sh, 3);
      sh.getRange(at, 1, 1, 3).setNumberFormat('@');
      sh.getRange(at, 5).setNumberFormat('@');
      sh.getRange(at, 1, 1, 3).setValues([[email, sel(b.nama, 80), profil]]);
      sh.getRange(at, 4).insertCheckboxes().setValue(aktif);
      sh.getRange(at, 5).setValue(sel(b.catatan, 200));
      catatAdmin(p.email, baru ? 'Tambah akses' : 'Ubah akses', email + ' → ' + profil + (aktif ? '' : ' (nonaktif)'));
    } finally { lock.releaseLock(); }
    return {ok: true, akses: daftarAkses()};
  },

  dash_akses_hapus: function (b) {
    var p = penggunaDashboard(b, 'admin'), email = emailSah(b.email);
    var lock = LockService.getScriptLock(); lock.waitLock(15000);
    try {
      var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_AKSES), rows = sh.getDataRange().getValues(), n = 0;
      for (var i = rows.length - 1; i >= 1; i--) if (String(rows[i][0]).trim().toLowerCase() === email) { sh.deleteRow(i + 1); n++; }
      if (!n) throw new Error('Email tidak ada di sheet Akses.');
      catatAdmin(p.email, 'Hapus akses', email + ' → kembali Umum');
    } finally { lock.releaseLock(); }
    return {ok: true, akses: daftarAkses()};
  },

  dash_tamu_status: function (b) {
    var p = penggunaDashboard(b, 'admin'), email = emailSah(b.email), status = String(b.status || '');
    if (STATUS_PILIHAN.indexOf(status) < 0) throw new Error('Status harus Izinkan atau Blokir.');
    if (status === 'Blokir' && (email === p.email || email === emailPemilik())) throw new Error('Akun admin ini tidak dapat diblokir dari dashboard.');
    var lock = LockService.getScriptLock(); lock.waitLock(15000);
    try {
      var sh = sheetTamu();
      var cell = sh.getRange('A:A').createTextFinder(email).matchEntireCell(true).matchCase(false).findNext();
      if (cell && cell.getRow() > 1) {
        sh.getRange(cell.getRow(), 7).setValue(status);
        if (b.catatan != null) sh.getRange(cell.getRow(), 8).setValue(sel(b.catatan, 200));
      } else {
        var at = sh.getLastRow() + 1;
        sh.getRange(at, 1, 1, 3).setNumberFormat('@');
        sh.getRange(at, 1, 1, 8).setValues([[email, '', '', '', '', 0, status, sel(b.catatan, 200)]]);
      }
      CacheService.getScriptCache().remove('blokir');
      catatAdmin(p.email, status === 'Blokir' ? 'Blokir akun' : 'Buka blokir', email);
    } finally { lock.releaseLock(); }
    return {ok: true, tamu: daftarTamu()};
  },

  dash_pengaturan: function (b) {
    var p = penggunaDashboard(b, 'admin');
    var cfg = pengaturan();
    cfg.umumDitutup = !!b.umumDitutup;
    PropertiesService.getScriptProperties().setProperty('PENGATURAN', JSON.stringify(cfg));
    catatAdmin(p.email, cfg.umumDitutup ? 'Tutup akses Umum' : 'Buka akses Umum', '');
    return {ok: true, pengaturan: {umumDitutup: cfg.umumDitutup}};
  },

  dash_bm_simpan: function (b) {
    var p = penggunaDashboard(b, 'bm_edit');
    var nib = nibAngka(b.nib);
    if (nib.length < 5 || nib.length > 20) throw new Error('NIB minimal 5 digit (angka).');
    var kec = sel(b.kecamatan, 80), desa = sel(b.desa, 80);
    if (!kec || !desa) throw new Error('Kecamatan dan Desa/Kelurahan wajib diisi.');
    var row = [nib, kec, desa, sel(b.status, 40) || 'Lainnya', sel(b.ket, 500), !!b.selesai, p.email, new Date()];
    var lock = LockService.getScriptLock(); lock.waitLock(15000);
    try {
      var sh = sheetBermasalah(), at = Number(b.baris) || 0;
      if (at) {
        if (at < 2 || at > sh.getLastRow()) throw new Error('Baris tidak ditemukan. Muat ulang data.');
        if (nibAngka(sh.getRange(at, 1).getValue()) !== nibAngka(b.nibLama)) throw new Error('Data di sheet sudah berubah. Muat ulang lalu coba lagi.');
      } else {
        at = barisSetelahData(sh, 5);
      }
      sh.getRange(at, 1).setNumberFormat('@');
      sh.getRange(at, 1, 1, 5).setValues([row.slice(0, 5)]);
      sh.getRange(at, 6).insertCheckboxes().setValue(row[5]);
      sh.getRange(at, 7, 1, 2).setValues([row.slice(6)]);
      sh.getRange(at, 8).setNumberFormat('dd/MM/yyyy');
      catatAdmin(p.email, b.baris ? 'Ubah bidang bermasalah' : 'Tambah bidang bermasalah', nib + ' ' + desa + ', ' + kec + ' — ' + row[3] + (row[5] ? ' (selesai)' : ''));
    } finally { lock.releaseLock(); }
    return {ok: true, bm: daftarBm()};
  },

  dash_bm_hapus: function (b) {
    var p = penggunaDashboard(b, 'admin');
    var lock = LockService.getScriptLock(); lock.waitLock(15000);
    try {
      var sh = sheetBermasalah(), at = Number(b.baris) || 0;
      if (at < 2 || at > sh.getLastRow()) throw new Error('Baris tidak ditemukan. Muat ulang data.');
      var r = sh.getRange(at, 1, 1, 4).getValues()[0];
      if (nibAngka(r[0]) !== nibAngka(b.nib)) throw new Error('Data di sheet sudah berubah. Muat ulang lalu coba lagi.');
      sh.deleteRow(at);
      catatAdmin(p.email, 'Hapus bidang bermasalah', nibAngka(r[0]) + ' ' + r[2] + ', ' + r[1] + ' — ' + r[3]);
    } finally { lock.releaseLock(); }
    return {ok: true, bm: daftarBm()};
  }
};

/* ---------- Data untuk dashboard ---------- */
function daftarAkses() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_AKSES), out = [];
  if (!sh || sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues().forEach(function (r) {
    var email = String(r[0]).trim().toLowerCase();
    if (!email) return;
    out.push({email: email, nama: teks(r[1], 80), profil: teks(r[2], 40), aktif: r[3] === '' || r[3] === true || String(r[3]).toUpperCase() === 'TRUE', catatan: teks(r[4], 200)});
  });
  return out;
}

function daftarTamu() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_TAMU), out = [];
  if (!sh || sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, 8).getValues().forEach(function (r) {
    var email = String(r[0]).trim().toLowerCase();
    if (!email) return;
    out.push({email: email, nama: teks(r[1], 80), profil: teks(r[2], 40), pertama: tgl(r[3]), terakhir: tgl(r[4]), jumlah: Number(r[5]) || 0, status: teks(r[6], 20) || 'Izinkan', catatan: teks(r[7], 200)});
  });
  out.sort(function (a, b) { return String(b.terakhir).localeCompare(String(a.terakhir)); });
  return out.slice(0, 3000);
}

function daftarBm() {
  var out = [];
  var sh;
  try { sh = sheetBermasalah(); } catch (err) { return {siap: false, pesan: String(err.message || err), daftar: []}; }
  if (sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 8).getValues().forEach(function (r, i) {
      var nib = nibAngka(r[0]);
      if (!nib && !String(r[1]).trim() && !String(r[2]).trim()) return;
      out.push({baris: i + 2, nib: nib, kecamatan: teks(r[1], 80), desa: teks(r[2], 80), status: teks(r[3], 40), ket: teks(r[4], 500),
        selesai: r[5] === true || /^(true|ya|selesai)$/i.test(String(r[5]).trim()), oleh: teks(r[6], 120), tanggal: tgl(r[7])});
    });
  }
  return {siap: true, daftar: out};
}

/* ---------- Infografis ---------- */
function kunciBulan(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM'); }
function kunciHari(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }
function sebagaiTanggal(v) {
  if (v instanceof Date) return v;
  var m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0));
  var d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}
function deretBulan(n) {
  var out = [], d = new Date();
  d.setDate(1);
  for (var i = n - 1; i >= 0; i--) { var x = new Date(d.getFullYear(), d.getMonth() - i, 1); out.push(kunciBulan(x)); }
  return out;
}
function deretHari(n) {
  var out = [], now = new Date();
  for (var i = n - 1; i >= 0; i--) out.push(kunciHari(new Date(now.getTime() - i * 86400000)));
  return out;
}
function teratas(obj, n) {
  return Object.keys(obj).map(function (k) { return [k, obj[k]]; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, n || 10);
}
function tambah(obj, k, n) { if (!k) return; obj[k] = (obj[k] || 0) + (n == null ? 1 : n); }

function ringkasRekap(nama) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nama);
  var bulan = deretBulan(12), perBulan = {}, kec = {}, desa = {}, petugas = {}, jenis = {};
  bulan.forEach(function (k) { perBulan[k] = 0; });
  var total = 0, bulanIni = 0, hari30 = 0, luas = 0, batas30 = Date.now() - 30 * 86400000, kBulanIni = kunciBulan(new Date());
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 10).getValues().forEach(function (r) {
      if (!String(r[0]).trim()) return;
      total++;
      var d = sebagaiTanggal(r[1]);
      if (d) {
        var kb = kunciBulan(d);
        if (kb in perBulan) perBulan[kb]++;
        if (kb === kBulanIni) bulanIni++;
        if (d.getTime() >= batas30) hari30++;
      }
      tambah(kec, String(r[7]).trim() || '(tanpa kecamatan)');
      if (String(r[6]).trim()) tambah(desa, String(r[6]).trim() + (String(r[7]).trim() ? ', ' + String(r[7]).trim() : ''));
      tambah(petugas, String(r[3]).trim() || String(r[2]).trim());
      tambah(jenis, String(r[5]).trim());
      luas += Number(r[9]) || 0;
    });
  }
  return {total: total, bulanIni: bulanIni, hari30: hari30, luas: Math.round(luas),
    perBulan: bulan.map(function (k) { return [k, perBulan[k]]; }),
    perKecamatan: teratas(kec, 12), perDesa: teratas(desa, 10), perPetugas: teratas(petugas, 10), perJenis: teratas(jenis, 8)};
}

function ringkasKunjungan() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), hari = deretHari(60), idx = {};
  var harian = hari.map(function (k, i) { idx[k] = i; return {tgl: k, kunjungan: 0, hp: 0, desktop: 0, masuk: 0}; });
  var total = 0, totalHp = 0, sejak = '';
  var kj = ss.getSheetByName(SHEET_KUNJUNGAN);
  if (kj && kj.getLastRow() > 1) {
    kj.getRange(2, 1, kj.getLastRow() - 1, 4).getDisplayValues().forEach(function (r) {
      var k = String(r[0]).trim(), n = Number(r[1]) || 0;
      if (!k) return;
      if (!sejak) sejak = k;
      total += n; totalHp += Number(r[2]) || 0;
      if (k in idx) { var h = harian[idx[k]]; h.kunjungan += n; h.hp += Number(r[2]) || 0; h.desktop += Number(r[3]) || 0; }
    });
  }
  var lm = ss.getSheetByName(SHEET_MASUK), masukSejak = '';
  if (lm && lm.getLastRow() > 1) {
    var mulai = Math.max(2, lm.getLastRow() - 20000);
    lm.getRange(mulai, 1, lm.getLastRow() - mulai + 1, 1).getValues().forEach(function (r) {
      var d = sebagaiTanggal(r[0]); if (!d) return;
      var k = kunciHari(d);
      if (!masukSejak) masukSejak = k;
      if (k in idx) harian[idx[k]].masuk++;
    });
  }
  // Buku Tamu: seluruh akun yang pernah masuk.
  var tamu = ss.getSheetByName(SHEET_TAMU), akunTotal = 0, aktif7 = 0, aktif30 = 0, masukTotal = 0, diblokir = 0, profil = {}, baru = {};
  var bulan = deretBulan(12); bulan.forEach(function (k) { baru[k] = 0; });
  var now = Date.now();
  if (tamu && tamu.getLastRow() > 1) {
    tamu.getRange(2, 1, tamu.getLastRow() - 1, 7).getValues().forEach(function (r) {
      if (!String(r[0]).trim()) return;
      akunTotal++;
      masukTotal += Number(r[5]) || 0;
      if (String(r[6]).trim().toLowerCase() === 'blokir') diblokir++;
      tambah(profil, String(r[2]).trim() || 'Umum');
      var t = sebagaiTanggal(r[4]);
      if (t) { if (now - t.getTime() <= 7 * 86400000) aktif7++; if (now - t.getTime() <= 30 * 86400000) aktif30++; }
      var p = sebagaiTanggal(r[3]);
      if (p) { var kb = kunciBulan(p); if (kb in baru) baru[kb]++; }
    });
  }
  return {total: total, totalHp: totalHp, sejak: sejak, masukSejak: masukSejak, harian: harian,
    akun: {total: akunTotal, aktif7: aktif7, aktif30: aktif30, masukTotal: masukTotal, diblokir: diblokir,
      perProfil: teratas(profil, 10), baruPerBulan: bulan.map(function (k) { return [k, baru[k]]; })}};
}

function ringkasBm() {
  var d = daftarBm().daftar, status = {}, kec = {}, aktif = 0;
  d.forEach(function (r) { if (r.selesai) return; aktif++; tambah(status, r.status || 'Lainnya'); tambah(kec, r.kecamatan || '(tanpa kecamatan)'); });
  return {total: d.length, aktif: aktif, selesai: d.length - aktif, perStatus: teratas(status, 8), perKecamatan: teratas(kec, 10)};
}

function statistik() {
  var cache = CacheService.getScriptCache(), hit = cache.get('dash_stat');
  if (hit) return JSON.parse(hit);
  var out = {kunjungan: ringkasKunjungan(), telaah: ringkasRekap('Rekap Telaah Spasial'), analisis: ringkasRekap('Rekap Peta Analisis'),
    umum: ringkasRekap(REKAP_UMUM), bm: ringkasBm(), dibuat: new Date().toISOString()};
  try { cache.put('dash_stat', JSON.stringify(out), 120); } catch (err) {}
  return out;
}

// Jalankan dari editor untuk memeriksa dashboard tanpa membuka web.
function ujiDashboard() {
  pastikanDashboard();
  CacheService.getScriptCache().remove('dash_stat');
  var s = statistik();
  Logger.log('Pemilik/Admin: ' + emailPemilik());
  Logger.log('Akses: ' + daftarAkses().length + ' baris, Buku Tamu: ' + daftarTamu().length + ' akun, Bidang bermasalah: ' + daftarBm().daftar.length);
  Logger.log('Kunjungan tercatat: ' + s.kunjungan.total + ', Telaah: ' + s.telaah.total + ', Peta Analisis: ' + s.analisis.total + ', Cetak umum: ' + s.umum.total);
}
