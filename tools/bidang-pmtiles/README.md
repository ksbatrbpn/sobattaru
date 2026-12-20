# bidang-pmtiles

Program Windows satu berkas untuk layer **Bidang Tanah** SOBAT TARU. Masukannya ZIP Shapefile bidang tanah,
termasuk ZIP per kecamatan di dalam ZIP. Keluarannya `bidang.pmtiles`. Tidak perlu GDAL, Python, atau tippecanoe.

**Unduh:** [bidang-pmtiles.exe](https://github.com/ksbatrbpn/sobattaru/releases/download/alat-bidang-pmtiles/bidang-pmtiles.exe)

## Cara pakai

1. Seret ZIP SHP (boleh beberapa sekaligus) ke ikon `bidang-pmtiles.exe`.
2. Jendela hitam menampilkan jumlah bidang per kecamatan, lalu `bidang.pmtiles` muncul di folder yang sama dengan ZIP.
3. Unggah `bidang.pmtiles` ke folder Drive SOBAT TARU. Untuk memperbarui, timpa berkas lama lewat
   **Kelola versi > Upload versi baru** di Drive agar ID berkasnya tetap, sehingga petugas tidak perlu memilih ulang.

Windows SmartScreen bisa memperingatkan karena program belum bertanda tangan digital. Pilih **Info selengkapnya > Tetap jalankan**.

## Pilihan baris perintah

```
bidang-pmtiles "SHP SUMBAWA BARAT.zip" -o bidang.pmtiles --tanggal 2026-12-19 --kolom NIB,TIPEHAK,LUASTERTUL --tanpa-jeda
```

- `--tanggal` tanggal data yang tampil di layer. Default: hari ini (WITA).
- `--kolom` kolom DBF yang boleh ikut ke tile. Default: variasi NIB, jenis/nomor hak, luas, desa/kelurahan, kecamatan,
  penggunaan. Kolom lain, termasuk nama pemegang hak, dibuang.
- Proyeksi dibaca dari `.prj`: WGS84 geografis, UTM, dan TM-3 (Transverse Mercator). Datum dianggap WGS84/DGN95.

## Rincian teknis

Tile zoom 14–16 (MVT v2, gzip), satu layer `bidang`, poligon tidak dipotong per tile, id bidang sama di semua zoom.
Detail zoom 16 memakai extent 16384, sekitar 4 cm. Berkas mengikuti PMTiles v3 dengan direktori daun bila perlu.
Data bidang tidak pernah disimpan di repo ini.
