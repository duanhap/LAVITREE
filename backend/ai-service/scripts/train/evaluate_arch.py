"""
TASK-58, mục 5.6: chốt và chấm ConvNeXt-Tiny (C1). Tập test đã dùng một lần cho V3, đây là lần thứ hai và cuối cùng.

    python scripts/train/evaluate_arch.py select --runs <runs_dl/arch/x> --manifest <manifest> --model <candidate.pt> --out ../../docs/evidence/task-58
    python scripts/train/evaluate_arch.py final  --runs <runs_dl/arch/x> --manifest <manifest> --model <candidate.pt> --out ../../docs/evidence/task-58

`select` chỉ đọc tập val và xuất bản float16 của ứng viên. `final` chấm đúng file đó, và từ chối chạy lại.
"""
import argparse
import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import torch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from evaluate import load_runs, score, summarize  # noqa: E402
from metrics import mcnemar, per_class_f1  # noqa: E402
from train import EXPERIMENTS, build_model  # noqa: E402

RULE = ("Seed có macro F1 trên PlantDoc val cao nhất trong 3 seed của C1. Chỉ thay model nếu trên test ngoài vườn (252 ảnh) "
        "độ chính xác cao hơn V3_s2 và ảnh phòng thí nghiệm giảm không quá 2 điểm. Kết quả test ra sao cũng ghi lại, "
        "không quay lại chọn seed hay cấu hình khác.")


def net(path: Path):
    m = build_model(EXPERIMENTS["C1"], pretrained=False)
    m.load_state_dict(torch.load(path, map_location="cpu", weights_only=True))
    return m.eval()


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("step", choices=["select", "final"])
    for x in ("--runs", "--manifest", "--model", "--out"):
        ap.add_argument(x, required=True, type=Path)
    ap.add_argument("--workers", type=int, default=2)
    a = ap.parse_args()
    sel_path, res_path = a.out / "convnext_lua_chon.json", a.out / "convnext_ket_qua_test.json"
    if res_path.exists():
        raise SystemExit("ConvNeXt đã được chấm trên tập test. Không chọn lại, không chấm lại.")
    df = pd.read_csv(a.manifest)
    sha = lambda: hashlib.sha256(a.model.read_bytes()).hexdigest()
    runs = load_runs(a.runs)["C1"]
    if a.step == "select":
        best = max(runs, key=lambda r: r["best"]["pd_val_f1"])
        src = a.runs / best["dir"] / "best.pt"
        state = torch.load(src, map_location="cpu", weights_only=True)
        torch.save({k: v.half() if v.is_floating_point() else v for k, v in state.items()}, a.model)
        v = df[(df.source == "pd") & (df.split == "val")]
        (p, c), (q, d) = score(net(src), v, "cpu", a.workers), score(net(a.model), v, "cpu", a.workers)
        sel = {"candidate": best["dir"], "val": best["best"], "quy_tac": RULE, "model_float16_sha256": sha(),
               "float16_so_voi_float32_tren_pd_val": {"so_anh": len(v), "khac_du_doan": int((p != q).sum()), "lech_do_tin_cay_max": float(np.abs(c - d).max())},
               "thoi_diem": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        sel_path.write_text(json.dumps(sel, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps(sel, ensure_ascii=False, indent=2))
        return
    sel = json.loads(sel_path.read_text(encoding="utf-8"))
    if sha() != sel["model_float16_sha256"]:
        raise SystemExit("File model khác với bản đã chốt.")
    df = df[df.split == "test"]
    sets = {"pv_test": df[df.source == "pv"], "pd_test_27_lop": df[df.source == "pd"]}
    old = pd.read_csv(a.out / "du_doan_tung_anh.csv.gz")
    res, rows, f1, cand = {}, [], [], {}
    for r in runs:
        name = r["dir"]
        m = net(a.model if name == sel["candidate"] else a.runs / name / "best.pt")
        res[name] = {}
        for s, d in sets.items():
            y = d.class_idx.to_numpy()
            p, c = score(m, d, "cpu", a.workers)
            res[name][s] = summarize(y, p, c)
            rows += [[name, s, l, h, int(t), int(q), round(float(k), 5)] for l, h, t, q, k in zip(d.label, d.sha256_16, y, p, c)]
            f1 += [[name, s, d.label[d.class_idx == k].iloc[0], int((y == k).sum()), round(v, 4)] for k, v in per_class_f1(y, p).items()]
            if s.startswith("pd"):
                g = d.stage1_class.to_numpy() == 1
                res[name]["pd_test_22_lop"] = summarize(y[g], p[g], c[g])
            if name == sel["candidate"]:
                cand[s] = p
        print(name, {s: round(v["accuracy"], 4) for s, v in res[name].items()}, flush=True)
    tests = {}
    for s, d in sets.items():
        y, g = d.class_idx.to_numpy(), d.stage1_class.to_numpy() == 1
        for ref in ("V3_s2", "dang_chay"):
            o = old[(old.model == ref) & (old.tap == s)]
            assert (o.sha256_16.to_numpy() == d.sha256_16.to_numpy()).all()
            x = o.du_doan.to_numpy()
            tests[f"{ref}|{s}"] = mcnemar(y, x, cand[s])
            if s.startswith("pd"):
                tests[f"{ref}|pd_test_22_lop"] = mcnemar(y[g], x[g], cand[s][g])
    mean = {s: {k: [float(np.mean([r[s][k] for r in res.values()])), float(np.std([r[s][k] for r in res.values()], ddof=1))]
                for k in ("accuracy", "macro_f1")} for s in ("pv_test", "pd_test_27_lop", "pd_test_22_lop")}
    for name, head, data in (("convnext_du_doan_tung_anh.csv.gz", ["model", "tap", "lop", "sha256_16", "that", "du_doan", "do_tin_cay"], rows),
                             ("convnext_f1_tung_lop.csv", ["model", "tap", "lop", "so_anh", "f1"], f1)):
        pd.DataFrame(data, columns=head).to_csv(a.out / name, index=False, encoding="utf-8")
    res_path.write_text(json.dumps({"lua_chon": sel, "ket_qua": res, "trung_binh_3_seed": mean, "mcnemar": tests}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"tb": mean, "mcnemar": tests}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
