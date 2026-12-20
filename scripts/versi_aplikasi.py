"""Hitung versi SOBAT TARU dari riwayat pembaruan di cabang main.

Aturan:
- Versi 1.5 ditetapkan pada commit f06e26f (18 Agustus 2026).
- Setiap pembaruan aplikasi sesudahnya (setiap merge PR atau commit langsung ke
  main) menaikkan versi 0.1: 1.5 -> 1.6 -> ... -> 1.9 -> 2.0 -> 2.1 dst.
- Commit otomatis sinkronisasi data (sobat-taru-sync) dan commit pencatat versi
  ini sendiri (sobat-taru-versi) tidak dihitung, karena bukan perubahan aplikasi.
- Update kecil ditandai "[kecil]" / "kecil:" di judul PR: tetap dihitung, tapi
  tidak ditampilkan di jendela "Apa yang baru".
- Tanggal pembaruan = waktu commit pembaruan terakhir yang dihitung, dalam WITA.

Hasilnya ditulis ke data/versi-aplikasi.json dan dibaca oleh index.html.
Jalankan dari akar repositori dengan riwayat lengkap (git fetch --unshallow).
"""
import json
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone

BASE_COMMIT = "f06e26f"           # commit yang memuat versi 1.5
BASE_MAJOR, BASE_MINOR = 1, 5
BOT_AUTHORS = {"sobat-taru-sync", "sobat-taru-versi"}
WITA = timezone(timedelta(hours=8))
OUT = "data/versi-aplikasi.json"
RIWAYAT_MAKS = 20                 # jumlah update terbaru untuk jendela "Apa yang baru"
SEP = "\x1e"
# Update remeh (ubah teks, rapikan kecil) ditandai di judul PR dengan "[kecil]"
# atau awalan "kecil:". Tetap menaikkan versi, tapi tidak tampil di "Apa yang baru".
KECIL = re.compile(r"^\s*kecil\s*:\s*|\s*\[kecil\]\s*", re.I)


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def versi(tenths):
    return f"{tenths // 10}.{tenths % 10}"


def judul(body):
    """Judul update: untuk merge PR diambil dari judul PR (baris setelah subjek)."""
    lines = [l.strip() for l in body.strip().splitlines() if l.strip()]
    if not lines:
        return "Pembaruan aplikasi"
    if lines[0].startswith("Merge pull request") and len(lines) > 1:
        return lines[1]
    return lines[0]


def main():
    rows = git("log", "--first-parent", f"--format=%H%x1f%an%x1f%ct%x1f%B{SEP}", f"{BASE_COMMIT}..HEAD")
    updates = []
    for rec in rows.split(SEP):
        rec = rec.strip("\n")
        if not rec:
            continue
        sha, author, ts, body = rec.split("\x1f", 3)
        if author not in BOT_AUTHORS:
            updates.append((sha, int(ts), judul(body)))
    count = len(updates)
    if updates:
        last_sha, last_ts, _ = updates[0]
    else:
        last_sha = git("rev-parse", BASE_COMMIT)
        last_ts = int(git("show", "-s", "--format=%ct", BASE_COMMIT))
    tenths = BASE_MAJOR * 10 + BASE_MINOR + count
    data = {
        "versi": versi(tenths),
        "pembaruan": count,
        "tanggal": datetime.fromtimestamp(last_ts, WITA).isoformat(),
        "commit": last_sha[:7],
        "riwayat": [
            {
                "versi": versi(BASE_MAJOR * 10 + BASE_MINOR + count - i),
                "pembaruan": count - i,
                "tanggal": datetime.fromtimestamp(ts, WITA).isoformat(),
                "judul": KECIL.sub(" ", title).strip() or "Pembaruan kecil",
                **({"kecil": True} if KECIL.search(title) else {}),
            }
            for i, (_, ts, title) in enumerate(updates[:RIWAYAT_MAKS])
        ],
    }
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    try:
        with open(OUT, encoding="utf-8") as fh:
            if fh.read() == text:
                print("Versi tidak berubah:", data["versi"])
                return 0
    except FileNotFoundError:
        pass
    with open(OUT, "w", encoding="utf-8") as fh:
        fh.write(text)
    print("Versi", data["versi"], "-", count, "pembaruan, terakhir", data["tanggal"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
