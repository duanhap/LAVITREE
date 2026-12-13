"""
TASK-13, bước 3: so sánh các cách chặn ảnh không phải lá, dùng chung model ResNet-18 hiện tại (không train lại backbone).

Nguyên tắc chống "học tủ":
- Ảnh không phải lá chia calib/test theo LOẠI (vd học trên 'chair', kiểm trên 'camera'), không chia ngẫu nhiên từng ảnh.
- Mọi ngưỡng và bộ phân loại chỉ dùng phần calib. Bảng kết quả chỉ tính trên phần test.
- Ảnh có thực vật nhưng không phải lá cận cảnh (hoa, bonsai, nhà kính) báo cáo riêng, không dùng để học.

    python scripts/ood/compare_methods.py --scores <thu_muc_scores> --out ../../docs/evidence/task-13 [--save-gate app/models/leaf_gate.json]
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
import torch
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from calibrate_id import BLUE, GRID, INK, MUTED, OLD_TAU, ORANGE, ab_split, rate, style

sys.stdout.reconfigure(encoding="utf-8")
SEED = 13
PLANTLIKE = {"bonsai", "sunflower", "lotus", "water_lilly", "joshua_tree", "strawberry", "greenhouse", "florist"}
TARGET_FR = .05  # mục tiêu từ chối nhầm ảnh lá


def load(folder, name):
    df = pd.read_csv(f"{folder}/{name}.csv")
    z = np.load(f"{folder}/{name}.npz")
    df["feat"] = list(z["feats"][z["ok"]])
    df["source"] = name
    return df


def split_by_label(df, rng):
    labels = np.array(sorted(df.label.unique()))
    calib = set(rng.permutation(labels)[: len(labels) // 2])
    return df[df.label.isin(calib)], df[~df.label.isin(calib)]


def X(df):
    f = np.stack(df.feat.to_numpy())
    return f / np.linalg.norm(f, axis=1, keepdims=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--scores", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--save-gate")
    ap.add_argument("--manifest", help="TASK-58: lấy A = PlantVillage val, B = PlantVillage test, D-calib = PlantDoc val để không dùng ảnh model đã học")
    ap.add_argument("--version", default=f"task13-seed{SEED}")
    a = ap.parse_args()
    out, rng = Path(a.out), np.random.default_rng(SEED)

    lab = load(a.scores, "id_lab")
    if a.manifest:
        man = pd.read_csv(a.manifest)
        key = man.path.str.replace("\\", "/", regex=False).str.split("/").str[-2:].str.join("/")
        man = {(s, sp): set(key[(man.source == s) & (man.split == sp)]) for s in ("pv", "pd") for sp in ("val", "test")}

        def in_split(df, source, split):
            out = df[(df.label + "/" + df.image).isin(man[source, split])]
            assert len(out) == len(man[source, split]), (source, split, len(out), len(man[source, split]))
            return out
        A, B = in_split(lab, "pv", "val"), in_split(lab, "pv", "test")
    else:
        n_train = int(.8 * len(lab))
        held = torch.randperm(len(lab), generator=torch.Generator().manual_seed(42)).numpy()[n_train:]
        A_idx, B_idx = ab_split(lab.label.to_numpy(), held)
        A, B = lab.iloc[A_idx], lab.iloc[B_idx]
    B = B[~B.md5.isin(A.md5)]

    pdoc = load(a.scores, "plantdoc")
    D_test = pdoc[pdoc.image.str.startswith("test__")]
    D_cal = pdoc[pdoc.image.str.startswith("train__") & ~pdoc.md5.isin(D_test.md5)]
    if a.manifest:
        D_cal = in_split(pdoc, "pd", "val")

    obj, room = load(a.scores, "caltech101"), load(a.scores, "indoor")
    near = pd.concat([obj[obj.label.isin(PLANTLIKE)], room[room.label.isin(PLANTLIKE)]])
    obj, room = obj[~obj.label.isin(PLANTLIKE)], room[~room.label.isin(PLANTLIKE)]
    (oc, ot), (rc, rt) = split_by_label(obj, rng), split_by_label(room, rng)
    C_cal, C_test = pd.concat([oc, rc]), pd.concat([ot, rt])

    # Ảnh để HỌC (fit) tách khỏi ảnh để CHỌN NGƯỠNG (thr); nếu dùng chung thì ngưỡng lạc quan giả
    A_fit, A_thr = A.iloc[::2], A.iloc[1::2]
    p = rng.permutation(len(D_cal))
    D_fit, D_thr = D_cal.iloc[p[::2]], D_cal.iloc[p[1::2]]

    # --- các điểm số: càng CAO càng giống lá ---
    centers = np.stack([X(A_fit[A_fit.label == c]).mean(0) for c in sorted(A_fit.label.unique())])
    centers /= np.linalg.norm(centers, axis=1, keepdims=True)
    n_pos = len(A_fit) + len(D_fit)
    w = np.r_[np.full(len(A_fit), .5 * n_pos / len(A_fit)), np.full(len(D_fit), .5 * n_pos / len(D_fit)),
              np.full(len(C_cal), n_pos / len(C_cal))]  # lá trong phòng, lá ngoài vườn, không phải lá: cân bằng
    clf = make_pipeline(StandardScaler(), LogisticRegression(C=.01, max_iter=3000))
    clf.fit(np.concatenate([X(A_fit), X(D_fit), X(C_cal)]), np.r_[np.ones(n_pos), np.zeros(len(C_cal))],
            logisticregression__sample_weight=w)
    score = {
        "Energy Score": lambda d: d.energy.to_numpy(),
        "Softmax cao nhất": lambda d: d.top1_conf.to_numpy(),
        "Tỷ lệ màu lá (HSV + ExG)": lambda d: d.vegetation_ratio.to_numpy(),
        "Gần tâm lớp (đặc trưng 512 chiều)": lambda d: (X(d) @ centers.T).max(1),
        "Bộ phân loại lá / không phải lá": lambda d: clf.decision_function(X(d)),
    }

    sets = {"tu_choi_nham_B": B, "tu_choi_nham_D_ngoai_vuon": D_test, "chan_C_tat_ca": C_test,
            "chan_C_phong": rt, "chan_C_do_vat": ot, "chan_gan_thuc_vat": near}
    rows = []

    def add(name, rule, f, tau):
        row = {"phuong_phap": name, "cach_chon_nguong": rule, "nguong": round(float(tau), 4)}
        for k, d in sets.items():
            r = rate(f(d) < tau)
            row[k + "_pct"], row[k + "_ci95"] = round(r["pct"], 1), f"{r['ci95'][0]:.1f}-{r['ci95'][1]:.1f}"
        row["auroc_B_vs_C"] = round(roc_auc_score(np.r_[np.ones(len(B)), np.zeros(len(C_test))], np.r_[f(B), f(C_test)]), 4)
        row["auroc_D_vs_C"] = round(roc_auc_score(np.r_[np.ones(len(D_test)), np.zeros(len(C_test))], np.r_[f(D_test), f(C_test)]), 4)
        rows.append(row)

    add("Energy Score", "đang chạy (2 ảnh)", score["Energy Score"], OLD_TAU)
    for name, f in score.items():
        add(name, "5% của A (ảnh lá phòng thí nghiệm)", f, np.percentile(f(A_thr), 100 * TARGET_FR))
        add(name, "5% của A và 5% của D-calib, lấy ngưỡng thấp hơn", f,
            min(np.percentile(f(A_thr), 100 * TARGET_FR), np.percentile(f(D_thr), 100 * TARGET_FR)))
    tab = pd.DataFrame(rows)
    tab.to_csv(out / "bang_so_sanh_phuong_phap.csv", index=False, encoding="utf-8-sig")
    sizes = {k: len(v) for k, v in {"A": A, "B": B, "D_calib": D_cal, "D_test": D_test, "C_calib": C_cal, "C_test": C_test,
                                  "C_test_phong": rt, "C_test_do_vat": ot, "gan_thuc_vat": near}.items()}
    json.dump({"seed": SEED, "kich_thuoc": sizes, "bang": rows}, open(out / "ket_qua_so_sanh.json", "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)

    # Hình 2: vì sao Energy không đủ
    groups = [("Lá trong phòng thí nghiệm (B)", B, BLUE), ("Lá ngoài vườn (PlantDoc)", D_test, BLUE),
              ("Phòng trong nhà", rt, ORANGE), ("Đồ vật, con vật, người", ot, ORANGE)]
    lo, hi = min(d.energy.min() for _, d, _ in groups), np.percentile(B.energy, 99.5)
    fig, axs = plt.subplots(4, 1, figsize=(8.4, 6.4), dpi=180, sharex=True)
    for ax, (n, d, c) in zip(axs, groups):
        ax.hist(d.energy, bins=np.linspace(lo, hi, 60), weights=np.full(len(d), 100 / len(d)), color=c, rwidth=.88)
        ax.axvline(OLD_TAU, color=INK, lw=1.3, ls="--")
        style(ax)
        ax.set_title(f"{n}: {100 * (d.energy < OLD_TAU).mean():.1f}% bị chặn".replace(".", ",") + f" ({len(d)} ảnh)",
                     loc="left", fontsize=9.5, color=INK)
        ax.set_ylabel("% ảnh", color=MUTED, fontsize=8)
    axs[0].text(OLD_TAU - .1, axs[0].get_ylim()[1] * .95, "Ngưỡng đang chạy\n−2,5", ha="right", va="top", fontsize=8, color=INK)
    axs[-1].set_xlabel("Energy Score (bên trái ngưỡng: bị chặn)", color=MUTED)
    fig.tight_layout()
    fig.savefig(out / "hinh_2_energy_la_va_khong_phai_la.png")

    # Hình 3: so sánh phương pháp
    sel = pd.concat([tab.iloc[[0]], tab[tab.cach_chon_nguong.str.startswith("5% của A và")]])
    lab_txt = ["Energy, ngưỡng −2,5 (đang chạy)"] + ["Energy, ngưỡng chọn lại"] + list(sel.phuong_phap[2:])
    cols = [("chan_C_tat_ca_pct", "Chặn ảnh không phải lá\n(càng cao càng tốt)", BLUE), ("tu_choi_nham_B_pct", "Từ chối nhầm lá\nphòng thí nghiệm (càng thấp càng tốt)", ORANGE),
            ("tu_choi_nham_D_ngoai_vuon_pct", "Từ chối nhầm lá\nngoài vườn (càng thấp càng tốt)", ORANGE)]
    fig, axs = plt.subplots(1, 3, figsize=(11, 3.9), dpi=180, sharey=True)
    pos = np.arange(len(sel))[::-1]
    for ax, (c, t, col) in zip(axs, cols):
        ax.barh(pos, sel[c], color=col, height=.55)
        for p, v in zip(pos, sel[c]):
            ax.text(v + 1.5, p, f"{v:.1f}%".replace(".", ","), va="center", fontsize=9, color=INK)
        ax.set_xlim(0, 118)
        ax.set_xticks([])
        ax.spines[:].set_visible(False)
        ax.spines["left"].set_visible(True)
        ax.spines["left"].set_color(GRID)
        ax.tick_params(length=0, colors=INK)
        ax.set_title(t, loc="left", fontsize=9.5, color=INK)
    axs[0].set_yticks(pos, lab_txt, fontsize=9)
    fig.tight_layout()
    fig.savefig(out / "hinh_3_so_sanh_phuong_phap.png")

    if a.save_gate:
        sc, lr = clf[0], clf[1]
        coef = lr.coef_[0] / sc.scale_
        bias = float(lr.intercept_[0] - (sc.mean_ * coef).sum())
        row = tab[(tab.phuong_phap == "Bộ phân loại lá / không phải lá") & tab.cach_chon_nguong.str.startswith("5% của A và")].iloc[0]
        chk = X(C_test[:50]) @ coef + bias
        assert np.allclose(chk, clf.decision_function(X(C_test[:50])), atol=1e-4)
        from app.services.predictor import MODEL_PATH, file_sha256
        json.dump({"version": a.version, "model_sha256": file_sha256(MODEL_PATH), "threshold": float(row.nguong), "bias": bias,
                   "weights": [round(float(v), 6) for v in coef]}, open(a.save_gate, "w"))
    print(sizes)
    print(tab.drop(columns=[c for c in tab if c.endswith("ci95")]).to_string())


if __name__ == "__main__":
    main()
