"""TASK-58: kiểm tra cách chia dữ liệu và script train. Không cần tải dữ liệu hay trọng số ImageNet."""
import csv
import gzip
import json
import sys
from pathlib import Path

import numpy as np
import pytest
import torch
from PIL import Image

pd = pytest.importorskip("pandas")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "scripts" / "train"))
import evaluate  # noqa: E402
import metrics  # noqa: E402
import prepare_data as prep  # noqa: E402
import train  # noqa: E402

EVIDENCE = HERE.parents[1] / "docs" / "evidence" / "task-58"


def test_committed_split_has_no_leak():
    with gzip.open(EVIDENCE / "danh_sach_anh.csv.gz", "rt", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    where = {}
    for r in rows:
        assert where.setdefault(r["sha256_16"], (r["source"], r["split"])) == (r["source"], r["split"]), "một ảnh nằm ở hai tập"
    summary = json.loads((EVIDENCE / "tom_tat_du_lieu.json").read_text(encoding="utf-8"))
    assert prep.split_hash(rows) == summary["split_sha256"]
    assert {r["label"] for r in rows} == set(prep.class_to_idx())


def test_split_pv_keeps_consecutive_shots_together():
    rows = [dict(label="A", path=f"u{i}___RS_HL {i}.JPG", sha256_16=f"{i:016x}") for i in range(400)]
    out = prep.split_pv(rows)
    blocks = {}
    for r in out:
        blocks.setdefault(r["num"] // prep.PV_BLOCK, set()).add(r["split"])
    assert all(len(s) == 1 for s in blocks.values())
    n = {s: sum(r["split"] == s for r in out) for s in prep.PV_FRACTIONS}
    assert n == {"train": 280, "val": 60, "test": 60}


def test_split_pd_drops_train_images_that_look_like_test():
    def row(part, sha, dh, label="L"):
        return dict(part=part, label=label, sha256_16=sha, dhash=f"{dh:016x}", path=sha)
    far = [0x0F0F << 16 | i << 40 for i in (0xFFF, 0xF0F0F)]
    rows = [row("test", "t", 0), row("train", "t", 0), row("train", "near", 0b11), row("train", "a", far[0]),
            row("train", "b", far[1]), row("train", "x", 2**64 - 1, "L"), row("train", "x", 2**64 - 1, "M")]
    out, info = prep.split_pd(rows)
    assert {r["sha256_16"] for r in out if r["split"] != "test"} == {"a", "b"}
    assert info["train_bo_vi_trung_het_voi_test"] == 1 and info["train_bo_vi_gan_giong_test"] == 1
    assert info["train_bo_vi_cung_anh_khac_nhan"] == 2


def make_images(tmp_path, transform):
    f = tmp_path / "a.png"
    Image.fromarray(np.random.default_rng(0).integers(0, 255, (256, 256, 3), dtype=np.uint8)).save(f)
    return train.Images(pd.DataFrame({"path": [str(f)], "class_idx": [3]}), transform)


def test_train_really_augments_and_val_does_not(tmp_path):
    """Lỗi Giai đoạn 1: tạo tập val sau đã tắt mất augmentation của tập train."""
    tr, va = make_images(tmp_path, train.train_transform()), make_images(tmp_path, train.eval_transform())
    assert not torch.equal(tr[0][0], tr[0][0])
    assert torch.equal(va[0][0], va[0][0])
    assert tr[0][0].shape == va[0][0].shape == (3, 224, 224)


def test_eval_transform_equals_production():
    from app.services.predictor import predictor
    img = Image.open(HERE / "tests" / "samples" / "leaf.jpg").convert("RGB")
    assert torch.equal(train.eval_transform()(img), predictor.transform(img))


def test_preloaded_val_equals_production_pipeline(tmp_path):
    f = tmp_path / "big.png"
    Image.fromarray(np.random.default_rng(1).integers(0, 255, (700, 900, 3), dtype=np.uint8)).save(f)
    df = pd.DataFrame({"path": [str(f)], "class_idx": [0]})
    a, b = (train.Images(df, train.eval_transform(), preload=n)[0][0] for n in (0, 224))
    assert torch.equal(a, b)


def test_plantdoc_kaggle_and_local_layout_give_same_rows(tmp_path):
    for p in ("k/train/Blueberry leaf/a.jpg", "k/test/Apple Scab Leaf/b.jpg", "l/Blueberry_leaf/train__a.jpg", "l/Apple_Scab_Leaf/test__b.jpg"):
        (tmp_path / p).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / p).write_bytes(b"x")
    k, l = (sorted((r["part"], r["label"], r["stage1_class"]) for r in prep.list_pd(tmp_path / d)) for d in "kl")
    assert k == l == [("test", "Apple___Apple_scab", 1), ("train", "Blueberry___healthy", 0)]


def test_mixed_batches_ratio_and_coverage():
    s = train.MixedBatches(220, 15, 32, 0.3, seed=1)
    batches = list(s)
    assert len(batches) == len(s)
    assert sorted(i for b in batches for i in b if i < 220) == list(range(220))
    assert all(sum(i >= 220 for i in b) == 10 for b in batches)
    assert {i - 220 for b in batches for i in b if i >= 220} == set(range(15))


@pytest.mark.parametrize("name", train.CONFIGS)
def test_only_intended_parts_change(name):
    cfg = train.CONFIGS[name]
    torch.manual_seed(0)
    m = train.build_model(cfg, pretrained=False)
    before = {k: v.clone() for k, v in m.state_dict().items()}
    opt = torch.optim.Adam(train.param_groups(m, cfg))
    m.train(cfg["bn_update"])
    torch.nn.functional.cross_entropy(m(torch.randn(4, 3, 64, 64)), torch.arange(4)).backward()
    opt.step()
    changed = {k for k, v in m.state_dict().items() if not torch.equal(v, before[k])}
    assert {"fc.weight", "fc.bias"} <= changed
    assert any(k.startswith("layer4") and k.endswith("conv1.weight") for k in changed) == cfg["layer4"]
    assert not any(k.startswith(("conv1", "layer1", "layer2", "layer3")) and "running" not in k and "num_batches" not in k for k in changed)
    assert any("running" in k for k in changed) == cfg["bn_update"]


@pytest.mark.parametrize("name", train.EXPERIMENTS)
def test_experiments_train_every_weight_once(name):
    cfg = train.EXPERIMENTS[name]
    m = train.build_model(cfg, pretrained=False)
    ids = [id(p) for g in train.param_groups(m, cfg) for p in g["params"]]
    assert len(ids) == len(set(ids)) and set(ids) == {id(p) for p in m.parameters() if p.requires_grad}
    assert m(torch.randn(2, 3, 64, 64)).shape == (2, 38)


def test_metrics_match_sklearn():
    sk = pytest.importorskip("sklearn.metrics")
    r = np.random.default_rng(0)
    y, p = r.integers(0, 6, 300), r.integers(0, 8, 300)
    assert metrics.macro_f1(y, p) == pytest.approx(sk.f1_score(y, p, labels=np.unique(y), average="macro"))
    assert metrics.mcnemar([1] * 10, [0] * 10, [1] * 10)["p"] == pytest.approx(2 / 1024)


def test_selection_rule_rejects_big_lab_drop():
    run = lambda c, pv, f1: [{"dir": f"{c}_s0", "best": {"pv_val_acc": pv, "pd_val_acc": f1, "pd_val_f1": f1}}]
    runs = {"V1": run("V1", .96, .2), "V2": run("V2", .95, .4), "V3": run("V3", .93, .6)}
    assert evaluate.choose(runs)["config"] == "V2"


def test_final_refuses_without_selection(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "argv", ["evaluate.py", "final", "--runs", str(tmp_path), "--manifest", "x"])
    with pytest.raises(SystemExit, match="selection.json"):
        evaluate.main()


def test_notebook_is_in_sync_with_scripts():
    import build_notebook
    assert build_notebook.OUT.read_text(encoding="utf-8") == build_notebook.build(), "Chạy lại scripts/train/build_notebook.py"
    assert build_notebook.OUT_EXP.read_text(encoding="utf-8") == build_notebook.build(("C1", "R1"), select=False)
