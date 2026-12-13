"""
TASK-58, Pha 2: train một cấu hình với một seed. Chỉ đọc tập train và val, KHÔNG đọc tập test.

    python scripts/train/train.py --manifest <manifest.csv.gz> --config V2 --seed 0 --out <thư mục runs>
    ... --limit 200 --epochs 1      # chạy thử nhanh trên CPU

Kết quả trong <out>/<config>_s<seed>/: best.pt, log.csv, result.json.
"""
import argparse
import csv
import io
import json
import platform
import random
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import torch
import torchvision
from PIL import Image
from torch import nn
from torch.utils.data import DataLoader, Dataset
from torchvision import models, transforms

sys.path.insert(0, str(Path(__file__).resolve().parent))
from metrics import macro_f1  # noqa: E402
from prepare_data import read_bytes  # noqa: E402

MEAN, STD = [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]
NUM_CLASSES = 38
Image.MAX_IMAGE_PIXELS = None

# Mỗi dòng chỉ thêm một thay đổi so với dòng trước.
# bn_update: các tầng đóng băng vẫn cập nhật trung bình/phương sai BatchNorm, đúng như lần train Giai đoạn 1.
CONFIGS = {
    "V0": dict(layer4=False, pd=0.0, aug=False, bn_update=True, epochs=5, batch=32, pick="pv"),
    "V0b": dict(layer4=False, pd=0.0, aug=False, bn_update=False, epochs=5, batch=32, pick="pv"),
    "V1": dict(layer4=False, pd=0.0, aug=True, bn_update=False, epochs=5, batch=32, pick="pv"),
    "V2": dict(layer4=False, pd=0.3, aug=True, bn_update=False, epochs=5, batch=32, pick="pd"),
    "V3": dict(layer4=True, pd=0.3, aug=True, bn_update=False, epochs=8, batch=32, pick="pd"),
}

# Thử nghiệm sau TASK-58: cùng dữ liệu, tăng cường ảnh, tốc độ học và số epoch với V3, nhưng học toàn mạng.
# R1 là đối chứng: cho biết phần hơn là nhờ kiến trúc hay chỉ nhờ mở thêm tầng. Không tham gia chọn model của TASK-58.
# C1 không có BatchNorm, nên bn_update=True chỉ để bật stochastic depth.
EXPERIMENTS = {
    "R1": dict(arch="resnet18", full=True, pd=0.3, aug=True, bn_update=False, epochs=8, batch=32, pick="pd"),
    "C1": dict(arch="convnext_tiny", full=True, pd=0.3, aug=True, bn_update=True, epochs=8, batch=32, pick="pd"),
}


def eval_transform():
    """Giống hệt PlantPredictor._setup_transforms (có test kiểm tra)."""
    return transforms.Compose([transforms.Resize((224, 224)), transforms.ToTensor(), transforms.Normalize(MEAN, STD)])


def train_transform():
    """Không đổi hue: màu vết bệnh là dấu hiệu chẩn đoán."""
    return transforms.Compose([
        transforms.RandomResizedCrop(224, scale=(0.5, 1.0), ratio=(0.75, 1.33)),
        transforms.RandomHorizontalFlip(),
        transforms.RandomVerticalFlip(),
        transforms.RandomRotation(20),
        transforms.ColorJitter(brightness=0.25, contrast=0.25, saturation=0.1),
        transforms.RandomApply([transforms.GaussianBlur(5, (0.1, 1.5))], p=0.2),
        transforms.ToTensor(),
        transforms.Normalize(MEAN, STD),
    ])


class Images(Dataset):
    """Mỗi tập là một đối tượng riêng với transform riêng, tránh lỗi ghi đè transform của Giai đoạn 1."""

    def __init__(self, df: pd.DataFrame, transform, preload: int = 0):
        self.paths, self.y = df.path.tolist(), df.class_idx.tolist()
        self.transform = transform
        # Ảnh PlantDoc rất lớn: giải mã một lần, giữ bản đã thu nhỏ trong RAM. Val phải dùng đúng 224 để giống production.
        self.mem = [np.asarray(self.load(p).resize((preload, preload), Image.BILINEAR)) for p in self.paths] if preload else None

    @staticmethod
    def load(path: str) -> Image.Image:
        return Image.open(io.BytesIO(read_bytes(path))).convert("RGB")

    def __len__(self):
        return len(self.y)

    def __getitem__(self, i):
        img = Image.fromarray(self.mem[i]) if self.mem is not None else self.load(self.paths[i])
        return self.transform(img), self.y[i]


class MixedBatches:
    """Mỗi epoch đi hết PlantVillage một lượt; mỗi batch có tỷ lệ cố định ảnh PlantDoc, hết thì xáo lại từ đầu."""

    def __init__(self, n_pv: int, n_pd: int, batch: int, pd_share: float, seed: int):
        self.n_pv, self.n_pd = n_pv, n_pd
        self.k_pd = round(batch * pd_share)
        self.k_pv = batch - self.k_pd
        self.g = torch.Generator().manual_seed(seed)

    def __len__(self):
        return -(-self.n_pv // self.k_pv)

    def __iter__(self):
        pool = []
        for part in torch.randperm(self.n_pv, generator=self.g).split(self.k_pv):
            while len(pool) < self.k_pd:
                pool += torch.randperm(self.n_pd, generator=self.g).tolist()
            take, pool = pool[:self.k_pd], pool[self.k_pd:]
            yield part.tolist() + [self.n_pv + i for i in take]


def build_model(cfg, pretrained: bool = True) -> nn.Module:
    if cfg.get("arch") == "convnext_tiny":
        m = models.convnext_tiny(weights=models.ConvNeXt_Tiny_Weights.IMAGENET1K_V1 if pretrained else None)
        m.classifier[2] = nn.Linear(m.classifier[2].in_features, NUM_CLASSES)
        return m
    m = models.resnet18(weights=models.ResNet18_Weights.IMAGENET1K_V1 if pretrained else None)
    if cfg.get("full"):
        m.fc = nn.Linear(m.fc.in_features, NUM_CLASSES)
        return m
    for p in m.parameters():
        p.requires_grad = False
    if cfg["layer4"]:
        for p in m.layer4.parameters():
            p.requires_grad = True
    m.fc = nn.Linear(m.fc.in_features, NUM_CLASSES)
    return m


def param_groups(m, cfg, lr: float = 1e-3):
    if cfg.get("full"):
        head = list((m.classifier[2] if cfg["arch"] == "convnext_tiny" else m.fc).parameters())
        ids = {id(p) for p in head}
        return [{"params": head, "lr": lr}, {"params": [p for p in m.parameters() if id(p) not in ids], "lr": lr / 10}]
    g = [{"params": m.fc.parameters(), "lr": lr}]
    return g + [{"params": m.layer4.parameters(), "lr": lr / 10}] if cfg["layer4"] else g


def predict(m, loader, device):
    m.eval()
    out = []
    with torch.inference_mode():
        for x, _ in loader:
            out.append(m(x.to(device, non_blocking=True)).float().cpu())
    return torch.cat(out)


def main():
    for s in (sys.stdout, sys.stderr):
        s.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--manifest", required=True)
    ap.add_argument("--config", required=True, choices=CONFIGS | EXPERIMENTS)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--out", required=True)
    ap.add_argument("--workers", type=int, default=0)
    ap.add_argument("--epochs", type=int)
    ap.add_argument("--limit", type=int, help="Chạy thử: số ảnh tối đa mỗi tập")
    ap.add_argument("--max-hours", type=float, help="Không bắt đầu epoch mới nếu dự kiến vượt quá số giờ này")
    a = ap.parse_args()
    started = time.time()
    cfg = {**(CONFIGS | EXPERIMENTS)[a.config], **({"epochs": a.epochs} if a.epochs else {})}
    run = Path(a.out) / f"{a.config}_s{a.seed}"
    if (run / "result.json").exists():
        print(f"{run.name}: đã có kết quả, bỏ qua")
        return
    run.mkdir(parents=True, exist_ok=True)
    random.seed(a.seed)
    np.random.seed(a.seed)
    torch.manual_seed(a.seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    df = pd.read_csv(a.manifest)
    df = df[df.split != "test"]  # tập test không bao giờ được nạp ở bước train

    def part(source, split):
        d = df[(df.source == source) & (df.split == split)]
        return d.sample(min(a.limit, len(d)), random_state=0) if a.limit else d

    tf = train_transform() if cfg["aug"] else eval_transform()
    pv = Images(part("pv", "train"), tf)
    kw = dict(num_workers=a.workers, pin_memory=device.type == "cuda", persistent_workers=a.workers > 0)
    if cfg["pd"]:
        field = Images(part("pd", "train"), tf, preload=320)
        sampler = MixedBatches(len(pv), len(field), cfg["batch"], cfg["pd"], a.seed)
        train_loader = DataLoader(torch.utils.data.ConcatDataset([pv, field]), batch_sampler=sampler, **kw)
    else:
        train_loader = DataLoader(pv, batch_size=cfg["batch"], shuffle=True, **kw)
    val = {s: Images(part(s, "val"), eval_transform(), preload=224 if s == "pd" else 0) for s in ("pv", "pd")}
    val_loader = {s: DataLoader(d, batch_size=128, **kw) for s, d in val.items()}

    m = build_model(cfg).to(device)
    opt = torch.optim.Adam(param_groups(m, cfg))
    amp = device.type == "cuda"
    scaler = torch.cuda.amp.GradScaler(enabled=amp)
    best, log = None, []
    for epoch in range(1, cfg["epochs"] + 1):
        t0, loss_sum, n = time.time(), 0.0, 0
        m.train(cfg["bn_update"])  # False: mọi BatchNorm giữ nguyên thống kê ImageNet
        for step, (x, y) in enumerate(train_loader, 1):
            x, y = x.to(device, non_blocking=True), y.to(device, non_blocking=True)
            opt.zero_grad(set_to_none=True)
            with torch.autocast(device.type, enabled=amp):
                loss = nn.functional.cross_entropy(m(x), y)
            scaler.scale(loss).backward()
            scaler.step(opt)
            scaler.update()
            loss_sum, n = loss_sum + loss.item() * len(y), n + len(y)
            if step % 200 == 0:
                print(f"{run.name} epoch {epoch} batch {step}/{len(train_loader)} {n / (time.time() - t0):.0f} ảnh/s", flush=True)
        row = {"epoch": epoch, "train_loss": round(loss_sum / n, 4)}
        for s in val:
            p, y = predict(m, val_loader[s], device).argmax(1).numpy(), np.array(val[s].y)
            row[f"{s}_val_acc"], row[f"{s}_val_f1"] = round(float((p == y).mean()), 5), round(macro_f1(y, p), 5)
        row["seconds"] = round(time.time() - t0)
        log.append(row)
        print(run.name, row, flush=True)
        key = row["pv_val_acc"] if cfg["pick"] == "pv" else row["pd_val_f1"]
        if best is None or key > best[0]:
            best = (key, row)
            torch.save({k: v.cpu() for k, v in m.state_dict().items()}, run / "best.pt")
        if a.max_hours and time.time() - started + 1.1 * row["seconds"] > a.max_hours * 3600:
            print(f"{run.name}: dừng sau epoch {epoch} vì sắp hết giờ", flush=True)
            break
    with open(run / "log.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, log[0])
        w.writeheader()
        w.writerows(log)
    result = {"config": a.config, "seed": a.seed, "settings": cfg, "limit": a.limit, "best": best[1],
              "epochs_da_chay": len(log),
              "n_train_pv": len(pv), "n_train_pd": len(field) if cfg["pd"] else 0,
              "env": {"python": platform.python_version(), "torch": torch.__version__, "torchvision": torchvision.__version__,
                      "device": torch.cuda.get_device_name(0) if amp else "cpu"}}
    (run / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
