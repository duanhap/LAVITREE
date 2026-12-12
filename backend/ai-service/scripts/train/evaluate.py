"""
TASK-58, Pha 3 và 4.

    python scripts/train/evaluate.py select --runs <runs>                          # chọn bằng tập val, ghi selection.json
    python scripts/train/evaluate.py final  --runs <runs> --manifest <manifest>    # chấm tập test, MỘT lần

`final` từ chối chạy nếu chưa có selection.json, hoặc đã chấm rồi.
"""
import argparse
import csv
import json
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from torch.utils.data import DataLoader

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from metrics import accuracy, bootstrap_ci, macro_f1, mcnemar, per_class_f1  # noqa: E402

CURRENT = HERE.parents[1] / "app" / "models" / "best_plant_model.pt"
MAX_PV_DROP = 0.02
UNCERTAINTY = 0.70


def load_runs(runs: Path):
    out = defaultdict(list)
    for f in sorted(runs.glob("*/result.json")):
        r = json.loads(f.read_text(encoding="utf-8"))
        out[r["config"]].append({**r, "dir": f.parent.name})
    return out


def choose(runs: dict) -> dict:
    """Trung bình macro F1 trên PD-val cao nhất, với PV-val không giảm quá 2 điểm so với V1."""
    table = {c: {k: float(np.mean([r["best"][k] for r in rs])) for k in ("pv_val_acc", "pd_val_acc", "pd_val_f1")}
             | {"so_seed": len(rs)} for c, rs in runs.items()}
    if "V1" not in table:
        raise SystemExit("Thiếu V1 để làm mốc so sánh.")
    ok = [c for c in table if table[c]["pv_val_acc"] >= table["V1"]["pv_val_acc"] - MAX_PV_DROP]
    best = max(ok, key=lambda c: table[c]["pd_val_f1"])
    candidate = max(runs[best], key=lambda r: r["best"]["pd_val_f1"])
    return {"config": best, "candidate": candidate["dir"], "bang_val": table,
            "quy_tac": "max trung bình PD-val macro F1, PV-val giảm không quá 2 điểm so với V1; seed có PD-val cao nhất"}


def score(m, df, device, workers):
    from train import Images, eval_transform, predict
    z = predict(m, DataLoader(Images(df, eval_transform()), batch_size=64, num_workers=workers), device)
    c, p = torch.softmax(z, 1).max(1)
    return p.numpy(), c.numpy()


def summarize(y, p, conf) -> dict:
    sure = conf >= UNCERTAINTY
    return {"n": len(y), "accuracy": accuracy(y, p), "accuracy_ci95": bootstrap_ci(y, p, accuracy),
            "macro_f1": macro_f1(y, p), "macro_f1_ci95": bootstrap_ci(y, p, macro_f1),
            "ty_le_anh_conf_tu_070": float(sure.mean()),
            "accuracy_khi_conf_tu_070": accuracy(y[sure], p[sure]) if sure.any() else None}


def main():
    for s in (sys.stdout, sys.stderr):
        s.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("step", choices=["select", "final"])
    ap.add_argument("--runs", required=True, type=Path)
    ap.add_argument("--manifest")
    ap.add_argument("--workers", type=int, default=0)
    ap.add_argument("--limit", type=int, help="Chỉ để chạy thử với ảnh val, không đụng tới tập test")
    a = ap.parse_args()
    sel_path, out = a.runs / "selection.json", a.runs / "final"
    runs = load_runs(a.runs)
    if a.step == "select":
        if (out / "ket_qua_cuoi.json").exists():
            raise SystemExit("Đã chấm tập test: không được chọn lại.")
        sel = choose(runs) | {"thoi_diem": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        sel_path.write_text(json.dumps(sel, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps(sel, ensure_ascii=False, indent=2))
        return
    if not sel_path.exists():
        raise SystemExit("Chưa có selection.json: phải chọn cấu hình bằng tập val trước khi chấm tập test.")
    if (out / "ket_qua_cuoi.json").exists():
        raise SystemExit("Tập test đã được chấm. Không chấm lại.")
    if not a.manifest:
        ap.error("final cần --manifest")
    from train import build_model, CONFIGS
    sel = json.loads(sel_path.read_text(encoding="utf-8"))
    df = pd.read_csv(a.manifest)
    df = df[df.split == ("val" if a.limit else "test")]
    if a.limit:
        df = df.groupby("source", group_keys=False).sample(a.limit, random_state=0)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    pending = {"dang_chay": CURRENT} | {r["dir"]: a.runs / r["dir"] / "best.pt"
                                        for c in runs if c in ("V0", "V0b", "V1", "V2", "V3") for r in runs[c]}
    sets = {"pv_test": df[df.source == "pv"], "pd_test_27_lop": df[df.source == "pd"]}
    res, rows, per_class, preds = {}, [], [], {}
    for name, path in pending.items():
        m = build_model(CONFIGS["V1"], pretrained=False)
        m.load_state_dict(torch.load(path, map_location="cpu"))
        m.to(device)
        res[name] = {}
        for s, d in sets.items():
            y = d.class_idx.to_numpy()
            p, c = score(m, d, device, a.workers)
            preds[name, s] = p
            res[name][s] = summarize(y, p, c)
            rows += [[name, s, l, h, int(t), int(q), round(float(k), 5)] for l, h, t, q, k in zip(d.label, d.sha256_16, y, p, c)]
            per_class += [[name, s, d.label[d.class_idx == k].iloc[0], int((y == k).sum()), round(v, 4)] for k, v in per_class_f1(y, p).items()]
            if s.startswith("pd"):
                old = d.stage1_class.to_numpy() == 1
                res[name]["pd_test_22_lop"] = summarize(y[old], p[old], c[old])
        print(name, {s: round(v["accuracy"], 4) for s, v in res[name].items()}, flush=True)
    d = sets["pd_test_27_lop"]
    y, old = d.class_idx.to_numpy(), d.stage1_class.to_numpy() == 1
    x, z = preds["dang_chay", "pd_test_27_lop"], preds[sel["candidate"], "pd_test_27_lop"]
    by_config = defaultdict(list)
    for c, rs in runs.items():
        for r in rs:
            by_config[c].append(res[r["dir"]])
    final = {
        "selection": sel, "ket_qua": res,
        "trung_binh_cac_seed": {c: {s: {k: [float(np.mean([r[s][k] for r in rs])), float(np.std([r[s][k] for r in rs]))]
                                        for k in ("accuracy", "macro_f1")} for s in rs[0]} for c, rs in by_config.items()},
        "mcnemar_dang_chay_vs_ung_vien": {"pd_27_lop": mcnemar(y, x, z), "pd_22_lop": mcnemar(y[old], x[old], z[old])},
        "luu_y": "Model 'dang_chay' có thể đã học nhiều ảnh trong pv_test, nên điểm PlantVillage của nó cao giả.",
    }
    out.mkdir(exist_ok=True)
    for name, head, data in (("du_doan_tung_anh.csv", ["model", "tap", "lop", "sha256_16", "that", "du_doan", "do_tin_cay"], rows),
                             ("f1_tung_lop.csv", ["model", "tap", "lop", "so_anh", "f1"], per_class)):
        with open(out / name, "w", newline="", encoding="utf-8-sig") as f:
            w = csv.writer(f)
            w.writerow(head)
            w.writerows(data)
    (out / "ket_qua_cuoi.json").write_text(json.dumps(final, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
