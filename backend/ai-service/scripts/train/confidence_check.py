"""
TASK-58, Pha 5: kiểm ngưỡng tin cậy 0,70 và các cặp bệnh dễ nhầm của model mới. Chỉ đọc điểm đã trích, không chạy model.

Quy tắc đặt trước: ngưỡng nhỏ nhất (bước 0,05) mà ảnh PlantDoc VAL vượt ngưỡng đúng ít nhất 80%. Tập test chỉ để kiểm lại.

    python scripts/train/confidence_check.py --scores <pha5/scores> --manifest <manifest> --gate <leaf_gate.json> --out ../../docs/evidence/task-58
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

TARGET = 0.80
GRID = [round(x, 2) for x in np.arange(0.5, 1.0, 0.05)] + [0.97, 0.99]


def load(scores: Path, name: str, man: pd.DataFrame) -> pd.DataFrame:
    df = pd.read_csv(scores / f"{name}.csv")
    z = np.load(scores / f"{name}.npz")
    f = z["feats"][z["ok"]]
    df["feat"] = list(f / np.linalg.norm(f, axis=1, keepdims=True))
    df["key"] = df.label + "/" + df.image
    return df.merge(man, on="key", validate="one_to_one")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    for x in ("--scores", "--manifest", "--gate", "--out"):
        ap.add_argument(x, required=True, type=Path)
    a = ap.parse_args()
    m = pd.read_csv(a.manifest)
    m["key"] = m.path.str.replace("\\", "/", regex=False).str.split("/").str[-2:].str.join("/")
    man = m[["key", "source", "split", "label", "stage1_class"]].rename(columns={"label": "that"})
    g = json.loads(a.gate.read_text(encoding="utf-8"))
    out = {"quy_tac": f"ngưỡng nhỏ nhất có độ đúng >= {TARGET} trên PlantDoc val"}
    tables, pairs = {}, {}
    for name, src in (("plantdoc", "pd"), ("id_lab", "pv")):
        d = load(a.scores, name, man[man.source == src])
        d["dung"] = d.top1 == d.that
        d["qua_loc"] = np.stack(d.feat) @ np.array(g["weights"]) + g["bias"] >= g["threshold"]
        for sp in ("val", "test"):
            q = d[d.split == sp]
            tables[f"{src}_{sp}"] = [{"nguong": t, "ty_le_anh": float((q.top1_conf >= t).mean()), "so_anh": int((q.top1_conf >= t).sum()),
                                      "dung": float(q.dung[q.top1_conf >= t].mean()) if (q.top1_conf >= t).any() else None} for t in GRID]
            out[f"qua_loc_{src}_{sp}"] = {"so_anh": len(q), "qua_loc": int(q.qua_loc.sum()), "dung_truoc_loc": float(q.dung.mean()),
                                          "dung_sau_loc": float(q.dung[q.qua_loc].mean())}
        v = d[(d.split == "val") & ~d.dung]
        c = v.groupby(["that", "top1"]).size().sort_values(ascending=False).head(8)
        pairs[src] = [{"that": i, "doan": j, "so_anh": int(n), "tong_anh_lop": int(((d.split == "val") & (d.that == i)).sum())} for (i, j), n in c.items()]
    ok = [r["nguong"] for r in tables["pd_val"] if r["dung"] is not None and r["dung"] >= TARGET]
    out |= {"nguong_chon": min(ok) if ok else None, "bang_nguong": tables, "cap_de_nham_tren_val": pairs}
    (a.out / "pha5_nguong_tin_cay.json").write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print("Ngưỡng chọn:", out["nguong_chon"])
    for k, t in tables.items():
        print(k, [(r["nguong"], round(100 * r["ty_le_anh"], 1), r["dung"] and round(100 * r["dung"], 1)) for r in t])
    print(json.dumps({k: v for k, v in out.items() if k.startswith("qua_loc")}, indent=1))
    for k, v in pairs.items():
        print(k, *[f"{r['that']} -> {r['doan']}: {r['so_anh']}/{r['tong_anh_lop']}" for r in v], sep="\n  ")


if __name__ == "__main__":
    main()
