# LibreDWG (WebAssembly) untuk pembaca DWG/DXF

Salinan apa adanya dari paket npm `@mlightcad/libredwg-web@0.9.16`
(berkas `dist/libredwg-web.js`, `wasm/libredwg-web.js`, `wasm/libredwg-web.wasm`).

- Dipakai oleh `js/dwg-worker.js` untuk membaca gambar ukur DWG/DXF di peramban.
- Dimuat hanya saat pengguna mengunggah DWG/DXF (±8 MB, sekali unduh lalu tersimpan di cache peramban).
- Lisensi: GPL-3.0 (LibreDWG, GNU). Kode sumber: https://github.com/mlightcad/libredwg-web
  dan https://www.gnu.org/software/libredwg/

Memperbarui: `npm pack @mlightcad/libredwg-web@<versi>`, lalu salin ketiga berkas di atas
dengan struktur folder yang sama (`dist/` mengimpor `../wasm/libredwg-web.js`).
