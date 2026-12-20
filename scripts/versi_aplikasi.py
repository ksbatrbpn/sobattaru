"""Hitung versi SOBAT TARU dari riwayat pembaruan di cabang main.

Aturan:
- Versi 1.5 ditetapkan pada commit f06e26f (18 Agustus 2026).
- Setiap pembaruan aplikasi sesudahnya (setiap merge PR atau commit langsung ke
  main) menaikkan versi 0.1: 1.5 -> 1.6 -> ... -> 1.9 -> 2.0 -> 2.1 dst.
- Commit otomatis sinkronisasi data (sobat-taru-sync) dan commit pencatat versi
  ini sendiri (sobat-taru-versi) tidak dihitung, karena bukan perubahan aplikasi.
- Tanggal pembaruan = waktu commit pembaruan terakhir yang dihitung, dalam WITA.

Hasilnya ditulis ke data/versi-aplikasi.json dan dibaca oleh index.html.
Jalankan dari akar repositori dengan riwayat lengkap (git fetch --unshallow).
"""
import json
import subprocess
import sys
from datetime import datetime, timedelta, timezone

BASE_COMMIT = "f06e26f"           # commit yang memuat versi 1.5
BASE_MAJOR, BASE_MINOR = 1, 5
BOT_AUTHORS = {"sobat-taru-sync", "sobat-taru-versi"}
WITA = timezone(timedelta(hours=8))
OUT = "data/versi-aplikasi.json"


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def main():
    rows = git("log", "--first-parent", "--format=%H|%an|%ct", f"{BASE_COMMIT}..HEAD")
    updates = []
    for line in rows.splitlines():
        sha, author, ts = line.split("|")
        if author not in BOT_AUTHORS:
            updates.append((sha, int(ts)))
    count = len(updates)
    if updates:
        last_sha, last_ts = updates[0]
    else:
        last_sha = git("rev-parse", BASE_COMMIT)
        last_ts = int(git("show", "-s", "--format=%ct", BASE_COMMIT))
    tenths = BASE_MAJOR * 10 + BASE_MINOR + count
    data = {
        "versi": f"{tenths // 10}.{tenths % 10}",
        "pembaruan": count,
        "tanggal": datetime.fromtimestamp(last_ts, WITA).isoformat(),
        "commit": last_sha[:7],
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
