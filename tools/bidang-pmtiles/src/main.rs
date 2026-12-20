//! SOBAT TARU — ubah ZIP Shapefile bidang tanah menjadi satu berkas `bidang.pmtiles`.
//!
//! Cara pakai di Windows: seret ZIP (atau beberapa ZIP) ke ikon `bidang-pmtiles.exe`.
//! Hasilnya `bidang.pmtiles` di folder yang sama dengan ZIP pertama.
//!
//! Baris perintah:
//!   bidang-pmtiles "SHP SUMBAWA BARAT.zip" [-o bidang.pmtiles] [--tanggal 2026-12-19]
//!                  [--kolom NIB,TIPEHAK,LUASTERTUL] [--tanpa-jeda]
//!
//! - ZIP boleh berisi SHP langsung atau ZIP per kecamatan (bertingkat sampai 5 lapis).
//! - Proyeksi dibaca dari .prj: WGS84 geografis, UTM, dan TM-3 (Transverse Mercator) didukung.
//! - Hanya kolom yang diizinkan yang ikut ke tile; nama pemegang hak dan kolom lain dibuang.
//! - Tile: zoom 14–16, tanpa pemotongan (poligon utuh di tiap tile), id bidang sama di semua zoom.
//!   Cocok dengan layer Bidang Tanah di js/bidang-tanah.js.

mod mvt;
mod pmtiles;
mod proj;

use std::collections::HashMap;
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};

pub const DEFAULT_FIELDS: &[&str] = &[
    "NIB", "NIBEL", "NIB_BARU", "TIPEHAK", "TIPE_HAK", "HAK", "JENISHAK", "JENIS_HAK", "NOHAK", "NO_HAK",
    "NOMORHAK", "LUASTERTUL", "LUAS_TERTULIS", "LUAS", "LUASPETA", "LUAS_PETA", "DESA", "KELURAHAN",
    "DESA_KEL", "KECAMATAN", "PENGGUNAAN",
];

#[derive(Clone, Debug)]
pub enum Val {
    Str(String),
    Num(f64),
}

pub struct Feature {
    pub id: u64,
    pub props: Vec<(String, Val)>,
    /// Poligon: [cincin luar, lubang...], tiap cincin titik (lon, lat) tertutup.
    pub polys: Vec<Vec<Vec<[f64; 2]>>>,
    pub bbox: [f64; 4],
}

struct ShpSet {
    label: String,
    stem: String,
    shp: Option<Vec<u8>>,
    shx: Option<Vec<u8>>,
    dbf: Option<Vec<u8>>,
    prj: Option<String>,
}

struct Opts {
    inputs: Vec<PathBuf>,
    out: Option<PathBuf>,
    tanggal: Option<String>,
    fields: Vec<String>,
    minzoom: u8,
    maxzoom: u8,
    pause: bool,
}

fn parse_args() -> Result<Opts, String> {
    let mut o = Opts { inputs: vec![], out: None, tanggal: None, fields: DEFAULT_FIELDS.iter().map(|s| s.to_string()).collect(), minzoom: 14, maxzoom: 16, pause: true };
    let mut it = std::env::args().skip(1);
    while let Some(a) = it.next() {
        match a.as_str() {
            "-o" | "--out" => o.out = Some(PathBuf::from(it.next().ok_or("-o butuh nama berkas")?)),
            "--tanggal" => o.tanggal = Some(it.next().ok_or("--tanggal butuh nilai, mis. 2026-12-19")?),
            "--kolom" | "--fields" => o.fields = it.next().ok_or("--kolom butuh daftar kolom")?.split(',').map(|s| s.trim().to_uppercase()).filter(|s| !s.is_empty()).collect(),
            "--minzoom" => o.minzoom = it.next().and_then(|v| v.parse().ok()).ok_or("--minzoom tidak valid")?,
            "--maxzoom" => o.maxzoom = it.next().and_then(|v| v.parse().ok()).ok_or("--maxzoom tidak valid")?,
            "--tanpa-jeda" | "--no-pause" => o.pause = false,
            "-h" | "--help" | "/?" => return Err(String::new()),
            _ => o.inputs.push(PathBuf::from(a)),
        }
    }
    if o.minzoom > o.maxzoom || o.maxzoom > 20 {
        return Err("Rentang zoom tidak valid.".into());
    }
    Ok(o)
}

const USAGE: &str = "SOBAT TARU - ubah ZIP Shapefile bidang tanah menjadi bidang.pmtiles

Cara paling mudah: seret ZIP SHP ke ikon bidang-pmtiles.exe.
Hasilnya bidang.pmtiles di folder yang sama, siap diunggah ke folder Drive SOBAT TARU.

Baris perintah:
  bidang-pmtiles \"SHP SUMBAWA BARAT.zip\" [-o bidang.pmtiles] [--tanggal 2026-12-19]
                 [--kolom NIB,TIPEHAK,LUASTERTUL] [--tanpa-jeda]";

fn main() {
    let code = match parse_args() {
        Err(e) => {
            if !e.is_empty() { eprintln!("{e}\n"); }
            println!("{USAGE}");
            pause(true);
            return;
        }
        Ok(o) => {
            let pause_after = o.pause;
            let r = if o.inputs.is_empty() { println!("{USAGE}"); Ok(()) } else { run(o) };
            let code = match r {
                Ok(()) => 0,
                Err(e) => { eprintln!("\nGAGAL: {e}"); 1 }
            };
            pause(pause_after);
            code
        }
    };
    std::process::exit(code);
}

fn pause(on: bool) {
    if !on { return; }
    print!("\nTekan Enter untuk menutup...");
    let _ = std::io::stdout().flush();
    let mut s = String::new();
    let _ = std::io::stdin().read_line(&mut s);
}

fn stem_of(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    match base.rfind('.') { Some(i) => base[..i].to_string(), None => base.to_string() }
}

fn kecamatan_label(trail: &[String], stem: &str) -> String {
    for p in trail.iter().rev() {
        if !p.to_lowercase().starts_with("shp ") && !p.is_empty() {
            return p.to_uppercase();
        }
    }
    let up = stem.to_uppercase();
    for pre in ["BIDANG_", "BIDANG ", "PERSIL_", "PBT_"] {
        if let Some(r) = up.strip_prefix(pre) { if !r.is_empty() { return r.to_string(); } }
    }
    up
}

fn scan_zip(bytes: Vec<u8>, trail: Vec<String>, depth: u32, out: &mut Vec<ShpSet>) -> Result<(), String> {
    let mut za = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("ZIP tidak terbaca: {e}"))?;
    let mut groups: HashMap<String, ShpSet> = HashMap::new();
    let mut nested: Vec<(String, Vec<u8>)> = vec![];
    for i in 0..za.len() {
        let mut f = za.by_index(i).map_err(|e| format!("ZIP rusak: {e}"))?;
        if f.is_dir() { continue; }
        let name = f.name().to_string();
        if name.split('/').any(|p| p.starts_with("__MACOSX") || p.starts_with('.')) { continue; }
        let lower = name.to_lowercase();
        let ext = lower.rsplit('.').next().unwrap_or("").to_string();
        if !["shp", "shx", "dbf", "prj", "zip"].contains(&ext.as_str()) { continue; }
        let mut buf = Vec::with_capacity(f.size() as usize);
        f.read_to_end(&mut buf).map_err(|e| format!("Gagal membaca {name}: {e}"))?;
        if ext == "zip" { nested.push((name, buf)); continue; }
        let key = lower[..lower.len() - ext.len() - 1].to_string();
        let st = stem_of(&name);
        let g = groups.entry(key).or_insert_with(|| ShpSet { label: String::new(), stem: st, shp: None, shx: None, dbf: None, prj: None });
        match ext.as_str() {
            "shp" => g.shp = Some(buf),
            "shx" => g.shx = Some(buf),
            "dbf" => g.dbf = Some(buf),
            "prj" => g.prj = Some(String::from_utf8_lossy(&buf).to_string()),
            _ => {}
        }
    }
    let mut keys: Vec<_> = groups.keys().cloned().collect();
    keys.sort();
    for k in keys {
        let mut g = groups.remove(&k).unwrap();
        if g.shp.is_none() { continue; }
        g.label = kecamatan_label(&trail, &g.stem);
        out.push(g);
    }
    if depth < 5 {
        nested.sort_by(|a, b| a.0.cmp(&b.0));
        for (name, buf) in nested {
            let mut t = trail.clone();
            t.push(stem_of(&name));
            if let Err(e) = scan_zip(buf, t, depth + 1, out) { eprintln!("  (lewati {name}: {e})"); }
        }
    }
    Ok(())
}

fn read_input(p: &Path, out: &mut Vec<ShpSet>) -> Result<(), String> {
    let lower = p.to_string_lossy().to_lowercase();
    if p.is_dir() {
        let mut items: Vec<_> = std::fs::read_dir(p).map_err(|e| e.to_string())?.filter_map(|e| e.ok()).map(|e| e.path()).collect();
        items.sort();
        for i in items {
            let l = i.to_string_lossy().to_lowercase();
            if l.ends_with(".zip") || l.ends_with(".shp") { read_input(&i, out)?; }
        }
        return Ok(());
    }
    if lower.ends_with(".zip") {
        let bytes = std::fs::read(p).map_err(|e| format!("Tidak bisa membuka {}: {e}", p.display()))?;
        return scan_zip(bytes, vec![], 0, out);
    }
    if lower.ends_with(".shp") {
        let base = p.with_extension("");
        let rd = |ext: &str| -> Option<Vec<u8>> {
            for e in [ext.to_string(), ext.to_uppercase()] {
                if let Ok(b) = std::fs::read(base.with_extension(&e)) { return Some(b); }
            }
            None
        };
        let stem = stem_of(&p.to_string_lossy());
        out.push(ShpSet {
            label: kecamatan_label(&[], &stem),
            stem,
            shp: Some(std::fs::read(p).map_err(|e| e.to_string())?),
            shx: rd("shx"),
            dbf: rd("dbf"),
            prj: rd("prj").map(|b| String::from_utf8_lossy(&b).to_string()),
        });
        return Ok(());
    }
    Err(format!("{} bukan ZIP atau SHP.", p.display()))
}

fn point_in_ring(p: [f64; 2], r: &[[f64; 2]]) -> bool {
    let mut inside = false;
    let mut j = r.len().wrapping_sub(1);
    for i in 0..r.len() {
        let (a, b) = (r[i], r[j]);
        if (a[1] > p[1]) != (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0] { inside = !inside; }
        j = i;
    }
    inside
}

fn close(mut r: Vec<[f64; 2]>) -> Vec<[f64; 2]> {
    if let (Some(f), Some(l)) = (r.first().copied(), r.last().copied()) { if f != l { r.push(f); } }
    r
}

/// Susun cincin luar & lubang dari shapefile menjadi poligon.
fn build_polys(rings: Vec<(bool, Vec<[f64; 2]>)>) -> Vec<Vec<Vec<[f64; 2]>>> {
    let mut polys: Vec<Vec<Vec<[f64; 2]>>> = vec![];
    let mut holes = vec![];
    for (outer, r) in rings {
        let r = close(r);
        if r.len() < 4 { continue; }
        if outer { polys.push(vec![r]); } else { holes.push(r); }
    }
    for h in holes {
        let target = polys.iter().position(|p| point_in_ring(h[0], &p[0]));
        match target {
            Some(i) => polys[i].push(h),
            None => polys.push(vec![h.into_iter().rev().collect()]), // lubang tanpa induk: anggap cincin luar
        }
    }
    polys
}

fn fmt_tanggal_hari_ini() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0) + 8 * 3600;
    let days = secs.div_euclid(86400);
    // Konversi hari sejak 1970 ke tanggal sipil (Howard Hinnant).
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    format!("{:04}-{:02}-{:02}", if m <= 2 { y + 1 } else { y }, m, d)
}

fn json_str(s: &str) -> String {
    let mut o = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            '\n' => o.push_str("\\n"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}

fn run(o: Opts) -> Result<(), String> {
    let t0 = std::time::Instant::now();
    println!("SOBAT TARU - konversi bidang tanah ke PMTiles\n");
    let mut sets = vec![];
    for p in &o.inputs {
        println!("Membaca {}", p.display());
        read_input(p, &mut sets)?;
    }
    if sets.is_empty() { return Err("Tidak ada berkas .shp di masukan.".into()); }

    let allow: Vec<String> = o.fields.iter().map(|s| s.to_uppercase()).collect();
    let mut feats: Vec<Feature> = vec![];
    let mut kec_list = vec![];
    let mut kolom: Vec<String> = vec!["KECAMATAN".into()];
    let mut next_id: u64 = 1;
    for set in sets {
        let shp = set.shp.unwrap();
        let prj = set.prj.as_deref().map(proj::Projection::from_wkt).transpose()?;
        let sr = match set.shx {
            Some(shx) => shapefile::ShapeReader::with_shx(Cursor::new(shp), Cursor::new(shx)),
            None => shapefile::ShapeReader::new(Cursor::new(shp)),
        }.map_err(|e| format!("{}: SHP tidak terbaca ({e})", set.stem))?;
        let dbf = set.dbf.ok_or_else(|| format!("{}: berkas .dbf tidak ada", set.stem))?;
        let dr = shapefile::dbase::Reader::new_with_encoding(Cursor::new(dbf), shapefile::dbase::encoding::UnicodeLossy)
            .map_err(|e| format!("{}: DBF tidak terbaca ({e})", set.stem))?;
        let mut reader = shapefile::Reader::new(sr, dr);
        let mut proj_used = prj.clone();
        let (mut n, mut lewat, mut dibuang) = (0usize, 0usize, std::collections::BTreeSet::new());
        let mut dipakai = std::collections::BTreeSet::new();
        for item in reader.iter_shapes_and_records() {
            let (shape, record) = item.map_err(|e| format!("{}: data rusak ({e})", set.stem))?;
            let raw: Vec<(bool, Vec<[f64; 2]>)> = match shape {
                shapefile::Shape::Polygon(p) => p.rings().iter().map(|r| ring_xy(r)).collect(),
                shapefile::Shape::PolygonM(p) => p.rings().iter().map(|r| ring_xy(r)).collect(),
                shapefile::Shape::PolygonZ(p) => p.rings().iter().map(|r| ring_xy(r)).collect(),
                _ => { lewat += 1; continue; }
            };
            if raw.is_empty() { lewat += 1; continue; }
            if proj_used.is_none() {
                let p0 = raw[0].1[0];
                if p0[0].abs() <= 180.0 && p0[1].abs() <= 90.0 { proj_used = Some(proj::Projection::Geographic); }
                else { return Err(format!("{}: berkas .prj tidak ada dan koordinat bukan derajat. Sertakan .prj di ZIP.", set.stem)); }
            }
            let pj = proj_used.as_ref().unwrap();
            let rings: Vec<(bool, Vec<[f64; 2]>)> = raw.into_iter().map(|(o, r)| (o, r.into_iter().map(|p| pj.to_lonlat(p[0], p[1])).collect())).collect();
            let polys = build_polys(rings);
            if polys.is_empty() { lewat += 1; continue; }
            let mut bbox = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
            for p in &polys { for q in &p[0] { bbox[0] = bbox[0].min(q[0]); bbox[1] = bbox[1].min(q[1]); bbox[2] = bbox[2].max(q[0]); bbox[3] = bbox[3].max(q[1]); } }
            if !(bbox[0] >= -180.0 && bbox[2] <= 180.0 && bbox[1] >= -85.0 && bbox[3] <= 85.0) {
                return Err(format!("{}: koordinat di luar jangkauan setelah diproyeksikan. Periksa .prj.", set.stem));
            }
            let mut props: Vec<(String, Val)> = vec![];
            let mut kec_val: Option<String> = None;
            for (k, v) in record.into_iter() {
                let ku = k.trim().to_uppercase();
                if !allow.contains(&ku) { dibuang.insert(k); continue; }
                dipakai.insert(ku.clone());
                use shapefile::dbase::FieldValue as F;
                let val = match v {
                    F::Character(Some(s)) => { let s = s.trim().to_string(); if s.is_empty() { None } else { Some(Val::Str(s)) } }
                    F::Numeric(Some(x)) | F::Double(x) | F::Currency(x) => Some(Val::Num(x)),
                    F::Float(Some(x)) => Some(Val::Num(x as f64)),
                    F::Integer(x) => Some(Val::Num(x as f64)),
                    F::Memo(s) => { let s = s.trim().to_string(); if s.is_empty() { None } else { Some(Val::Str(s)) } }
                    F::Logical(Some(b)) => Some(Val::Str(if b { "Ya" } else { "Tidak" }.into())),
                    _ => None,
                };
                if let Some(val) = val {
                    if ku == "KECAMATAN" { if let Val::Str(s) = &val { kec_val = Some(s.clone()); } continue; }
                    props.push((ku, val));
                }
            }
            props.sort_by_key(|(k, _)| allow.iter().position(|a| a == k).unwrap_or(usize::MAX));
            props.push(("KECAMATAN".into(), Val::Str(kec_val.unwrap_or_else(|| set.label.clone()))));
            feats.push(Feature { id: next_id, props, polys, bbox });
            next_id += 1;
            n += 1;
        }
        for k in &dipakai { if !kolom.contains(k) { kolom.push(k.clone()); } }
        let pj_name = proj_used.map(|p| p.name()).unwrap_or_else(|| "-".into());
        println!("- {}: {} bidang{} | proyeksi {} | kolom dipakai: {} | dibuang: {} kolom",
            set.label, n, if lewat > 0 { format!(" ({lewat} bukan poligon dilewati)") } else { String::new() },
            pj_name, if dipakai.is_empty() { "(tidak ada)".to_string() } else { dipakai.iter().cloned().collect::<Vec<_>>().join(", ") }, dibuang.len());
        if !kec_list.contains(&set.label) { kec_list.push(set.label.clone()); }
    }
    if feats.is_empty() { return Err("Tidak ada poligon bidang yang terbaca.".into()); }

    println!("\nMembuat tile zoom {}-{} untuk {} bidang...", o.minzoom, o.maxzoom, feats.len());
    let tiles = mvt::build_tiles(&feats, o.minzoom, o.maxzoom, "bidang");

    let tanggal = o.tanggal.clone().unwrap_or_else(fmt_tanggal_hari_ini);
    kolom.sort();
    let desc = format!("{{\"sumber\": \"SOBAT TARU\", \"tanggal_data\": {}, \"jumlah_bidang\": {}, \"kecamatan\": [{}], \"kolom\": [{}]}}",
        json_str(&tanggal), feats.len(), kec_list.iter().map(|k| json_str(k)).collect::<Vec<_>>().join(", "),
        kolom.iter().map(|k| json_str(k)).collect::<Vec<_>>().join(", "));
    let fields_json = kolom.iter().map(|k| format!("{}: \"{}\"", json_str(k), if k.starts_with("LUAS") { "Number" } else { "String" })).collect::<Vec<_>>().join(", ");
    let meta = format!("{{\"name\": \"Bidang Tanah\", \"format\": \"pbf\", \"type\": \"overlay\", \"description\": {}, \"attribution\": \"Kantor Pertanahan Kabupaten Sumbawa Barat\", \"vector_layers\": [{{\"id\": \"bidang\", \"minzoom\": {}, \"maxzoom\": {}, \"fields\": {{{}}}}}], \"generator\": \"bidang-pmtiles {}\"}}",
        json_str(&desc), o.minzoom, o.maxzoom, fields_json, env!("CARGO_PKG_VERSION"));

    let mut bbox = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
    for f in &feats { bbox[0] = bbox[0].min(f.bbox[0]); bbox[1] = bbox[1].min(f.bbox[1]); bbox[2] = bbox[2].max(f.bbox[2]); bbox[3] = bbox[3].max(f.bbox[3]); }
    let out = o.out.clone().unwrap_or_else(|| {
        let first = &o.inputs[0];
        let dir = if first.is_dir() { first.clone() } else { first.parent().map(|p| p.to_path_buf()).unwrap_or_default() };
        dir.join("bidang.pmtiles")
    });
    let size = pmtiles::write(&out, tiles, meta.as_bytes(), o.minzoom, o.maxzoom, bbox)?;
    println!("\nSelesai dalam {:.1} detik.", t0.elapsed().as_secs_f64());
    println!("Hasil : {}", out.display());
    println!("Ukuran: {:.1} MB | {} bidang dari {} Shapefile | data per {}", size as f64 / 1048576.0, feats.len(), kec_list.len(), tanggal);
    println!("\nLangkah berikut: unggah bidang.pmtiles ke folder Drive SOBAT TARU (timpa berkas lama dengan");
    println!("'Kelola versi > Upload versi baru' agar ID berkas tetap sama).");
    Ok(())
}

fn ring_xy<P: shapefile::record::traits::HasXY>(r: &shapefile::PolygonRing<P>) -> (bool, Vec<[f64; 2]>) {
    match r {
        shapefile::PolygonRing::Outer(p) => (true, p.iter().map(|q| [q.x(), q.y()]).collect()),
        shapefile::PolygonRing::Inner(p) => (false, p.iter().map(|q| [q.x(), q.y()]).collect()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn label() {
        assert_eq!(kecamatan_label(&["SHP SUMBAWA BARAT".into(), "Taliwang".into()], "BIDANG_TALIWANG"), "TALIWANG");
        assert_eq!(kecamatan_label(&[], "BIDANG_MALUK"), "MALUK");
    }
}
