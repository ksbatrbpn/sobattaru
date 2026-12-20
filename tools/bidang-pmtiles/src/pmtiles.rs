//! Penulis PMTiles v3 (https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md).
//! Tile dan direktori dikompres gzip, tile disusun menurut ID Hilbert (clustered).

use crate::mvt::Tile;
use flate2::{write::GzEncoder, Compression};
use std::collections::HashMap;
use std::io::Write;
use std::path::Path;

pub fn zxy_to_tileid(z: u8, x: u32, y: u32) -> u64 {
    let mut acc: u64 = ((1u64 << z) * (1u64 << z) - 1) / 3;
    let (mut tx, mut ty) = (x as i64, y as i64);
    let mut a = z as i64 - 1;
    while a >= 0 {
        let s = 1i64 << a;
        let rx = tx & s;
        let ry = ty & s;
        acc += (((3 * rx) ^ ry) as u64) * (1u64 << a);
        if ry == 0 {
            if rx != 0 { let nx = s - 1 - ty; let ny = s - 1 - tx; tx = nx; ty = ny; } else { std::mem::swap(&mut tx, &mut ty); }
        }
        a -= 1;
    }
    acc
}

fn gzip(data: &[u8]) -> Vec<u8> {
    let mut e = GzEncoder::new(Vec::new(), Compression::best());
    e.write_all(data).unwrap();
    e.finish().unwrap()
}

fn varint(buf: &mut Vec<u8>, mut v: u64) {
    while v >= 0x80 { buf.push((v as u8) | 0x80); v >>= 7; }
    buf.push(v as u8);
}

#[derive(Clone, Copy)]
struct Entry { tile_id: u64, offset: u64, length: u32, run_length: u32 }

fn serialize_dir(entries: &[Entry]) -> Vec<u8> {
    let mut b = vec![];
    varint(&mut b, entries.len() as u64);
    let mut last = 0u64;
    for e in entries { varint(&mut b, e.tile_id - last); last = e.tile_id; }
    for e in entries { varint(&mut b, e.run_length as u64); }
    for e in entries { varint(&mut b, e.length as u64); }
    for (i, e) in entries.iter().enumerate() {
        if i > 0 && e.offset == entries[i - 1].offset + entries[i - 1].length as u64 { varint(&mut b, 0); } else { varint(&mut b, e.offset + 1); }
    }
    gzip(&b)
}

/// Direktori akar harus muat di 16 KB pertama bersama header; bila tidak, pecah ke direktori daun.
fn build_dirs(entries: &[Entry]) -> (Vec<u8>, Vec<u8>) {
    let root = serialize_dir(entries);
    if root.len() <= 16384 - 127 { return (root, vec![]); }
    let mut leaf_size = 4096usize;
    loop {
        let mut leaves = vec![];
        let mut root_entries = vec![];
        for chunk in entries.chunks(leaf_size) {
            let d = serialize_dir(chunk);
            root_entries.push(Entry { tile_id: chunk[0].tile_id, offset: leaves.len() as u64, length: d.len() as u32, run_length: 0 });
            leaves.extend_from_slice(&d);
        }
        let root = serialize_dir(&root_entries);
        if root.len() <= 16384 - 127 { return (root, leaves); }
        leaf_size *= 2;
    }
}

pub fn write(path: &Path, mut tiles: Vec<Tile>, meta: &[u8], minz: u8, maxz: u8, bbox: [f64; 4]) -> Result<u64, String> {
    let mut with_id: Vec<(u64, Tile)> = tiles.drain(..).map(|t| (zxy_to_tileid(t.z, t.x, t.y), t)).collect();
    with_id.sort_by_key(|(id, _)| *id);
    let mut data = vec![];
    let mut entries: Vec<Entry> = vec![];
    let mut seen: HashMap<Vec<u8>, (u64, u32)> = HashMap::new();
    let mut contents = 0u64;
    for (id, t) in &with_id {
        let gz = gzip(&t.data);
        let (offset, length) = match seen.get(&gz) {
            Some(&v) => v,
            None => {
                let v = (data.len() as u64, gz.len() as u32);
                data.extend_from_slice(&gz);
                seen.insert(gz, v);
                contents += 1;
                v
            }
        };
        if let Some(last) = entries.last_mut() {
            if last.tile_id + last.run_length as u64 == *id && last.offset == offset && last.length == length { last.run_length += 1; continue; }
        }
        entries.push(Entry { tile_id: *id, offset, length, run_length: 1 });
    }
    let (root, leaves) = build_dirs(&entries);
    let meta_gz = gzip(meta);

    let root_off = 127u64;
    let meta_off = root_off + root.len() as u64;
    let leaf_off = meta_off + meta_gz.len() as u64;
    let data_off = leaf_off + leaves.len() as u64;

    let mut h = Vec::with_capacity(127);
    h.extend_from_slice(b"PMTiles");
    h.push(3);
    for v in [root_off, root.len() as u64, meta_off, meta_gz.len() as u64, leaf_off, leaves.len() as u64, data_off, data.len() as u64,
              with_id.len() as u64, entries.len() as u64, contents] {
        h.extend_from_slice(&v.to_le_bytes());
    }
    h.push(1); // clustered
    h.push(2); // internal compression: gzip
    h.push(2); // tile compression: gzip
    h.push(1); // tile type: mvt
    h.push(minz);
    h.push(maxz);
    let e7 = |v: f64| ((v * 1e7).round() as i32).to_le_bytes();
    h.extend_from_slice(&e7(bbox[0]));
    h.extend_from_slice(&e7(bbox[1]));
    h.extend_from_slice(&e7(bbox[2]));
    h.extend_from_slice(&e7(bbox[3]));
    h.push(minz);
    h.extend_from_slice(&e7((bbox[0] + bbox[2]) / 2.0));
    h.extend_from_slice(&e7((bbox[1] + bbox[3]) / 2.0));
    assert_eq!(h.len(), 127);

    let tmp = path.with_extension("pmtiles.tmp");
    {
        let mut f = std::io::BufWriter::new(std::fs::File::create(&tmp).map_err(|e| format!("Tidak bisa menulis {}: {e}", tmp.display()))?);
        for part in [&h[..], &root[..], &meta_gz[..], &leaves[..], &data[..]] { f.write_all(part).map_err(|e| e.to_string())?; }
        f.flush().map_err(|e| e.to_string())?;
    }
    let _ = std::fs::remove_file(path);
    std::fs::rename(&tmp, path).map_err(|e| format!("Tidak bisa menyimpan {}: {e}", path.display()))?;
    Ok(data_off + data.len() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tileid() {
        assert_eq!(zxy_to_tileid(0, 0, 0), 0);
        assert_eq!(zxy_to_tileid(1, 0, 0), 1);
        assert_eq!(zxy_to_tileid(1, 0, 1), 2);
        assert_eq!(zxy_to_tileid(1, 1, 1), 3);
        assert_eq!(zxy_to_tileid(1, 1, 0), 4);
        assert_eq!(zxy_to_tileid(2, 0, 0), 5);
    }
}
