"""
TASK-13, bước 1: tính điểm cho từng ảnh bằng đúng model và bộ lọc đang chạy trong ai-service.

Gọi thẳng `predictor` và `ood_filter` (không qua HTTP) nên tiền xử lý, Energy Score và vegetation_ratio
giống hệt production. Đọc ảnh trực tiếp từ file .zip hoặc thư mục, KHÔNG sửa ảnh gốc.

Ví dụ (chạy trong backend/ai-service):
    python scripts/ood/extract_scores.py --zip <plantvillage-dataset.zip> --inner color --group ID-lab --out <thu_muc>/id_lab
    python scripts/ood/extract_scores.py --dir <thu_muc_anh_khong_phai_la> --group OOD-far --out <thu_muc>/ood_far

Kết quả: <out>.csv (mỗi ảnh một dòng) và <out>.npz (vector đặc trưng sau avgpool + logits, dùng cho bước phân tích).
"""
import argparse
import csv
import hashlib
import io
import os
import sys
import time
import zipfile
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from torch.utils.data import DataLoader, Dataset

AI_DIR = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(AI_DIR))

for _s in (sys.stdout, sys.stderr):  # console Windows mặc định cp1252, in tiếng Việt sẽ lỗi
    _s.reconfigure(encoding="utf-8")

IMAGE_EXT = (".jpg", ".jpeg", ".png", ".bmp", ".webp")


class ImageSource(Dataset):
    """Liệt kê ảnh theo đúng thứ tự của torchvision.ImageFolder (lớp, rồi tên file) để chia seed=42 tái lập được."""

    def __init__(self, zip_path, inner, dir_path, transform, veg_fn, only=None):
        self.zip_path, self.dir_path = zip_path, dir_path
        self.transform, self.veg_fn = transform, veg_fn
        self._zip = None
        if zip_path:
            with zipfile.ZipFile(zip_path) as z:
                names = [n for n in z.namelist() if n.lower().endswith(IMAGE_EXT)]
            parts = [n.split("/") for n in names]
            keep = [(p[-2], p[-1], n) for p, n in zip(parts, names) if len(p) >= 3 and p[-3] == inner]
            self.items = sorted(keep)
        else:
            root = Path(dir_path)
            files = [p for p in root.rglob("*") if p.suffix.lower() in IMAGE_EXT]
            self.items = sorted((p.parent.name if p.parent != root else "", p.name, str(p)) for p in files)
        if only is not None:
            self.items = [i for i in self.items if f"{i[0]}/{i[1]}" in only]
        if not self.items:
            raise SystemExit("Không tìm thấy ảnh nào, kiểm tra lại --zip/--inner/--dir.")

    def __len__(self):
        return len(self.items)

    def __getitem__(self, i):
        label, _, ref = self.items[i]
        try:
            if self.zip_path:
                if self._zip is None:  # mỗi worker mở file zip riêng
                    self._zip = zipfile.ZipFile(self.zip_path)
                raw = self._zip.read(ref)
            else:
                raw = Path(ref).read_bytes()
            img = Image.open(io.BytesIO(raw)).convert("RGB")
            return i, self.transform(img), self.veg_fn(img), hashlib.md5(raw).hexdigest(), True
        except Exception as exc:  # ảnh hỏng: đếm và báo, không âm thầm bỏ qua
            print(f"[ẢNH LỖI] {ref}: {exc}", file=sys.stderr)
            return i, torch.zeros(3, 224, 224), 0.0, "", False


def main():
    ap = argparse.ArgumentParser()
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--zip")
    src.add_argument("--dir")
    ap.add_argument("--inner", default="color", help="Tên thư mục chứa các lớp bên trong file zip")
    ap.add_argument("--group", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--batch", type=int, default=64)
    ap.add_argument("--manifest", help="TASK-58: chỉ trích ảnh thuộc tập val và test trong manifest")
    args = ap.parse_args()
    keep = None
    if args.manifest:
        import pandas as pd
        m = pd.read_csv(args.manifest)
        keep = set(m[m.split != "train"].path.str.replace("\\", "/", regex=False).str.split("/").str[-2:].str.join("/"))

    from app.services.ood_filter import calculate_vegetation_ratio
    from app.services.predictor import PlantPredictor

    pred = PlantPredictor()
    model = pred.model
    ds = ImageSource(args.zip, args.inner, args.dir, pred.transform, calculate_vegetation_ratio, keep)
    print(f"[{args.group}] {len(ds)} ảnh, model {pred.model_version}, ngưỡng đang cấu hình {pred.ood_threshold}")

    feats = None
    logits = np.zeros((len(ds), pred.num_classes), dtype=np.float32)
    veg = np.zeros(len(ds), dtype=np.float32)
    ok = np.zeros(len(ds), dtype=bool)
    md5 = [""] * len(ds)
    t0 = time.time()
    with torch.inference_mode():
        for n, (idx, x, v, h, good) in enumerate(DataLoader(ds, batch_size=args.batch, num_workers=args.workers)):
            z = model(x.to(pred.device)).cpu().numpy()
            f = pred._features.flatten(1).cpu().numpy()  # đúng vector mà bộ phân loại lá nhận khi chạy thật
            k = idx.numpy()
            if feats is None:
                feats = np.zeros((len(ds), f.shape[1]), dtype=np.float32)
            feats[k], logits[k], veg[k], ok[k] = f, z, v.numpy(), good.numpy()
            for a, b in zip(k, h):
                md5[a] = b
            if n % 50 == 0:
                done = int(k[-1]) + 1
                print(f"  {done}/{len(ds)} ({done / (time.time() - t0):.0f} ảnh/s)", flush=True)

    t = torch.from_numpy(logits)
    energy = torch.logsumexp(t, dim=1).numpy()  # = calculate_energy_score với T = 1
    prob = torch.softmax(t, dim=1).max(dim=1)
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    with open(args.out + ".csv", "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["index", "group", "label", "image", "md5", "energy", "vegetation_ratio", "top1", "top1_conf"])
        for i, (label, name, _) in enumerate(ds.items):
            if ok[i]:
                w.writerow([i, args.group, label, name, md5[i], f"{energy[i]:.5f}", f"{veg[i]:.5f}",
                            pred.idx_to_class[str(int(prob.indices[i]))], f"{float(prob.values[i]):.5f}"])
    np.savez_compressed(args.out + ".npz", feats=feats, logits=logits, ok=ok)
    print(f"Xong {int(ok.sum())} ảnh, {int((~ok).sum())} ảnh lỗi, {time.time() - t0:.0f}s -> {args.out}.csv")


if __name__ == "__main__":
    main()
