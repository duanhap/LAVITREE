"""
TASK-58: vẽ biểu đồ và in số phụ cho báo cáo từ kết quả đã chấm. Không chạy model, không chấm lại.

    python scripts/train/plot_results.py --runs <runs> --out ../../docs/evidence/task-58
"""
import argparse
import json
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

BLUE, ORANGE, INK, MUTED, GRID = "#257de0", "#f47230", "#191919", "#666666", "#e6e6e6"
NAMES = {"V0": "V0: như cách train cũ", "V0b": "V0b: + giữ BatchNorm", "V1": "V1: + augmentation",
         "V2": "V2: + ảnh ngoài vườn", "V3": "V3: + học layer4"}


def style(ax):
    ax.grid(axis="x", color=GRID, lw=1)
    ax.set_axisbelow(True)
    ax.tick_params(length=0, colors=INK)
    for s in ax.spines.values():
        s.set_visible(False)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    a = ap.parse_args()
    plt.rcParams.update({"font.family": "Segoe UI", "font.size": 10, "text.color": INK})
    r = json.loads((a.runs / "final" / "ket_qua_cuoi.json").read_text(encoding="utf-8"))
    new = r["selection"]["candidate"]

    # Hình 1: độ chính xác theo cấu hình, hai tập vẽ riêng
    fig, axes = plt.subplots(1, 2, figsize=(9.6, 3.6), sharey=True)
    labels = ["Model đang chạy", *NAMES.values()]
    for ax, s, title in ((axes[0], "pd_test_22_lop", "Ảnh ngoài vườn (PlantDoc, 212 ảnh)"),
                         (axes[1], "pv_test", "Ảnh phòng thí nghiệm (PlantVillage, 8.130 ảnh)")):
        seeds = [[r["ket_qua"]["dang_chay"][s]["accuracy"]]] + [
            [v[s]["accuracy"] for k, v in r["ket_qua"].items() if k.startswith(c + "_s")] for c in NAMES]
        y = np.arange(len(labels))
        ax.barh(y, [100 * np.mean(v) for v in seeds], height=0.55, color=BLUE)
        for i, v in enumerate(seeds):
            if len(v) > 1:
                ax.scatter([100 * x for x in v], [i] * len(v), s=22, color=INK, edgecolor="white", lw=1, zorder=3)
            ax.text(100 * max(v) + 2.5, i, f"{100 * np.mean(v):.1f}".replace(".", ","), va="center")
        ax.set(xlim=(0, 112), xticks=range(0, 101, 20), yticks=y, yticklabels=labels, xlabel="Độ chính xác (%)")
        ax.set_title(title, loc="left", fontsize=10.5, fontweight="bold")
        style(ax)
    axes[0].invert_yaxis()
    fig.text(0.01, -0.03, "Cột là trung bình 3 seed, chấm đen là từng seed. Model đang chạy chỉ có 1 bản; "
             "điểm phòng thí nghiệm của nó cao giả vì có thể đã học nhiều ảnh trong tập này.", color=MUTED, fontsize=8.5)
    fig.tight_layout()
    fig.savefig(a.out / "hinh_1_do_chinh_xac_theo_cau_hinh.png", dpi=170, bbox_inches="tight")

    # Hình 2: F1 từng lớp ngoài vườn, cũ và mới
    f = pd.read_csv(a.runs / "final" / "f1_tung_lop.csv")
    f = f[(f.tap == "pd_test_27_lop") & f.model.isin(["dang_chay", new])]
    t = f.pivot_table(index=["lop", "so_anh"], columns="model", values="f1").reset_index().sort_values(new)
    fig, ax = plt.subplots(figsize=(8.4, 8.2))
    y = np.arange(len(t))
    ax.hlines(y, t.dang_chay, t[new], color="#c8c8c8", lw=2, zorder=1)
    ax.scatter(t.dang_chay, y, s=60, color=ORANGE, edgecolor="white", lw=1.5, zorder=3, label="Model đang chạy")
    ax.scatter(t[new], y, s=60, color=BLUE, edgecolor="white", lw=1.5, zorder=3, label=f"Model mới ({new})")
    ax.set(yticks=y, yticklabels=[f"{l.replace('___', ': ').replace('_', ' ')} ({n})" for l, n in zip(t.lop, t.so_anh)],
           xlim=(-0.03, 1.05), xlabel="F1 trên ảnh ngoài vườn (trong ngoặc: số ảnh test của lớp)")
    ax.set_ylim(-0.7, len(t) - 0.3)
    ax.legend(loc="lower right", frameon=True, edgecolor="none")
    style(ax)
    fig.tight_layout()
    fig.savefig(a.out / "hinh_2_f1_tung_lop_ngoai_vuon.png", dpi=170, bbox_inches="tight")

    # Số phụ: chênh lệch theo cặp trên cùng ảnh, ảnh tin cậy cao
    p = pd.read_csv(a.runs / "final" / "du_doan_tung_anh.csv")
    p["dung"] = (p.that == p.du_doan).astype(float)
    rng, extra = np.random.default_rng(0), {}
    for s in ("pd_test_27_lop", "pv_test"):
        q = p[p.tap == s]
        # Mỗi model được chấm theo cùng thứ tự ảnh
        m = {k: g.dung.to_numpy() for k, g in q.groupby("model")}
        mean = {c: np.mean([m[k] for k in m if k.startswith(c + "_s")], 0) for c in NAMES}
        pairs = {"moi_tru_dang_chay": m[new] - m["dang_chay"], "V0b_tru_V0": mean["V0b"] - mean["V0"], "V1_tru_V0b": mean["V1"] - mean["V0b"],
                 "V2_tru_V1": mean["V2"] - mean["V1"], "V3_tru_V2": mean["V3"] - mean["V2"], "V3_tru_V1": mean["V3"] - mean["V1"]}
        n = len(next(iter(m.values())))
        idx = [rng.integers(0, n, n) for _ in range(2000)]
        extra[s] = {k: {"chenh_lech": float(d.mean()), "ci95": [float(x) for x in np.quantile([d[i].mean() for i in idx], [0.025, 0.975])]}
                    for k, d in pairs.items()}
    (a.out / "chenh_lech_theo_cap.json").write_text(json.dumps(extra, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(extra, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
