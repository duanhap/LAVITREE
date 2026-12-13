"""Tạo kaggle_task58.ipynb (và kaggle_task58_thu_kien_truc.ipynb) từ các script trong thư mục này. Sửa script xong phải chạy lại file này (có test kiểm tra)."""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUT = HERE / "kaggle_task58.ipynb"
OUT_EXP = HERE / "kaggle_task58_thu_kien_truc.ipynb"
CODE = ["scripts/train/plantdoc_mapping.json", "scripts/train/prepare_data.py", "scripts/train/metrics.py",
        "scripts/train/train.py", "scripts/train/evaluate.py", "app/models/class_indices.json"]


def split_hash() -> str:
    f = ROOT.parents[1] / "docs" / "evidence" / "task-58" / "tom_tat_du_lieu.json"
    return json.loads(f.read_text(encoding="utf-8"))["split_sha256"]


def build(configs=("V1", "V2", "V3", "V0b", "V0"), select=True) -> str:
    md = lambda t: {"cell_type": "markdown", "metadata": {}, "source": t.splitlines(True)}
    code = lambda t: {"cell_type": "code", "metadata": {}, "execution_count": None, "outputs": [], "source": t.splitlines(True)}
    cells = [
        md("# TASK-58: học lại model với ảnh ngoài vườn\n\n"
           "1. Để notebook **Private**. Settings: Accelerator = **GPU T4**, Internet = **On** (tải trọng số ImageNet).\n"
           "2. Add Input: `abdallahalidev/plantvillage-dataset` và `nirmalsankalana/plantdoc-dataset`.\n"
           "3. **Save Version → Save & Run All**. Chạy lại sẽ bỏ qua cấu hình đã xong trong cùng phiên.\n"
           "4. Tải `task58_runs.zip` ở tab Output.\n\n"
           "Notebook này **không chấm tập test**. Bước đó làm trên máy, sau khi đã chọn cấu hình.\n"),
        code("import os\nfor d in ('scripts/train', 'app/models'):\n    os.makedirs(f'/kaggle/working/code/{d}', exist_ok=True)\n%cd /kaggle/working/code\n!nvidia-smi -L\n"),
    ]
    cells += [code(f"%%writefile {f}\n" + (ROOT / f).read_text(encoding="utf-8")) for f in CODE]
    cells += [
        code("import glob, os\n"
             "pv = [d for d in glob.glob('/kaggle/input/**/color', recursive=True) if len(os.listdir(d)) == 38]\n"
             "pd_ = [d for d in glob.glob('/kaggle/input/**/', recursive=True) if 'plantdoc' in d.lower() "
             "and {'train', 'test'} <= set(os.listdir(d))]\n"
             "print(pv, pd_)\nassert pv and pd_, 'Thiếu dataset, kiểm tra lại Add Input'\nPV, PD = pv[0], pd_[0]\n"),
        code(f"!python scripts/train/prepare_data.py --pv \"{{PV}}\" --pd \"{{PD}}\" --out data --expect-hash {split_hash()}\n"
             "assert _exit_code == 0, 'Dữ liệu khác với bản đã kiểm tra'\n"),
        code("# Chạy seed 0 của mọi cấu hình trước, để hết giờ vẫn có kết quả so sánh\n"
             "for seed in (0, 1, 2):\n    for cfg in " + repr(tuple(configs)) + ":\n"
             "        !python scripts/train/train.py --manifest data/manifest.csv.gz --config {cfg} --seed {seed} --out runs --workers 4\n"
             "        assert _exit_code == 0, (cfg, seed)\n"),
        code(("!python scripts/train/evaluate.py select --runs runs\n" if select else "") + "!cp data/tom_tat_du_lieu.json runs/\n"
             "!cd runs && zip -qr /kaggle/working/task58_runs.zip .\n!ls -la /kaggle/working/task58_runs.zip\n"),
    ]
    nb = {"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
                                       "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 4}
    return json.dumps(nb, ensure_ascii=False, indent=1) + "\n"


if __name__ == "__main__":
    for out, text in ((OUT, build()), (OUT_EXP, build(("C1", "R1"), select=False))):
        out.write_text(text, encoding="utf-8", newline="\n")
        print(out)
