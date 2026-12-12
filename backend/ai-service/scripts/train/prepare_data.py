"""
TASK-58, Pha 1: liệt kê ảnh, khử trùng, chia tập. Không sửa và không sao chép ảnh gốc.

    python scripts/train/prepare_data.py --pv <zip hoặc thư mục color> --pd <thư mục plantdoc> --out <thư mục>

Kết quả: manifest.csv.gz, danh_sach_anh.csv.gz, bang_so_anh_theo_lop.csv, tom_tat_du_lieu.json.
Cách chia chỉ phụ thuộc tên file PlantVillage và nội dung ảnh, nên chạy trên máy nào cũng ra cùng `split_sha256`.
"""
import argparse
import csv
import gzip
import hashlib
import io
import json
import random
import re
import sys
import zipfile
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
EXT = (".jpg", ".jpeg", ".png")
SEED = 58
PV_FRACTIONS = {"train": 0.70, "val": 0.15, "test": 0.15}
PV_BLOCK = 10       # các ảnh đánh số liền nhau thường chụp cùng một lá: cả khối vào cùng một tập
NEAR_DUP_BITS = 4   # dHash 64 bit lệch <= 4: coi là cùng một ảnh đã đổi kích thước hoặc nén lại
Image.MAX_IMAGE_PIXELS = None
FIELDS = ["source", "split", "label", "class_idx", "stage1_class", "sha256_16", "dhash", "path"]


def norm(name: str) -> str:
    return re.sub(r"[\s_]+", " ", name).strip().lower()


def load_mapping():
    m = json.loads((HERE / "plantdoc_mapping.json").read_text(encoding="utf-8"))
    return {norm(k): v for k, v in m["stage1"].items()}, {norm(k): v for k, v in m["added_task58"].items()}


def class_to_idx():
    d = json.loads((HERE.parents[1] / "app" / "models" / "class_indices.json").read_text(encoding="utf-8"))
    return {v: int(k) for k, v in d.items()}


_zips = {}


def read_bytes(path: str) -> bytes:
    """path: đường dẫn file, hoặc '<file.zip>::<tên bên trong>'."""
    if "::" in path:
        z, inner = path.split("::", 1)
        if z not in _zips:
            _zips[z] = zipfile.ZipFile(z)
        return _zips[z].read(inner)
    return Path(path).read_bytes()


def fingerprint(path: str):
    raw = read_bytes(path)
    try:
        g = np.asarray(Image.open(io.BytesIO(raw)).convert("L").resize((9, 8), Image.BILINEAR), dtype=int)
    except Exception as exc:
        print(f"[ẢNH LỖI] {path}: {exc}", file=sys.stderr)
        return None
    bits = (g[:, 1:] > g[:, :-1]).ravel()
    return hashlib.sha256(raw).hexdigest()[:16], f"{int(''.join('1' if b else '0' for b in bits), 2):016x}"


def list_pv(src: str, classes):
    if src.lower().endswith(".zip"):
        with zipfile.ZipFile(src) as z:
            names = [n for n in z.namelist() if n.lower().endswith(EXT) and n.split("/")[-3:-2] == ["color"]]
        rows = [(n.split("/")[-2], f"{src}::{n}") for n in names]
    else:
        rows = [(p.parent.name, str(p)) for p in Path(src).glob("*/*") if p.suffix.lower() in EXT]
    unknown = {r[0] for r in rows} - set(classes)
    if unknown or not rows:
        raise SystemExit(f"PlantVillage: thư mục không khớp 38 lớp: {sorted(unknown)[:5]} ({len(rows)} ảnh)")
    return [dict(source="pv", label=l, path=p, stage1_class=1) for l, p in rows]


def list_pd(root: str):
    """Nhận bố cục Kaggle (train/<lớp>/x.jpg) và bố cục tải về máy (<lớp>/train__x.jpg)."""
    old, added = load_mapping()
    out, skipped = [], Counter()
    for p in Path(root).rglob("*"):
        if p.suffix.lower() not in EXT:
            continue
        part = p.name.split("__")[0] if p.name.startswith(("train__", "test__")) else p.parent.parent.name
        cls = norm(p.parent.name)
        label = old.get(cls) or added.get(cls)
        if part not in ("train", "test") or label is None:
            skipped[f"{part}/{p.parent.name}"] += 1
            continue
        out.append(dict(source="pd", part=part, label=label, path=str(p), stage1_class=int(cls in old)))
    if skipped:
        print("PlantDoc bỏ qua:", dict(skipped))
    return out


def allocate(groups, fractions, rng):
    """Chia các nhóm (không bao giờ xé nhóm) sao cho mỗi tập gần tỷ lệ mong muốn nhất."""
    groups = sorted(groups, key=lambda g: min(r["key"] for r in g))
    rng.shuffle(groups)
    groups.sort(key=len, reverse=True)
    total, have = sum(map(len, groups)), Counter()
    for g in groups:
        s = max(fractions, key=lambda k: fractions[k] * total - have[k])
        have[s] += len(g)
        for r in g:
            r["split"] = s


def split_pv(rows):
    seen, unique = {}, []
    for r in sorted(rows, key=lambda r: (r["label"], Path(r["path"]).name)):
        if r["sha256_16"] in seen:
            continue
        seen[r["sha256_16"]] = r["label"]
        name = Path(r["path"]).name
        m = re.search(r"___(.*?)\s*(\d+)(?:[_ (].*)?\.[A-Za-z]+$", name)
        r["series"], r["num"] = (m.group(1), int(m.group(2))) if m else (name, 0)
        r["key"] = name
        unique.append(r)
    by_class = defaultdict(list)
    for r in unique:
        by_class[r["label"]].append(r)
    for label in sorted(by_class):
        blocks = defaultdict(list)
        for r in by_class[label]:
            blocks[(r["series"], r["num"] // PV_BLOCK)].append(r)
        allocate(list(blocks.values()), PV_FRACTIONS, random.Random(f"{SEED}-pv-{label}"))
    return unique


def hamming(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    x = a[:, None] ^ b[None, :]
    return np.unpackbits(x.view(np.uint8).reshape(len(a), len(b), 8), axis=2).sum(2)


def split_pd(rows):
    info = Counter()
    rows = sorted(rows, key=lambda r: (r["part"], r["sha256_16"], r["label"]))
    labels = defaultdict(set)
    for r in rows:
        labels[r["part"], r["sha256_16"]].add(r["label"])
    test, seen = [], set()
    for r in (r for r in rows if r["part"] == "test"):
        if r["sha256_16"] in seen:  # đề thi: giữ một bản, không bỏ lớp nào
            info["test_trung_het_trong_test"] += 1
            continue
        seen.add(r["sha256_16"])
        test.append({**r, "split": "test"})
    train, taken = [], set()
    for r in (r for r in rows if r["part"] == "train"):
        h = r["sha256_16"]
        if h in seen:
            info["train_bo_vi_trung_het_voi_test"] += 1
        elif len(labels["train", h]) > 1:
            info["train_bo_vi_cung_anh_khac_nhan"] += 1
        elif h in taken:
            info["train_bo_vi_trung_het_trong_train"] += 1
        else:
            taken.add(h)
            train.append(r)
    H = lambda rs: np.array([int(r["dhash"], 16) for r in rs], dtype=np.uint64)
    near = (hamming(H(train), H(test)) <= NEAR_DUP_BITS).any(1)
    info["train_bo_vi_gan_giong_test"] = int(near.sum())
    train = [r for r, n in zip(train, near) if not n]
    parent = list(range(len(train)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i, j in zip(*np.where(np.triu(hamming(H(train), H(train)) <= NEAR_DUP_BITS, 1))):
        parent[find(int(j))] = find(int(i))
    by_root = defaultdict(list)
    for i, r in enumerate(train):
        r["key"] = r["sha256_16"]
        by_root[find(i)].append(r)
    info["nhom_gan_giong_trong_train"] = sum(len(g) > 1 for g in by_root.values())
    by_class = defaultdict(list)
    for g in by_root.values():
        by_class[g[0]["label"]].append(g)
    for label in sorted(by_class):
        allocate(by_class[label], {"train": 0.8, "val": 0.2}, random.Random(f"{SEED}-pd-{label}"))
    return train + test, info


def split_hash(rows) -> str:
    text = "\n".join(sorted(f"{r['source']},{r['split']},{r['label']},{r['sha256_16']}" for r in rows))
    return hashlib.sha256(text.encode()).hexdigest()


def main():
    for s in (sys.stdout, sys.stderr):
        s.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--pv", required=True)
    ap.add_argument("--pd", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--expect-hash", help="split_sha256 mong đợi; khác thì dừng")
    a = ap.parse_args()
    classes = class_to_idx()
    rows = list_pv(a.pv, classes) + list_pd(a.pd)
    with ProcessPoolExecutor(a.workers) as ex:
        fps = list(ex.map(fingerprint, [r["path"] for r in rows], chunksize=64))
    bad = sum(f is None for f in fps)
    for r, f in zip(rows, fps):
        if f:
            r["sha256_16"], r["dhash"] = f
    rows = [r for r, f in zip(rows, fps) if f]
    n_pv = sum(r["source"] == "pv" for r in rows)
    pv = split_pv([r for r in rows if r["source"] == "pv"])
    pd_rows, info = split_pd([r for r in rows if r["source"] == "pd"])
    pv_sha = {r["sha256_16"] for r in pv}
    info["pd_trung_het_voi_pv"] = sum(r["sha256_16"] in pv_sha for r in pd_rows)
    final = sorted(pv + pd_rows, key=lambda r: (r["source"], r["split"], r["label"], r["sha256_16"]))
    for r in final:
        r["class_idx"] = classes[r["label"]]
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    # manifest: có đường dẫn trên máy đang chạy, dùng để train. danh_sach_anh: chỉ tên file, dùng làm minh chứng.
    for name, fields in (("manifest", FIELDS), ("danh_sach_anh", FIELDS[:4] + ["sha256_16", "file"])):
        with gzip.GzipFile(out / f"{name}.csv.gz", "wb", mtime=0) as raw, io.TextIOWrapper(raw, "utf-8", newline="") as f:
            w = csv.DictWriter(f, fields, extrasaction="ignore", lineterminator="\n")
            w.writeheader()
            w.writerows({**r, "file": re.split(r"[\\/]", r["path"])[-1]} for r in final)
    cnt = Counter((r["label"], r["source"], r["split"]) for r in final)
    cols = [("pv", "train"), ("pv", "val"), ("pv", "test"), ("pd", "train"), ("pd", "val"), ("pd", "test")]
    with open(out / "bang_so_anh_theo_lop.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["lop"] + ["_".join(c) for c in cols])
        for label in classes:
            w.writerow([label] + [cnt[(label, *c)] for c in cols])
    summary = {
        "split_sha256": split_hash(final), "seed": SEED, "anh_loi": bad, "pv_trung_het_da_bo": n_pv - len(pv),
        "so_anh": {"_".join(c): sum(v for k, v in cnt.items() if k[1:] == c) for c in cols},
        "pd_test_22_lop_cu": sum(r["stage1_class"] for r in final if (r["source"], r["split"]) == ("pd", "test")),
        "pd": dict(info), "pv_khoi_lien_nhau": PV_BLOCK, "nguong_gan_giong_bit": NEAR_DUP_BITS,
    }
    (out / "tom_tat_du_lieu.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    if a.expect_hash and a.expect_hash != summary["split_sha256"]:
        raise SystemExit("split_sha256 khác mong đợi: dữ liệu hoặc cách chia đã đổi, dừng lại.")


if __name__ == "__main__":
    main()
