//! Proyeksi dari .prj (WKT ESRI/OGC): geografis (derajat) atau Transverse Mercator (UTM, TM-3).
//! Datum dianggap WGS84/DGN95 (selisih keduanya di bawah ketelitian tampilan peta).

#[derive(Clone, Debug)]
pub enum Projection {
    Geographic,
    Tm { lon0: f64, lat0: f64, k0: f64, fe: f64, fnorth: f64, a: f64, f: f64, unit: f64, name: String },
}

fn param(wkt: &str, names: &[&str]) -> Option<f64> {
    let low = wkt.to_lowercase();
    for n in names {
        let key = format!("parameter[\"{}\"", n.to_lowercase());
        if let Some(i) = low.find(&key) {
            let rest = &wkt[i + key.len()..];
            let rest = rest.trim_start_matches([',', ' ']);
            let end = rest.find([']', ',']).unwrap_or(rest.len());
            if let Ok(v) = rest[..end].trim().parse::<f64>() { return Some(v); }
        }
    }
    None
}

fn spheroid(wkt: &str) -> (f64, f64) {
    let low = wkt.to_lowercase();
    if let Some(i) = low.find("spheroid[").or_else(|| low.find("ellipsoid[")) {
        let rest = &wkt[i..];
        let parts: Vec<&str> = rest.splitn(4, ',').collect();
        if parts.len() >= 3 {
            let a = parts[1].trim().parse::<f64>().ok();
            let inv: Option<f64> = parts[2].trim().trim_end_matches(']').split(']').next().and_then(|s| s.trim().parse().ok());
            if let (Some(a), Some(inv)) = (a, inv) {
                if a > 6_000_000.0 && a < 7_000_000.0 { return (a, if inv > 0.0 { 1.0 / inv } else { 0.0 }); }
            }
        }
    }
    (6378137.0, 1.0 / 298.257223563)
}

/// Satuan linear PROJCS (UNIT terakhir sebelum akhir PROJCS), default meter.
fn linear_unit(wkt: &str) -> f64 {
    let low = wkt.to_lowercase();
    if let Some(i) = low.rfind("unit[") {
        let rest = &wkt[i..];
        let parts: Vec<&str> = rest.splitn(3, ',').collect();
        if parts.len() >= 2 {
            if let Ok(v) = parts[1].trim().trim_end_matches(']').split(']').next().unwrap_or("").trim().parse::<f64>() {
                if v > 0.1 && v < 10.0 { return v; }
            }
        }
    }
    1.0
}

impl Projection {
    pub fn from_wkt(wkt: &str) -> Result<Projection, String> {
        let low = wkt.to_lowercase();
        if !low.contains("projcs[") && !low.contains("projcrs[") {
            if low.contains("geogcs[") || low.contains("geogcrs[") { return Ok(Projection::Geographic); }
            return Err("Isi .prj tidak dikenali.".into());
        }
        if !low.contains("transverse_mercator") && !low.contains("transverse mercator") {
            let name = wkt.split('"').nth(1).unwrap_or("?");
            return Err(format!("Proyeksi \"{name}\" belum didukung (hanya geografis, UTM, dan TM-3). Ubah ke WGS84 atau UTM dulu."));
        }
        let (a, f) = spheroid(wkt);
        Ok(Projection::Tm {
            lon0: param(wkt, &["central_meridian", "longitude_of_origin", "longitude of natural origin"]).unwrap_or(0.0),
            lat0: param(wkt, &["latitude_of_origin", "latitude of natural origin"]).unwrap_or(0.0),
            k0: param(wkt, &["scale_factor", "scale factor at natural origin"]).unwrap_or(1.0),
            fe: param(wkt, &["false_easting", "false easting"]).unwrap_or(0.0),
            fnorth: param(wkt, &["false_northing", "false northing"]).unwrap_or(0.0),
            a, f,
            unit: linear_unit(wkt),
            name: wkt.split('"').nth(1).unwrap_or("Transverse Mercator").to_string(),
        })
    }

    pub fn name(&self) -> String {
        match self { Projection::Geographic => "geografis (derajat)".into(), Projection::Tm { name, lon0, .. } => {
            if name.is_empty() || name.eq_ignore_ascii_case("unknown") { format!("Transverse Mercator (meridian tengah {lon0})") } else { format!("{name} (meridian tengah {lon0})") }
        } }
    }

    pub fn to_lonlat(&self, x: f64, y: f64) -> [f64; 2] {
        match self {
            Projection::Geographic => [x, y],
            Projection::Tm { lon0, lat0, k0, fe, fnorth, a, f, unit, .. } => tm_inverse(x * unit, y * unit, *lon0, *lat0, *k0, *fe, *fnorth, *a, *f),
        }
    }
}

fn meridian_arc(phi: f64, a: f64, e2: f64) -> f64 {
    let e4 = e2 * e2;
    let e6 = e4 * e2;
    a * ((1.0 - e2 / 4.0 - 3.0 * e4 / 64.0 - 5.0 * e6 / 256.0) * phi
        - (3.0 * e2 / 8.0 + 3.0 * e4 / 32.0 + 45.0 * e6 / 1024.0) * (2.0 * phi).sin()
        + (15.0 * e4 / 256.0 + 45.0 * e6 / 1024.0) * (4.0 * phi).sin()
        - (35.0 * e6 / 3072.0) * (6.0 * phi).sin())
}

/// Invers Transverse Mercator (Snyder 1987, rumus 8-18 s.d. 8-25).
#[allow(clippy::too_many_arguments)]
pub fn tm_inverse(x: f64, y: f64, lon0: f64, lat0: f64, k0: f64, fe: f64, fnorth: f64, a: f64, f: f64) -> [f64; 2] {
    let e2 = f * (2.0 - f);
    let ep2 = e2 / (1.0 - e2);
    let m0 = meridian_arc(lat0.to_radians(), a, e2);
    let m = m0 + (y - fnorth) / k0;
    let mu = m / (a * (1.0 - e2 / 4.0 - 3.0 * e2 * e2 / 64.0 - 5.0 * e2 * e2 * e2 / 256.0));
    let e1 = (1.0 - (1.0 - e2).sqrt()) / (1.0 + (1.0 - e2).sqrt());
    let phi1 = mu
        + (3.0 * e1 / 2.0 - 27.0 * e1.powi(3) / 32.0) * (2.0 * mu).sin()
        + (21.0 * e1 * e1 / 16.0 - 55.0 * e1.powi(4) / 32.0) * (4.0 * mu).sin()
        + (151.0 * e1.powi(3) / 96.0) * (6.0 * mu).sin()
        + (1097.0 * e1.powi(4) / 512.0) * (8.0 * mu).sin();
    let (s, c, t) = (phi1.sin(), phi1.cos(), phi1.tan());
    let c1 = ep2 * c * c;
    let t1 = t * t;
    let n1 = a / (1.0 - e2 * s * s).sqrt();
    let r1 = a * (1.0 - e2) / (1.0 - e2 * s * s).powf(1.5);
    let d = (x - fe) / (n1 * k0);
    let lat = phi1
        - (n1 * t / r1)
            * (d * d / 2.0 - (5.0 + 3.0 * t1 + 10.0 * c1 - 4.0 * c1 * c1 - 9.0 * ep2) * d.powi(4) / 24.0
                + (61.0 + 90.0 * t1 + 298.0 * c1 + 45.0 * t1 * t1 - 252.0 * ep2 - 3.0 * c1 * c1) * d.powi(6) / 720.0);
    let lon = lon0.to_radians()
        + (d - (1.0 + 2.0 * t1 + c1) * d.powi(3) / 6.0
            + (5.0 - 2.0 * c1 + 28.0 * t1 - 3.0 * c1 * c1 + 8.0 * ep2 + 24.0 * t1 * t1) * d.powi(5) / 120.0)
            / c;
    [lon.to_degrees(), lat.to_degrees()]
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn utm50s() {
        let w = r#"PROJCS["WGS_1984_UTM_Zone_50S",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",117.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]"#;
        let p = Projection::from_wkt(w).unwrap();
        // Titik acuan dihitung dengan PROJ: 116.835, -8.745 -> (481851.646, 9033335.746) (gdaltransform).
        let ll = p.to_lonlat(481851.646, 9033335.746);
        assert!((ll[0] - 116.835).abs() < 1e-7 && (ll[1] + 8.745).abs() < 1e-7, "{ll:?}");
    }
}
