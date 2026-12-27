"""data/songs.json에 있는 곡의 자켓을 받아 작게 줄여 jackets/*.pack으로 묶습니다.

python scripts/update_jackets.py            새 곡만 받기
python scripts/update_jackets.py --rebuild  .cache의 이미지로 묶음 전체를 다시 만들기(크기·화질 변경용)

묶음 형식: 머리말 길이(4바이트, little endian) + 머리말 JSON {곡 ID: [시작, 길이]} + WebP 이미지들
"""
import hashlib, http.client, io, json, pathlib, struct, sys, time
from PIL import Image

HOST = "sdvx.in"
SIZE, QUALITY = 160, 62          # 앱에 넣는 크기
MASTER = 400                     # .cache에 남기는 크기
DELAY = 0.4                      # 요청 사이 간격(초)
ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT, CACHE = ROOT / "jackets", ROOT / ".cache" / "jackets"


class Site:
    conn = None

    def get(self, path):
        for attempt in range(3):
            try:
                if not self.conn:
                    self.conn = http.client.HTTPSConnection(HOST, timeout=30)
                self.conn.request("GET", path, headers={"User-Agent": "Mozilla/5.0 (jacket thumbnail updater)"})
                res = self.conn.getresponse()
                body = res.read()
                if res.status < 500:
                    return res.status, body
            except (OSError, http.client.HTTPException):
                self.conn = None
            time.sleep(3 * (attempt + 1))
        raise ConnectionError(path)


def webp(img, size, quality):
    buf = io.BytesIO()
    img.resize((size, size), Image.LANCZOS).save(buf, "WEBP", quality=quality, method=6)
    return buf.getvalue()


def load_pack(path):
    raw = path.read_bytes()
    n = struct.unpack("<I", raw[:4])[0]
    return {k: raw[4 + n + a:4 + n + a + size] for k, (a, size) in json.loads(raw[4:4 + n]).items()}


def save_pack(path, items):
    head, at = {}, 0
    for k in sorted(items):
        head[k] = [at, len(items[k])]
        at += len(items[k])
    h = json.dumps(head, separators=(",", ":")).encode()
    path.write_bytes(struct.pack("<I", len(h)) + h + b"".join(items[k] for k in sorted(items)))


def candidates(song):
    """채보가 있는 높은 난이도의 자켓부터 찾습니다. 새 곡은 /sdvx/ 아래에 먼저 올라옵니다."""
    levels = list(zip("naemu", song[4]))
    opened = [d for d, lv in levels if lv and not lv.startswith("_")]
    sid = song[0]
    return [f"{top}/{sid[:2]}/jacket/{sid}{d}.png" for d in dict.fromkeys(opened[::-1] + ["m", "e"]) for top in ("/sdvx", "")]


def main():
    rebuild = "--rebuild" in sys.argv
    OUT.mkdir(exist_ok=True)
    CACHE.mkdir(parents=True, exist_ok=True)
    songs = json.loads((ROOT / "data/songs.json").read_text(encoding="utf-8"))
    packs = {} if rebuild else {p.stem: load_pack(p) for p in OUT.glob("*.pack")}
    todo = [s for s in songs if s[0] not in packs.get(s[0][:3], {})]
    site, missing, failed, dirty, start = Site(), [], 0, set(packs) if rebuild else set(), time.time()

    for n, song in enumerate(todo, 1):
        sid, cached = song[0], CACHE / f"{song[0]}.webp"
        img = None
        if cached.exists():
            img = Image.open(cached).convert("RGB")
        elif not rebuild:
            try:
                for path in candidates(song):
                    time.sleep(DELAY)
                    status, body = site.get(path)
                    if status == 200:
                        img = Image.open(io.BytesIO(body)).convert("RGB")
                        cached.write_bytes(webp(img, MASTER, 88))
                        break
                failed = 0
            except (OSError, http.client.HTTPException) as e:
                failed += 1
                print("실패", sid, e, flush=True)
                if failed >= 5:
                    print("연속으로 실패해 중단합니다. 받은 것까지만 저장합니다.")
                    break
        if img is None:
            missing.append(sid)
            continue
        packs.setdefault(sid[:3], {})[sid] = webp(img, SIZE, QUALITY)
        dirty.add(sid[:3])
        if n % 100 == 0:
            print(f"{n}/{len(todo)} {time.time() - start:.0f}초", flush=True)

    for k in dirty:
        save_pack(OUT / f"{k}.pack", packs[k])
    index = {p.stem: [hashlib.sha256(p.read_bytes()).hexdigest()[:10], p.stat().st_size] for p in sorted(OUT.glob("*.pack"))}
    (OUT / "index.json").write_text(json.dumps(index, indent=0) + "\n", encoding="utf-8", newline="\n")
    have = sum(len(v) for v in packs.values())
    print(f"자켓 {have}/{len(songs)}곡, 묶음 {len(index)}개, {sum(v[1] for v in index.values()) / 1e6:.1f}MB, 없음 {len(missing)}: {' '.join(missing[:40])}")


main()
