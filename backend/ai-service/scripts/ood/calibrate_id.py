"""
TASK-13, bước 2: chọn ngưỡng Energy trên ảnh LÁ (PlantVillage) và đo tỷ lệ từ chối nhầm.

- Chia 80/20 bằng seed 42 đúng như plan/02 (tập 20% = 10.861 ảnh), rồi chia đôi theo lớp thành A (chọn ngưỡng) và B (báo cáo).
- Đo ảnh hưởng của việc tập 20% có thể lẫn ảnh train: train lại riêng tầng fc trên một cách chia đã biết.

    python scripts/ood/calibrate_id.py --scores <thu_muc>/id_lab --out ../../docs/evidence/task-13
"""
import argparse
import csv
import json
import math
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import torch

sys.stdout.reconfigure(encoding="utf-8")
AI_DIR = Path(__file__).resolve().parents[2]
OLD_TAU = -2.5
BEST_VAL_CORRECT, VAL_SIZE = 10447, 10861  # stage1.md: val acc tốt nhất 0.961882 trên 10.861 ảnh
BLUE, ORANGE, INK, MUTED, GRID = "#257de0", "#f47230", "#191919", "#666666", "#e6e6e6"


def wilson(k, n, z=1.96):
    if n == 0:
        return [None, None]
    p, d = k / n, 1 + z * z / n
    c, h = (p + z * z / (2 * n)) / d, z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [c - h, c + h]


def rate(mask):
    k, n = int(mask.sum()), int(len(mask))
    lo, hi = wilson(k, n)
    return {"k": k, "n": n, "pct": 100 * k / n, "ci95": [100 * lo, 100 * hi]}


def ab_split(labels, held, seed=13):
    """Chia đôi tập 20% theo từng lớp: A để chọn ngưỡng, B để báo cáo."""
    rng, a, b = np.random.default_rng(seed), [], []
    for c in np.unique(labels):
        k = rng.permutation(held[labels[held] == c])
        a += list(k[: len(k) // 2])
        b += list(k[len(k) // 2:])
    return np.array(a), np.array(b)


def lse(logits):
    return torch.logsumexp(torch.from_numpy(logits), 1).numpy()


def style(ax):
    ax.spines[["top", "right"]].set_visible(False)
    ax.spines[["left", "bottom"]].set_color(GRID)
    ax.tick_params(colors=MUTED, length=0)
    ax.grid(axis="y", color=GRID, lw=.8)
    ax.set_axisbelow(True)


def leak_experiment(feats, y, seed=7, epochs=5):
    """Cùng cách train tầng fc như Stage 1 (Adam, lr 0.001, batch 32, 5 epoch) nhưng biết rõ ảnh nào đã thấy."""
    g = torch.Generator().manual_seed(seed)
    torch.manual_seed(seed)
    perm = torch.randperm(len(y), generator=g)
    n = int(.8 * len(y))
    tr, va = perm[:n], perm[n:]
    x, t = torch.from_numpy(feats), torch.from_numpy(y)
    fc = torch.nn.Linear(x.shape[1], int(y.max()) + 1)
    opt = torch.optim.Adam(fc.parameters(), lr=.001)
    for _ in range(epochs):
        for b in tr[torch.randperm(n, generator=g)].split(32):
            opt.zero_grad()
            torch.nn.functional.cross_entropy(fc(x[b]), t[b]).backward()
            opt.step()
    with torch.inference_mode():
        out = fc(x)
    e, hit = torch.logsumexp(out, 1).numpy(), (out.argmax(1) == t).numpy()
    tr, va = tr.numpy(), va.numpy()
    tau_seen, tau_new = np.percentile(e[tr], 5), np.percentile(e[va], 5)
    mix = np.concatenate([tr[: int(.8 * len(va))], va[: len(va) - int(.8 * len(va))]])  # giả lập tập test lẫn 80% ảnh train
    tau_mix = np.percentile(e[mix], 5)
    rest = va[len(va) - int(.8 * len(va)):]
    return {"seed": seed, "acc_seen_pct": 100 * hit[tr].mean(), "acc_unseen_pct": 100 * hit[va].mean(),
            "energy_median_seen": float(np.median(e[tr])), "energy_median_unseen": float(np.median(e[va])),
            "tau_p5_seen": float(tau_seen), "tau_p5_unseen": float(tau_new), "tau_p5_mixed80": float(tau_mix),
            "false_reject_unseen_with_mixed_tau": rate(e[rest] < tau_mix)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--scores", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)

    df = pd.read_csv(a.scores + ".csv")
    z = np.load(a.scores + ".npz")
    if not (len(df) == len(z["ok"]) and z["ok"].all()):
        raise SystemExit("Có ảnh lỗi: thứ tự chia seed 42 sẽ lệch, cần xử lý trước.")
    names = json.load(open(AI_DIR / "app/models/class_indices.json", encoding="utf-8"))
    idx = {v: int(k) for k, v in names.items()}
    y = df.label.map(idx).to_numpy()
    hit = (df.top1 == df.label).to_numpy()
    e = lse(z["logits"])

    n_train = int(.8 * len(df))
    perm = torch.randperm(len(df), generator=torch.Generator().manual_seed(42)).numpy()  # = random_split(..., seed 42)
    held = perm[n_train:]
    A, B = ab_split(df.label.to_numpy(), held)
    rng = np.random.default_rng(13)
    md5 = df.md5.to_numpy()
    B_unique = B[~np.isin(md5[B], md5[A])]  # bỏ ảnh trùng từng byte với A
    dup = len(B) - len(B_unique)
    B = B_unique

    taus = {"cũ (2 ảnh)": OLD_TAU, "phân vị 1 của A": np.percentile(e[A], 1), "phân vị 5 của A": np.percentile(e[A], 5)}
    boot = [np.percentile(rng.choice(e[A], len(A)), 5) for _ in range(1000)]
    rows = [{"cach_chon": k, "tau": round(float(t), 4), "tu_choi_nham_A_pct": round(100 * float((e[A] < t).mean()), 2),
             "tu_choi_nham_B_pct": round(rate(e[B] < t)["pct"], 2), "B_ci95_thap": round(rate(e[B] < t)["ci95"][0], 2),
             "B_ci95_cao": round(rate(e[B] < t)["ci95"][1], 2), "B_so_anh": len(B)} for k, t in taus.items()]
    pd.DataFrame(rows).to_csv(out / "bang_nguong_tap_la.csv", index=False, encoding="utf-8-sig")

    tau5 = float(taus["phân vị 5 của A"])
    pc = [{"lop": c, "so_anh_B": int((df.label[B] == c).sum()),
           "tu_choi_nham_cu_pct": round(100 * float((e[B][df.label[B] == c] < OLD_TAU).mean()), 1),
           "tu_choi_nham_p5_pct": round(100 * float((e[B][df.label[B] == c] < tau5).mean()), 1),
           "energy_trung_vi": round(float(np.median(e[B][df.label[B] == c])), 3)} for c in sorted(idx)]
    pc = pd.DataFrame(pc).sort_values("tu_choi_nham_p5_pct", ascending=False)
    pc.to_csv(out / "bang_tu_choi_nham_theo_lop.csv", index=False, encoding="utf-8-sig")

    total_hit = int(hit.sum())
    res = {
        "so_anh": len(df),
        "kiem_tra_tai_lap": {"do_chinh_xac_tap_20pct_seed42": 100 * float(hit[held].mean()), "bao_cao_cu_plan02": 97.19},
        "ro_ri_tap_test": {
            "do_chinh_xac_toan_bo_pct": 100 * total_hit / len(df),
            "val_goc_luc_train_pct": 100 * BEST_VAL_CORRECT / VAL_SIZE,
            "suy_ra_do_chinh_xac_anh_da_train_pct": 100 * (total_hit - BEST_VAL_CORRECT) / (len(df) - VAL_SIZE)},
        "kich_thuoc": {"A": len(A), "B": len(B), "B_bo_vi_trung_A": dup, "so_md5_trung_toan_bo": int(len(df) - df.md5.nunique())},
        "energy_A": {f"p{q}": float(np.percentile(e[A], q)) for q in (1, 5, 25, 50, 75, 95)},
        "tau_p5": tau5, "tau_p5_bootstrap_ci95": [float(np.percentile(boot, 2.5)), float(np.percentile(boot, 97.5))],
        "B_tu_choi_nham_cu": rate(e[B] < OLD_TAU), "B_tu_choi_nham_p5": rate(e[B] < tau5),
        "B_vegetation_duoi_5pct": rate(df.vegetation_ratio.to_numpy()[B] < .05),
        "thi_nghiem_lan_anh_train": leak_experiment(z["feats"], y)}
    json.dump(res, open(out / "ket_qua_tap_la.json", "w", encoding="utf-8"), ensure_ascii=False, indent=2)

    fig, ax = plt.subplots(figsize=(8.4, 4.4), dpi=180)
    bins = np.linspace(min(e[B].min(), -6), np.percentile(e[B], 99.9), 70)
    ax.hist(e[B], bins=bins, color=BLUE, rwidth=.88)
    top = ax.get_ylim()[1]
    for t, name, ha, dx in ((OLD_TAU, "Ngưỡng cũ", "right", -.12), (tau5, "Phân vị 5", "left", .12)):
        ax.axvline(t, color=INK, lw=1.4, ls="--" if t == OLD_TAU else "-")
        ax.text(t + dx, top * .97, f"{name}\n{t:.2f}".replace(".", ","), ha=ha, va="top", fontsize=9, color=INK)
    style(ax)
    ax.set_xlabel("Energy Score (càng cao càng giống ảnh đã học)", color=MUTED)
    ax.set_ylabel("Số ảnh", color=MUTED)
    ax.set_title("Phân bố Energy Score của ảnh lá, tập B (" + f"{len(B):,}".replace(",", ".") + " ảnh)", loc="left", color=INK, fontsize=11)
    fig.tight_layout()
    fig.savefig(out / "hinh_1_energy_anh_la.png")
    print(json.dumps(res, ensure_ascii=False, indent=2))
    print(pd.DataFrame(rows).to_string())
    print(pc.head(8).to_string())


if __name__ == "__main__":
    main()
