# interfitur
Web Gis Informasi Ruang Kabupaten Sumbawa Barat

Versi ini menambahkan layer tematik **Kawasan Hutan Kemenhut (SIGAP)** ke
kelompok **Peta Tematik**. Data utama berupa poligon GeoJSON dari layanan Query
resmi SIGAP. Salinan raster tetap disimpan hanya sebagai cadangan ketika layanan
vektor bermasalah. Layer tidak aktif saat aplikasi dibuka.

Sumber:
https://geoportal.menlhk.go.id/server/rest/services/SIGAP_Interaktif/Kawasan_Hutan/MapServer

Sumber vektor:
https://geoportal.menlhk.go.id/server/rest/services/SIGAP_AnalisisSpasial/kh/MapServer/0

## Menjalankan dan memperbarui SIGAP

1. Klik dua kali pintasan `SOBAT TARU`.
2. Sobat Taru akan terbuka otomatis di browser.
3. Sistem mencoba sinkronisasi SIGAP secara otomatis saat dibuka.
4. Jika server SIGAP bermasalah, gunakan tombol **Sinkronkan SIGAP** untuk
   mencoba kembali.

Jika SIGAP tidak dapat dihubungi, aplikasi tetap memakai salinan peta terakhir.
Pintasan berjalan tanpa menampilkan jendela CMD.

## Fungsi SIGAP

- Legenda fungsi kawasan tersedia langsung pada layer.
- Klik peta menampilkan kategori, nama objek, nomor SK, dan keterangan.
- Analisis bidang memakai irisan poligon vektor dan menampilkan luas serta
  persentase setiap fungsi kawasan.
- Waktu pembaruan dan status sinkronisasi ditampilkan pada legenda.
- Hasil merupakan identifikasi awal dan perlu dikonfirmasi dengan dokumen
  penetapan kawasan hutan yang berlaku.

## GitHub Pages

Saat seluruh isi folder ini diunggah sebagai repositori GitHub:

- GitHub Actions menjalankan sinkronisasi SIGAP otomatis setiap 6 jam.
- Tombol **Sinkronkan** di web memeriksa status dan memuat ulang data terbaru
  tanpa membuka atau memindahkan pengguna ke repositori.
- Pengelola repositori tetap dapat menjalankan workflow **Sinkronkan SIGAP**
  secara manual dari GitHub bila membutuhkan pembaruan sumber segera.
- Jika SIGAP menolak koneksi, status kegagalan ditampilkan pada legenda dan
  data terakhir yang berhasil tetap digunakan.
- Layer SIGAP tidak aktif saat awal dibuka. Analisis SIGAP tetap bekerja dari
  GeoJSON yang dimuat di belakang layar meskipun layer visual belum dicentang.
- Perhitungan irisan memakai geometri vektor SIGAP skala 1:250.000. Raster hanya
  digunakan sebagai cadangan apabila data vektor gagal dimuat.

## Sinkronisasi layer dari Bale Ruang NTB

Layer RDTR Maluk, RDTR Taliwang, RTRW Sumbawa Barat, RTRW Provinsi NTB, LSD,
LP2B, LBS, KP2B dan PIPPIB 2025 diambil langsung dari repositori Bale Ruang NTB
(https://github.com/atrbpnproject/baleruangntb) dan disaring ke wilayah
Kabupaten Sumbawa Barat. Geometri dipakai apa adanya, tanpa penyederhanaan.

Layer **KP2B Provinsi NTB** (Kawasan Pertanian Pangan Berkelanjutan, bagian dari
RTRW Provinsi NTB 2024–2044) mempunyai kategori: pola ruang (`NAMOBJ`, mis.
*Kawasan Pertanian*) dan kode ketentuan khusus KP2B (`KP2B_2`, mis. *K02A*).
Kategori ini dipakai untuk warna dan legenda layer, ditampilkan pada hasil analisis
titik/bidang (beserta luas irisan per kategori), cetak PDF, Peta Telaah, dan Peta
Analisis. Kategori baru dari Bale Ruang otomatis mendapat warna dan baris legenda
sendiri.

- GitHub Actions **Sinkronkan Bale Ruang** memeriksa Bale Ruang setiap 6 jam
  dan hanya memperbarui data bila Bale Ruang berubah.
- Workflow juga bisa dijalankan manual dari tab **Actions**, atau dipicu dari
  Bale Ruang lewat `repository_dispatch` dengan tipe `baleruang-updated`.
- Bila jumlah fitur suatu layer turun drastis (di bawah 30% data lama), data
  lama dipertahankan dan alasannya dicatat di `data/baleruang_status.json`.
- Sinkron manual di komputer: `python scripts/sync_baleruang.py`
  (atau `--source "D:\DATA KSB\APLIKASI\BALE-RUANG-NTB-GITHUB"` untuk memakai
  salinan lokal Bale Ruang).

## Kunci fitur (password)

**Cetak Peta Analisis** dan **Peta Telaah Spasial** meminta password sebelum dibuka.
Password tidak ditulis di kode: `js/kunci-fitur.js` hanya menyimpan garam (salt) dan hash
PBKDF2-SHA256 (120.000 iterasi). Setelah benar, kunci tetap terbuka sampai tab ditutup.
Lima kali salah berturut-turut membuat dialog menunggu 30 detik.

Karena aplikasi berjalan di peramban, kunci ini adalah penghalang wajar, bukan keamanan
setara server. Untuk mengganti password, jalankan (ganti `PASSWORD_BARU`):

```
node -e 'const c=require("crypto"),s=c.randomBytes(16).toString("hex");console.log("SALT",s,"HASH",c.pbkdf2Sync(process.argv[1],Buffer.from(s,"hex"),120000,32,"sha256").toString("hex"))' 'PASSWORD_BARU'
```

lalu salin nilai SALT dan HASH ke `js/kunci-fitur.js`.

## Profil akses cetak (Google Sheet)

Semua jenis cetak wajib masuk dengan akun Google (hanya nama dan email). Profil
akun dibaca dari Google Sheet lewat Apps Script (`apps-script/akses-cetak.gs`):

| Profil | Cetak Ringkas | Cetak hasil analisis lengkap & Cetak 1 Halaman | Peta Analisis | Peta Telaah Spasial | Tanda bidang bermasalah |
|---|---|---|---|---|---|
| Umum (otomatis, tidak terdaftar) | ✓ | | | | ✓ (status saja) |
| Pegawai Kantah | ✓ | ✓ | | | ✓ |
| Peta Analisis | ✓ | ✓ | ✓ | | ✓ |
| Telaah Spasial | ✓ | ✓ | | ✓ | ✓ |
| Semua | ✓ | ✓ | ✓ | ✓ | ✓ |

- **Cetak Ringkas** berisi rekap hasil analisis seperti di panel dan peta lokasi
  bidang/titik di atas Google Satellite, tanpa overlay layer.
- Sheet **Akses**: Email, Nama, Profil (dropdown), Aktif. Menambah atau mencabut
  akses cukup mengubah baris di sheet, tanpa mengubah kode.
- Sheet **Rekap Umum** (Cetak Ringkas, cetak lengkap, Cetak 1 Halaman), **Rekap Peta Analisis**, dan **Rekap Telaah Spasial**: terisi otomatis setiap kali mencetak (no. register, waktu,
  email, profil, jenis cetak, desa, kecamatan, koordinat, luas, keterangan,
  kode verifikasi).
- Sheet **Buku Tamu**: setiap akun yang masuk (termasuk Umum) beserta waktu
  pertama/terakhir masuk dan jumlah masuk. Ubah kolom **Status** menjadi `Blokir`
  untuk menutup semua akses cetak akun tersebut (berlaku dalam beberapa detik).
- Cetak Ringkas, cetak lengkap, dan Cetak 1 Halaman memuat nomor register dan QR
  ke `verifikasi.html` untuk cek keaslian. Peta Analisis dan Peta Telaah Spasial
  mengikuti format juknis tanpa QR, tetapi tetap dicatat di sheet rekap. Cetakan yang gagal dicatat diberi tanda air "DRAF – TIDAK TERDAFTAR".

## Bidang bermasalah (sengketa, perkara, blokir)

Rekap disimpan di **file Google Sheet terpisah** ("SOBAT TARU – Bidang Bermasalah"), bukan di file
Akses, agar petugas pengisi data sengketa tidak dapat mengubah profil akses. Sheet **Bidang Bermasalah**
berisi kolom NIB, Kecamatan, Desa/Kelurahan, Status (dropdown: Sengketa, Konflik, Perkara, Blokir, Sita,
Lainnya), Keterangan, dan Selesai.

Pemasangan (sekali): di editor Apps Script akses cetak jalankan `buatFileBidangBermasalah` (izinkan akses
Google Sheets yang diminta). File baru dibuat di Drive pemilik skrip, ID-nya dicatat di Properti skrip
`BM_SHEET_ID`, dan URL-nya tampil di Log eksekusi. Bagikan file itu (Editor) hanya kepada petugas
pengisi data sengketa, lalu perbarui deployment (Versi baru). Apps Script tetap berjalan sebagai pemilik,
jadi file Akses tidak perlu dibagikan kepada mereka.

- Saat SHP bidang sedesa/sekecamatan diunggah (Eksplorasi Bidang), SOBAT TARU mengirim kunci tiap
  bidang di SHP itu ke Apps Script. Yang dikembalikan hanya NIB yang tercatat dan belum dicentang
  **Selesai**; isi sheet selebihnya tidak pernah dikirim ke peramban.
- Bidang yang cocok diwarnai merah tebal, diberi label status di daftar bidang, dan muncul kotak
  peringatan (klik untuk menuju bidang). Memilih bidang tersebut memunculkan kartu peringatan di
  panel hasil analisis; bidang digitasi/unggahan yang bertampalan dengan bidang bermasalah juga diberi peringatan.
- Peta Telaah Spasial: bidang sandingan bermasalah bergaris merah (pratinjau dan cetakan, dengan
  legenda), dan butir Hasil Analisis ditambah otomatis (bisa disunting/dihapus).
- Peta Analisis: kotak peringatan di dialog dan butir pertimbangan otomatis (bisa disunting/dihapus).
- Untuk semua akun yang sudah masuk dengan Google (izin `bermasalah`, kecuali akun yang diblokir di
  Buku Tamu). Profil Umum hanya menerima status (mis. "Sengketa"); kolom Keterangan hanya dikirim ke
  profil pegawai. Pengguna yang belum masuk tidak menerima data ini; tanda dihapus saat keluar atau sesi berakhir.
- Pengaman: satu pemeriksaan paling banyak 30.000 bidang (± satu kecamatan) dan tiap akun paling banyak
  30 pemeriksaan per jam serta 100.000 bidang per 6 jam, agar register tidak mudah disedot lewat API.
- Pemeriksaan berjalan setiap kali SHP berisi lebih dari satu poligon dibuka di Eksplorasi Bidang
  (tidak harus sedesa); SHP satu bidang tidak diperiksa.
- Pencocokan memakai kunci **5 digit terakhir NIB + Desa/Kelurahan + Kecamatan**, sehingga di sheet cukup
  ditulis 5 digit terakhir NIB (NIB lengkap juga boleh). Nama wilayah tidak peka huruf besar/kecil, spasi,
  tanda baca, dan awalan "Desa"/"Kel."/"Kec.". Bila sheet berisi NIB lengkap, NIB yang sama persis juga
  dianggap cocok walaupun nama wilayahnya berbeda. Kolom NIB, desa, dan kecamatan SHP dibaca dari Pemetaan atribut.

Pemasangan: ikuti petunjuk di kepala `apps-script/akses-cetak.gs`, lalu isi
`SCRIPT_URL` di `js/akses-cetak.js` dengan URL aplikasi web (berakhiran `/exec`).
Selama `SCRIPT_URL` kosong, cetak berjalan seperti sebelumnya dan Peta Analisis /
Peta Telaah memakai password. Aplikasi OAuth di Google Auth Platform perlu berstatus
**Production** agar semua akun Gmail dapat masuk.

## Peta Telaah Spasial

Menu **Eksplorasi Bidang** memiliki tombol **Buat Peta Telaah Spasial** pada kartu bidang
terpilih, serta **Buat Peta Telaah Spasial** dan **Telaah dari Excel Koordinat** di Pusat Analisis Data.

1. Unggah ZIP SHP bidang di sekitar lokasi (lebih dari satu poligon) lewat Unggah SHP/KML.
2. Pilih sumber bidang yang ditelaah:
   - **Dari SHP (NIB)**: pilih NIB pada daftar, peta, atau kolom NIB di dialog.
   - **Dari Excel koordinat**: untuk bidang yang belum diukur/belum ber-NIB. Unduh template
     (`.xlsx`, kolom No, X, Y, Keterangan), isi titik batas berurutan, lalu unggah
     (`.xlsx`, `.xls`, atau `.csv`, maks 5 MB dan 2.000 titik). Sistem koordinat dideteksi
     otomatis (UTM 50S, TM-3 50.1/50.2, geografis desimal, atau derajat-menit-detik) dan bisa
     dipilih manual. Titik di luar Sumbawa Barat ditolak; poligon yang memotong dirinya diberi peringatan.
   - **Gambar DWG**: untuk bidang baru yang baru berupa gambar ukur CAD (belum ada di KKP,
     belum ber-NIB). Lihat bagian *Gambar Ukur DWG/DXF* di bawah. SHP tidak wajib.
   - **Bidang sekitar (sandingan)**: SHP sedesa, bidang lain di gambar DWG, keduanya, atau tidak
     ditampilkan. Pada pilihan SHP + DWG, bidang DWG yang sama dengan bidang SHP tidak digambar dua kali.
     Bidang sandingan DWG dicetak biru putus-putus; label teksnya tersembunyi kecuali dicentang.
3. Isi jenis permohonan, nama pemohon, luas tekstual, penelaah, dan pejabat yang mengetahui.
4. Butir **Hasil Analisis** disusun otomatis dari kawasan hutan (SIGAP), PIPPIB, pola ruang
   (RDTR/RTRW), LSD, LP2B, sempadan, selisih luas, dan tumpang tindih dengan bidang lain di SHP.
   Semua butir bisa disunting.
5. Pilih **tema tata letak** (Tema 1 — Original, atau Tema 2 — Rapi dengan kop, peta indeks
   kecamatan, grid derajat dan UTM, legenda dua kolom) dan **ukuran kertas** (A4, F4, A3, A2;
   lanskap).
6. Halaman yang dicetak: latar citra, latar pola ruang, dan satu halaman untuk setiap faktor
   pembatas selain RTRW yang beririsan dengan bidang (LSD, LP2B, PIPPIB, kawasan hutan,
   sempadan sungai/pantai). Setiap halaman bisa dimatikan sebelum mencetak.
7. Cetak dengan ukuran kertas yang sama, margin tidak ada, skala 100%.

Bidang lain di SHP tampil sebagai Bidang Sandingan berlabel NIB (5 digit terakhir atau lengkap).
Nama penelaah, pejabat, kantor, tema, dan kertas diingat di perangkat untuk cetakan berikutnya.

## Gambar Ukur DWG/DXF

Untuk telaah bidang yang belum ada di SHP KKP karena baru berupa gambar ukur CAD.

1. Unggah berkas `.dwg` atau `.dxf` lewat **Unggah SHP/KML** (atau seret ke layar, menu
   **Alat → Gambar Ukur DWG/DXF**, atau tombol **Gambar DWG** di dialog Peta Telaah).
   Berkas dibaca di perangkat dengan LibreDWG WebAssembly (`js/vendor/libredwg`, ±8 MB, dimuat
   hanya saat dipakai); tidak dikirim ke server.
2. Bidang dibentuk otomatis dari garis batas: LINE dan polyline yang saling bersambung,
   polyline tertutup, dan HATCH. Layer batas dipilih otomatis (layer `020100`/bernama bidang,
   lalu layer garis lain yang menambah bidang berlabel) dan bisa diubah di **Pengaturan gambar**.
3. Koordinat gambar dideteksi otomatis (TM-3 50.1/50.2, UTM 50S, geografis) dan bisa dipilih
   manual. Gambar dengan koordinat lokal (bukan TM-3/UTM) tidak bisa ditumpangkan ke peta.
4. Teks di dalam bidang (nomor, NIB, nama pemilik) menjadi label dan bahan pencarian. Label DWG
   di peta **tersembunyi secara bawaan**; pilih *Label bidang* atau *Semua teks* untuk memunculkannya.
5. Panel **Gambar Ukur DWG** berisi pencarian bidang, daftar bidang, dan tombol **Analisis** serta
   **Peta Telaah Spasial** untuk bidang terpilih. Klik bidang biru di peta juga memilihnya.
   Bidang DWG tampil di atas SHP sedesa sehingga keduanya bisa ditumpangkan.

## Peta Analisis (Penatagunaan Tanah)

Alur: unggah SHP **poligon sedesa** lewat Unggah SHP/KML → klik satu bidang → di panel analisis
tekan **Cetak Peta Analisis** (di samping Cetak PDF analisis spasial).

1. **Langkah 1 — Pecah bidang.** Ketuk titik-titik di pratinjau untuk menggambar garis potong yang
   melintasi bidang, lalu **Potong**; ulangi sampai semua kavling terbentuk (**Urungkan potongan**
   bila keliru), atau gunakan **Bagi otomatis** (N kavling sama luas). Jenis tiap bagian bisa diubah
   menjadi Jalan (fasum). Bidang lain bisa dipilih lewat NIB, atau unggah rencana kavling
   (SHP .zip / KML / GeoJSON). Tekan **Selesai, lanjut ke analisis**; cetak baru aktif setelah ini.
   - **Luas target** — untuk sketsa pecah dengan luas perkiraan: gambar garis kira-kira sesuai
     sketsa, isi luas yang diinginkan (m²). Sistem mencari posisi garis dengan pencarian biner,
     **menggeser garis sejajar** atau **memutar pada titik awal**, sampai bagian di satu sisi
     (pratinjau hijau, **Tukar sisi** untuk sisi lainnya) seluas target. Sisa bidang menjadi bagian
     lain; bagian terakhir menerima sisa luas. Tabel menampilkan target di bawah luas riil.
   - **Jalan/sungai** — gambar as jalan atau sungai dan isi lebarnya (m); jalur selebar itu
     dipotong dari bidang menjadi satu bagian Jalan (fasum) atau Sungai.
2. **Langkah 2 — Analisis dan cetak.** Bagian kavling yang beririsan dengan LSD, kawasan hutan,
   PIPPIB, sempadan sungai/pantai, zona **Badan Jalan RDTR** (rencana jalan; opsional LP2B) menjadi
   **Tidak Tersedia** (arsir biru). Luas irisan total dijumlahkan dari tiap bagian sehingga sama dengan angka per kavling.
   Arahan fungsi kawasan, LSD, fasum, jumlah kavling, dasar validasi, pertimbangan, dan kesimpulan
   (Disetujui / Disetujui Sebagian / Tidak Disetujui) disusun otomatis dan bisa disunting.
   Cetak satu halaman A4/F4/A3 tegak dengan tata letak dokumen Kantah KSB.
   Bingkai peta hitam tebal; label koordinat UTM (mT/mU) di keempat sisi, di luar bingkai.
   Tanggal otomatis tanggal peta dibuat. Dasar validasi memakai nama peraturan terverifikasi
   (RTRW: Perda KSB No. 11/2020; RDTR Kawasan Industri Maluk: Perbup Sumbawa Barat No. 4/2023);
   teksnya bisa disunting dan suntingan baris pertama diingat untuk peta berikutnya.
   **Tata letak peta**: *Fleksibel* (bawaan) meninggikan peta bila keterangan/pertimbangan pendek
   sehingga ada ruang kosong (skala otomatis ikut menyesuaikan); *Tetap* memakai ukuran peta tetap.

Jalan dari data Jaringan Jalan KSB; jalan lingkungan dan sungai dilengkapi dari OpenStreetMap bila
tersambung internet.

## Ambil SHP dari Google Drive kantor

Di kotak **Unggah SHP/KML** ada tombol **Ambil SHP dari Google Drive kantor** (`js/drive-shp.js`).

**Satu login untuk cetak dan Drive.** Tombol ini memakai login Google yang sama dengan profil akses cetak
(scope `openid email profile drive.file` diminta sekaligus). Saat profil dibaca, Apps Script memeriksa
apakah email itu termasuk orang yang dibagikan folder SHP, lalu kotak unggah menampilkan
"Akun ini punya akses SHP di Google Drive kantor" atau "Akun ini tidak punya akses SHP…" (tombol Drive
dinonaktifkan; unggah dari perangkat tetap bisa). Tersedia tautan **Ganti akun** dan **Keluar**.
Setelah memperbarui `apps-script/akses-cetak.gs`, jalankan `ujiAksesDrive` sekali dari editor
(izinkan Google Drive) lalu perbarui deployment. Perubahan berbagi folder terbaca paling lambat 5 menit.
Petugas masuk dengan akun Google, memilih ZIP dari folder SOBAT TARU lewat Google Picker, lalu
ZIP diunduh langsung ke peramban dan diproses seperti unggah biasa. ZIP boleh berisi SHP langsung
atau berisi ZIP per kecamatan; bila ada lebih dari satu Shapefile, petugas memilih kecamatan yang dimuat.
Di Picker, beberapa ZIP kecamatan bisa dipilih sekaligus (Ctrl/Shift + klik); semuanya langsung dimuat.

ZIP yang sudah diunduh disimpan di peramban (IndexedDB, maks. 300 MB). Saat dipilih lagi, aplikasi hanya
mengecek versi berkas di Drive; ZIP diunduh ulang hanya bila berkas di Drive sudah diganti. Tombol
**Keluar** di bawah tombol Google Drive menghapus seluruh salinan tersimpan dari perangkat.

- Proyek Google Cloud: `sobat-taru`. Nilai `CLIENT_ID`, `API_KEY`, `APP_ID` dan ID folder ada di bagian
  `CONFIG` pada `js/drive-shp.js`. Client secret tidak dipakai dan jangan ditaruh di kode.
- Scope `drive.file`: aplikasi hanya bisa membuka berkas yang dipilih petugas di Picker.
- **Tambah petugas**: bagikan folder Drive SOBAT TARU ke Gmail tersebut sebagai Pelihat (selama status
  OAuth masih *Testing*, Gmail itu juga harus ada di *Google Auth Platform › Audience › Test users*).
- **Cabut akses**: hapus Gmail dari menu Bagikan folder Drive.
- Selama status OAuth masih *Testing*, peringatan "Google belum memverifikasi aplikasi ini" itu normal:
  pilih *Lanjutkan*. Login berlaku sekitar 1 jam per tab; setelah itu tombol akan meminta masuk lagi.
- API key dibatasi ke `https://ksbatrbpn.github.io/sobattaru/*`, jadi tombol ini hanya berfungsi di situs
  tersebut. Untuk uji di komputer lokal, tambahkan alamat localhost di pengaturan API key dan di
  *Authorized JavaScript origins* Client ID.

## Versi aplikasi otomatis

- Nomor versi dan tanggal pembaruan dihitung otomatis oleh workflow
  **Catat versi aplikasi** setiap kali ada merge ke `main`, lalu disimpan di
  `data/versi-aplikasi.json`.
- Aturannya: versi 1.5 (commit `f06e26f`, Agustus 2026) menjadi titik awal, dan
  setiap pembaruan aplikasi sesudahnya menaikkan versi 0.1 (1.9 → 2.0 → 2.1 …).
  Commit otomatis sinkronisasi data tidak dihitung.
- Splash screen menampilkan nomor versi saja; jendela **Tentang** dan
  **Informasi Data** menampilkan versi beserta hari, tanggal, dan jam (WITA)
  pembaruan terakhir.
- Saat versi berubah sejak terakhir dibuka di perangkat itu, splash menampilkan
  label **Baru** dan jendela **Apa yang baru** muncul sekali, berisi judul
  setiap update (diambil otomatis dari judul PR yang di-merge, maksimal 20 terbaru).
  Kunjungan pertama di perangkat baru tidak memunculkan jendela ini.
