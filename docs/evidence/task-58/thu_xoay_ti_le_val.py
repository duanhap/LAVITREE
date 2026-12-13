"""Đo ảnh hưởng xoay / tỉ lệ khung / TTA trên PlantDoc VAL (không dùng test)."""
import sys, time, json
from pathlib import Path
import numpy as np, pandas as pd, torch, torch.nn.functional as F
from PIL import Image, ImageOps
from torchvision import transforms
AI = Path(sys.argv[1]); sys.path.insert(0, str(AI)); sys.path.insert(0, str(AI / "scripts" / "train"))
from app.services.predictor import build_network
from metrics import macro_f1
torch.set_num_threads(8)
MEAN, STD = [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]
norm = transforms.Compose([transforms.ToTensor(), transforms.Normalize(MEAN, STD)])
squash = lambda im: im.resize((224, 224), Image.BILINEAR)
keep = lambda im: transforms.CenterCrop(224)(transforms.Resize(224)(im))
def pad(im):
    s = max(im.size); c = Image.new("RGB", (s, s), (0, 0, 0)); c.paste(im, ((s - im.width) // 2, (s - im.height) // 2)); return squash(c)
def aspect(im, r):  # r = w/h, center crop lớn nhất
    w, h = im.size
    if w / h > r: nw = int(round(h * r)); return im.crop(((w - nw) // 2, 0, (w - nw) // 2 + nw, h))
    nh = int(round(w / r)); return im.crop((0, (h - nh) // 2, w, (h - nh) // 2 + nh))
V = {
 "goc (squash, dang dung)": lambda im: squash(im),
 "xoay 90": lambda im: squash(im.rotate(90, expand=True)),
 "xoay 180": lambda im: squash(im.rotate(180, expand=True)),
 "xoay 270": lambda im: squash(im.rotate(270, expand=True)),
 "giu ti le (canh ngan 224 + cat giua)": keep,
 "dem vuong (vien den)": pad,
 "doc 3:4 + squash": lambda im: squash(aspect(im, 3/4)),
 "doc 3:4 + giu ti le": lambda im: keep(aspect(im, 3/4)),
 "doc 3:4 + dem vuong": lambda im: pad(aspect(im, 3/4)),
 "ngang 4:3 + squash": lambda im: squash(aspect(im, 4/3)),
 "ngang 4:3 + giu ti le": lambda im: keep(aspect(im, 4/3)),
 "ngang 4:3 + dem vuong": lambda im: pad(aspect(im, 4/3)),
 "_hflip": lambda im: squash(im.transpose(Image.FLIP_LEFT_RIGHT)),
 "_vflip": lambda im: squash(im.transpose(Image.FLIP_TOP_BOTTOM)),
}
man = pd.read_csv(sys.argv[2]); d = man[(man.source == "pd") & (man.split == "val")].reset_index(drop=True)
assert len(d) == 531 and (man.loc[d.index, "split"] if False else d.split).eq("val").all()
imgs = [Image.open(p).convert("RGB") for p in d.path]
exif_rot = 0
for p in d.path:
    try: exif_rot += int(Image.open(p).getexif().get(274, 1) not in (1,))
    except Exception: pass
y = d.class_idx.to_numpy(); out = {"so_anh": len(d), "anh_co_exif_xoay": exif_rot, "ket_qua": {}}
for name, path in [("C1_s2 ConvNeXt-Tiny", Path(sys.argv[3])), ("V3_s2 ResNet-18", Path(sys.argv[4]))]:
    st = {k: v.float() for k, v in torch.load(path, map_location="cpu", weights_only=True).items()}
    m, _, _ = build_network(st, 38); m.eval(); L = {}
    with torch.no_grad():
        for vn, fn in V.items():
            xs = torch.stack([norm(fn(im)) for im in imgs])
            L[vn] = torch.cat([m(xs[i:i + 64]) for i in range(0, len(xs), 64)])
    L["TTA goc + lat ngang"] = (L["goc (squash, dang dung)"] + L["_hflip"]) / 2
    L["TTA goc + lat ngang + lat doc"] = (L["goc (squash, dang dung)"] + L["_hflip"] + L["_vflip"]) / 3
    base = L["goc (squash, dang dung)"].argmax(1).numpy(); r = {}
    for vn, lg in L.items():
        if vn.startswith("_"): continue
        p = lg.argmax(1).numpy()
        r[vn] = {"acc": round(float((p == y).mean()) * 100, 1), "macro_f1": round(macro_f1(y, p) * 100, 1),
                 "dung_moi": int(((p == y) & (base != y)).sum()), "sai_moi": int(((p != y) & (base == y)).sum())}
    # độ trễ: 1 ảnh vs batch 2, 3 (CPU, trung vị 30 lượt)
    x1 = norm(squash(imgs[0])).unsqueeze(0); lat = {}
    with torch.no_grad():
        for b in (1, 2, 3):
            xb = x1.repeat(b, 1, 1, 1); [m(xb) for _ in range(3)]; t = []
            for _ in range(30): s = time.perf_counter(); m(xb); t.append((time.perf_counter() - s) * 1000)
            lat[f"batch{b}_ms"] = round(float(np.median(t)), 1)
    r["do_tre_khong_heatmap"] = lat
    out["ket_qua"][name] = r
print(json.dumps(out, ensure_ascii=False, indent=1))
