//! Pembuat Mapbox Vector Tile (v2) sederhana untuk poligon, tanpa pemotongan:
//! setiap tile memuat poligon utuh yang bersinggungan dengannya, sehingga satu klik
//! di peta selalu mendapat bentuk bidang lengkap.

use crate::{Feature, Val};
use std::collections::HashMap;

pub struct Tile {
    pub z: u8,
    pub x: u32,
    pub y: u32,
    pub data: Vec<u8>,
}

fn lon_to_x(lon: f64, n: f64) -> f64 { (lon + 180.0) / 360.0 * n }
fn lat_to_y(lat: f64, n: f64) -> f64 {
    let r = lat.to_radians();
    (1.0 - (r.tan() + 1.0 / r.cos()).ln() / std::f64::consts::PI) / 2.0 * n
}

// ---------- protobuf ----------
fn varint(buf: &mut Vec<u8>, mut v: u64) {
    while v >= 0x80 { buf.push((v as u8) | 0x80); v >>= 7; }
    buf.push(v as u8);
}
fn key(buf: &mut Vec<u8>, field: u32, wire: u32) { varint(buf, ((field << 3) | wire) as u64); }
fn bytes_field(buf: &mut Vec<u8>, field: u32, data: &[u8]) { key(buf, field, 2); varint(buf, data.len() as u64); buf.extend_from_slice(data); }
fn packed(buf: &mut Vec<u8>, field: u32, vals: &[u32]) {
    let mut tmp = Vec::with_capacity(vals.len() * 2);
    for v in vals { varint(&mut tmp, *v as u64); }
    bytes_field(buf, field, &tmp);
}
fn zigzag(v: i64) -> u32 { ((v << 1) ^ (v >> 63)) as u32 }

/// Ubah poligon (lon/lat) ke perintah geometri MVT di koordinat tile. None bila terlalu kecil.
fn encode_geom(polys: &[Vec<Vec<[f64; 2]>>], z: u8, tx: u32, ty: u32, extent: u32) -> Option<Vec<u32>> {
    let n = (1u64 << z) as f64;
    let ext = extent as f64;
    let mut cmds = vec![];
    let (mut cx, mut cy) = (0i64, 0i64);
    let mut any = false;
    for poly in polys {
        let mut rings_out: Vec<Vec<(i64, i64)>> = vec![];
        for (ri, ring) in poly.iter().enumerate() {
            let mut pts: Vec<(i64, i64)> = Vec::with_capacity(ring.len());
            for p in ring {
                let px = ((lon_to_x(p[0], n) - tx as f64) * ext).round() as i64;
                let py = ((lat_to_y(p[1], n) - ty as f64) * ext).round() as i64;
                if pts.last() != Some(&(px, py)) { pts.push((px, py)); }
            }
            if pts.len() > 1 && pts.first() == pts.last() { pts.pop(); }
            if pts.len() < 3 { if ri == 0 { break; } else { continue; } }
            // Luas (rumus surveyor, y ke bawah): cincin luar harus positif, lubang negatif.
            let mut area = 0i64;
            for i in 0..pts.len() { let (a, b) = (pts[i], pts[(i + 1) % pts.len()]); area += a.0 * b.1 - b.0 * a.1; }
            if area == 0 { if ri == 0 { break; } else { continue; } }
            let want_pos = ri == 0;
            if (area > 0) != want_pos { pts.reverse(); }
            rings_out.push(pts);
        }
        if rings_out.is_empty() { continue; }
        for pts in rings_out {
            any = true;
            cmds.push(1 | (1 << 3)); // MoveTo 1
            cmds.push(zigzag(pts[0].0 - cx)); cmds.push(zigzag(pts[0].1 - cy));
            cx = pts[0].0; cy = pts[0].1;
            cmds.push(2 | (((pts.len() - 1) as u32) << 3)); // LineTo n-1
            for p in &pts[1..] { cmds.push(zigzag(p.0 - cx)); cmds.push(zigzag(p.1 - cy)); cx = p.0; cy = p.1; }
            cmds.push(7 | (1 << 3)); // ClosePath
        }
    }
    if any { Some(cmds) } else { None }
}

#[derive(Hash, PartialEq, Eq)]
enum ValKey { S(String), D(u64) }

fn encode_value(v: &Val) -> Vec<u8> {
    let mut b = vec![];
    match v {
        Val::Str(s) => bytes_field(&mut b, 1, s.as_bytes()),
        Val::Num(x) => {
            if x.fract() == 0.0 && x.abs() < 9.0e15 {
                key(&mut b, 6, 0); varint(&mut b, zigzag64(*x as i64));
            } else {
                key(&mut b, 3, 1); b.extend_from_slice(&x.to_le_bytes());
            }
        }
    }
    b
}
fn zigzag64(v: i64) -> u64 { ((v << 1) ^ (v >> 63)) as u64 }

pub fn build_tiles(feats: &[Feature], minz: u8, maxz: u8, layer: &str) -> Vec<Tile> {
    let mut out = vec![];
    for z in minz..=maxz {
        // Detail penuh di zoom terakhir (16384 ≈ 4 cm di zoom 16), 4096 di zoom lain.
        let extent: u32 = if z == maxz { 16384 } else { 4096 };
        let n = (1u64 << z) as f64;
        let mut index: HashMap<(u32, u32), Vec<usize>> = HashMap::new();
        for (i, f) in feats.iter().enumerate() {
            let x0 = lon_to_x(f.bbox[0], n).floor().max(0.0) as u32;
            let x1 = lon_to_x(f.bbox[2], n).floor().min(n - 1.0) as u32;
            let y0 = lat_to_y(f.bbox[3], n).floor().max(0.0) as u32;
            let y1 = lat_to_y(f.bbox[1], n).floor().min(n - 1.0) as u32;
            for x in x0..=x1 { for y in y0..=y1 { index.entry((x, y)).or_default().push(i); } }
        }
        let mut keys: Vec<_> = index.keys().copied().collect();
        keys.sort();
        let mut count = 0usize;
        for (x, y) in keys {
            let ids = &index[&(x, y)];
            let mut keys_tab: Vec<String> = vec![];
            let mut key_idx: HashMap<String, u32> = HashMap::new();
            let mut vals_tab: Vec<Vec<u8>> = vec![];
            let mut val_idx: HashMap<ValKey, u32> = HashMap::new();
            let mut feats_bytes: Vec<Vec<u8>> = vec![];
            for &i in ids {
                let f = &feats[i];
                let Some(geom) = encode_geom(&f.polys, z, x, y, extent) else { continue };
                let mut tags = vec![];
                for (k, v) in &f.props {
                    let ki = *key_idx.entry(k.clone()).or_insert_with(|| { keys_tab.push(k.clone()); (keys_tab.len() - 1) as u32 });
                    let vk = match v { Val::Str(s) => ValKey::S(s.clone()), Val::Num(x) => ValKey::D(x.to_bits()) };
                    let vi = *val_idx.entry(vk).or_insert_with(|| { vals_tab.push(encode_value(v)); (vals_tab.len() - 1) as u32 });
                    tags.push(ki); tags.push(vi);
                }
                let mut fb = vec![];
                key(&mut fb, 1, 0); varint(&mut fb, f.id);
                if !tags.is_empty() { packed(&mut fb, 2, &tags); }
                key(&mut fb, 3, 0); varint(&mut fb, 3); // POLYGON
                packed(&mut fb, 4, &geom);
                feats_bytes.push(fb);
            }
            if feats_bytes.is_empty() { continue; }
            let mut lb = vec![];
            key(&mut lb, 15, 0); varint(&mut lb, 2);
            bytes_field(&mut lb, 1, layer.as_bytes());
            for fb in &feats_bytes { bytes_field(&mut lb, 2, fb); }
            for k in &keys_tab { bytes_field(&mut lb, 3, k.as_bytes()); }
            for v in &vals_tab { bytes_field(&mut lb, 4, v); }
            key(&mut lb, 5, 0); varint(&mut lb, extent as u64);
            let mut tb = vec![];
            bytes_field(&mut tb, 3, &lb);
            out.push(Tile { z, x, y, data: tb });
            count += 1;
        }
        println!("  zoom {z}: {count} tile");
    }
    out
}
