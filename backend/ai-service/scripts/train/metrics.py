"""Các chỉ số dùng chung cho TASK-58. Chỉ cần numpy."""
import math

import numpy as np


def per_class_f1(y, p) -> dict:
    """F1 cho từng lớp CÓ ẢNH THẬT trong y."""
    y, p = np.asarray(y), np.asarray(p)
    out = {}
    for c in np.unique(y):
        tp = int(((p == c) & (y == c)).sum())
        out[int(c)] = 2 * tp / (int((p == c).sum()) + int((y == c).sum()))
    return out


def macro_f1(y, p) -> float:
    return float(np.mean(list(per_class_f1(y, p).values())))


def bootstrap_ci(y, p, fn, n: int = 2000, seed: int = 0):
    y, p, r = np.asarray(y), np.asarray(p), np.random.default_rng(seed)
    v = [fn(y[i], p[i]) for i in (r.integers(0, len(y), len(y)) for _ in range(n))]
    return [float(q) for q in np.quantile(v, [0.025, 0.975])]


def accuracy(y, p) -> float:
    return float(np.mean(np.asarray(y) == np.asarray(p)))


def mcnemar(y, a, b) -> dict:
    """Kiểm định chính xác hai phía: hai model chấm trên cùng ảnh."""
    y, a, b = map(np.asarray, (y, a, b))
    only_a, only_b = int(((a == y) & (b != y)).sum()), int(((a != y) & (b == y)).sum())
    n = only_a + only_b
    tail = sum(math.comb(n, k) for k in range(min(only_a, only_b) + 1)) / 2**n if n else 1.0
    return {"chi_model_cu_dung": only_a, "chi_model_moi_dung": only_b, "p": min(1.0, 2 * tail)}
