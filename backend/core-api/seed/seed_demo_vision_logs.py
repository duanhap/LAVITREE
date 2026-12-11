#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Dữ liệu GIẢ để demo tab "Nhận diện ảnh" trong trang Quan sát AI (TASK-44). CHỈ CHẠY VỚI POSTGRES LOCAL.

Tạo log `VisionInferenceLogs` cho N ngày tính tới hiện tại (mặc định 60 ngày, ~830 lượt/ngày ≈ 50.000 dòng):
  - nhịp ngày/đêm theo giờ Việt Nam (sáng 7–10 h và chiều 15–18 h đông, đêm rất ít), cuối tuần đông hơn;
  - tỷ lệ OOD ~8–12%, chưa chắc chắn ~15–20%, ảnh không hợp lệ ~3%, lỗi hệ thống ~1%; ~60% lượt là khách;
  - hai phiên bản model (đổi phiên bản 20 ngày trước);
  - ĐỢT DRIFT dựng sẵn ở 7 ngày gần nhất: confidence trung vị giảm ~0,12, nhiều lớp "mùa mới" (ngô, nho) xuất hiện;
  - SỰ CỐ gần hiện tại: 20 phút ai-service không trả lời (kết thúc vài phút trước), trước đó độ trễ P95 cao;
  - ~70 ca chuyên gia đã kết luận (≈ 80% "Model đúng", có cặp nhầm lẫn thật như mốc sương ↔ đốm vòng),
    là `DiagnosisRecords` mới (Notes = "[seed-demo-vision]") của vài nông dân demo, log tương ứng trỏ tới ca đó.

Đánh dấu: mọi log có `ModelVersion` bắt đầu bằng "seed-demo" (lỗi AI_UNAVAILABLE không có phiên bản thật nên ghi
"seed-demo"); ca chuyên gia có Notes "[seed-demo-vision]"; nông dân demo có email "seed-demo-vision+N@lavitree.local".

Cách dùng (thư mục backend/core-api):
    python seed/seed_demo_vision_logs.py seed  --dsn "host=127.0.0.1 port=55434 dbname=lavitree_t44 user=postgres password=..."
    python seed/seed_demo_vision_logs.py clean --dsn "..."
    python seed/seed_demo_vision_logs.py reset --dsn "..."     # clean rồi seed lại (sự cố luôn "vừa xảy ra")
Tùy chọn: --days 60 --per-day 830 --incident-minutes-ago 4 --random-seed 44.
Không truyền --dsn thì đọc SEED_DB_DSN, rồi SUPABASE_CONNECTION_STRING (dạng Npgsql), giống seed_demo_admin_stats.py.

AN TOÀN: dùng lại đúng hàm chặn của seed_demo_admin_stats.py: từ chối nếu host không phải 127.0.0.1 / localhost,
hoặc chuỗi kết nối có chữ "supabase". Không có cờ bỏ qua. Không ghi ảnh, base64 hay URL ảnh vào log.
"""
from __future__ import annotations

import argparse
import csv
import io
import math
import os
import random
import sys
import uuid
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from seed_demo_admin_stats import guard_local, resolve_dsn, psycopg2  # noqa: E402  (chốt an toàn dùng chung)

LOG_MARK = "seed-demo"
NOTE_MARK = "[seed-demo-vision]"
EMAIL_PATTERN = "seed-demo-vision+%@lavitree.local"
VN = timezone(timedelta(hours=7))
OLD_MODEL = "seed-demo:sha256:4f1c2a9e07b3"
NEW_MODEL = "seed-demo:sha256:9d81e6b2c450"
MODEL_SWITCH_DAYS_AGO = 20
DRIFT_DAYS = 7
UNCERTAIN_AT = 0.70

# Lượt theo giờ VN (0..23): sáng và chiều đông, đêm rất ít
HOUR_WEIGHTS = [0.3, 0.2, 0.15, 0.15, 0.3, 1.2, 3.0, 5.5, 6.5, 6.0, 4.5, 3.0,
                2.2, 2.4, 3.5, 5.0, 5.8, 5.2, 3.6, 2.6, 2.0, 1.4, 0.9, 0.5]

# Lớp "mùa mới" cho đợt drift: khớp theo chuỗi con trong ClassCode
SEASON_HINTS = ["Corn_(maize)___Common_rust", "Corn_(maize)___Northern_Leaf_Blight", "Corn_(maize)___Cercospora",
                "Grape___Black_rot", "Grape___Esca"]
# Cặp hay nhầm (model đoán -> chuyên gia kết luận), theo chuỗi con
CONFUSION_HINTS = [
    ("Tomato___Late_blight", "Tomato___Early_blight"),
    ("Tomato___Early_blight", "Tomato___Late_blight"),
    ("Tomato___Target_Spot", "Tomato___Bacterial_spot"),
    ("Corn_(maize)___Northern_Leaf_Blight", "Corn_(maize)___Cercospora"),
    ("Grape___Black_rot", "Grape___Esca"),
    ("Potato___Early_blight", "Potato___Late_blight"),
    ("Tomato___Septoria_leaf_spot", "Tomato___Target_Spot"),
]
COLUMNS = ['Id', 'CreatedAt', 'UserId', 'Outcome', 'Top1ClassCode', 'Confidence', 'EnergyScore', 'VegetationRatio',
           'ConfusionGroup', 'ModelVersion', 'InferenceMs', 'TotalMs', 'ImageBytes', 'DiagnosisRecordId', 'ErrorCode']


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def in_dist_energy(r: random.Random) -> float:
    """Energy = logsumexp(logits): lá thật quanh -0,55, luôn trên ngưỡng OOD -2,5 (OOD khi energy < ngưỡng)."""
    return round(max(-2.4, r.gauss(-0.6, 0.45)), 4)


def find_code(codes: list[str], hint: str) -> str | None:
    for c in codes:
        if c.startswith(hint) or hint in c:
            return c
    return None


class Gen:
    def __init__(self, rng: random.Random, now: datetime, codes: list[str], users: list[str]):
        self.rng = rng
        self.now = now
        self.codes = codes
        self.users = users
        self.season = [c for c in (find_code(codes, h) for h in SEASON_HINTS) if c]
        # Trọng số lớp lúc bình thường: vài lớp phổ biến, lớp "khỏe" vừa phải, lớp mùa mới rất ít
        self.base_w = {}
        for c in codes:
            w = rng.choice([0.4, 0.8, 1, 1.5, 2.5, 4])
            if c.endswith("healthy"):
                w *= 0.6
            if c in self.season:
                w = 0.15
            self.base_w[c] = w
        self.drift_w = dict(self.base_w)
        for c in self.season:
            self.drift_w[c] = 9.0  # mùa mới: ngô, nho tăng vọt

    def model_for(self, t: datetime) -> str:
        return NEW_MODEL if t >= self.now - timedelta(days=MODEL_SWITCH_DAYS_AGO) else OLD_MODEL

    def pick_class(self, drift: bool) -> str:
        w = self.drift_w if drift else self.base_w
        return self.rng.choices(self.codes, weights=[w[c] for c in self.codes])[0]

    def confidence(self, drift: bool, cls: str) -> float:
        r = self.rng
        # Hỗn hợp: phần lớn tự tin, một phần thấp. Drift: đỉnh tụt ~0,12 và nhiều ca thấp hơn; lớp mùa mới kém hơn nữa.
        low_p = 0.17 if not drift else 0.24
        mu = 0.905 if not drift else 0.785
        if drift and cls in self.season:
            mu -= 0.04
        if r.random() < low_p:
            return round(r.uniform(0.32, UNCERTAIN_AT - 0.005), 4)
        return round(clamp(r.gauss(mu, 0.06), 0.40, 0.9995), 4)

    def user(self) -> str | None:
        return None if (self.rng.random() < 0.60 or not self.users) else self.rng.choice(self.users)

    def normal_row(self, t: datetime, drift: bool, slow: bool = False) -> list:
        r = self.rng
        model = self.model_for(t)
        img = int(r.lognormvariate(math.log(650_000), 0.55))
        u = self.user()
        roll = r.random()
        night = t.astimezone(VN).hour < 6
        infer = int(clamp(r.gauss(105 if night else 125, 28), 45, 600))
        total = int(r.lognormvariate(math.log(950 + infer), 0.42))
        if slow:
            total = int(r.uniform(5600, 9800)) if r.random() < 0.7 else total * 3
            infer = int(infer * r.uniform(4, 9))
        # ~1% lỗi hệ thống, ~3% ảnh không hợp lệ, ~10% OOD (cuối tuần/trưa nhiều ảnh xấu hơn một chút)
        if roll < 0.006:
            return [t, u, "AI_UNAVAILABLE", None, None, None, None, None, LOG_MARK, None,
                    r.choice([30_050, 30_080, int(r.uniform(15, 90))]), img, None,
                    r.choice(["AI_TIMEOUT", "AI_CONNECTION_FAILED", "AI_HTTP_503"])]
        if roll < 0.008:
            return [t, u, "STORAGE_ERROR", self.pick_class(drift), self.confidence(drift, "x"), in_dist_energy(r),
                    round(r.uniform(0.15, 0.8), 4), None, model, infer, total + 400, img, None, "MINIO_UPLOAD_FAILED"]
        if roll < 0.010:
            return [t, u, "INTERNAL_ERROR", self.pick_class(drift), self.confidence(drift, "x"), in_dist_energy(r),
                    round(r.uniform(0.15, 0.8), 4), None, model, infer, total, img, None, "DB_SAVE_FAILED"]
        if roll < 0.040:
            code = r.choice(["UNSUPPORTED_FILE", "AI_422", "AI_422", "MISSING_IMAGE", "AI_400"])
            ai = code.startswith("AI_")
            return [t, u, "INVALID_IMAGE", None, None, None, None, None, model if ai else LOG_MARK,
                    infer if ai else None, int(r.uniform(8, 60)) + (infer if ai else 0), img if code != "MISSING_IMAGE" else None,
                    None, code]
        ood_p = 0.10 + (0.02 if t.astimezone(VN).weekday() >= 5 else 0)
        if roll < 0.040 + ood_p:
            low_veg = r.random() < 0.45
            return [t, u, "OOD", None, round(r.uniform(0.18, 0.62), 4), round(min(-2.55, r.gauss(-4.4, 0.8)), 4),
                    round(r.uniform(0.0, 0.049), 4) if low_veg else round(r.uniform(0.05, 0.35), 4),
                    None, model, infer, int(total * 0.8), img, None, None]
        cls = self.pick_class(drift)
        conf = self.confidence(drift, cls)
        outcome = "CONFIDENT" if conf >= UNCERTAIN_AT else "UNCERTAIN"
        group = None
        if outcome == "UNCERTAIN":
            group = cls.split("___")[0].replace("_(maize)", "").replace("_(including_sour)", "").lower() + "_leaf_spots"
        return [t, u, outcome, cls, conf, in_dist_energy(r), round(r.uniform(0.12, 0.88), 4), group,
                model, infer, total, img, None, None]


def ensure_farmers(cur, rng: random.Random) -> list[str]:
    ids = []
    for n in range(1, 9):
        fid = str(uuid.uuid4())
        cur.execute(
            'INSERT INTO "Users" ("Id","Email","PasswordHash","FullName","Phone","Role","CreatedAt","IsDeleted") '
            "VALUES (%s,%s,'seed-demo-khong-dang-nhap',%s,NULL,'FARMER',%s,false)",
            (fid, f"seed-demo-vision+{n}@lavitree.local", f"Nông dân demo ảnh {n}",
             datetime.now(timezone.utc) - timedelta(days=rng.randint(70, 200))),
        )
        ids.append(fid)
    return ids


def seed(conn, args) -> None:
    cur = conn.cursor()
    cur.execute('SELECT COUNT(*) FROM "VisionInferenceLogs" WHERE "ModelVersion" LIKE %s', (f"{LOG_MARK}%",))
    if cur.fetchone()[0] > 0:
        print("Đã có log seed-demo. Dùng 'reset' để xóa và tạo lại, hoặc 'clean' để xóa.")
        sys.exit(1)
    rng = random.Random(args.random_seed)
    now = datetime.now(timezone.utc).replace(microsecond=0)
    start = now - timedelta(days=args.days)

    cur.execute('SELECT "Id","ClassCode" FROM "Diseases" ORDER BY "Id"')
    diseases = cur.fetchall()
    if not diseases:
        print("Bảng Diseases trống: cần seed danh mục bệnh trước (Core tự seed khi khởi động).")
        sys.exit(1)
    code_to_id = {c: i for i, c in diseases}
    codes = [c for _, c in diseases]
    farmers = ensure_farmers(cur, rng)
    gen = Gen(rng, now, codes, farmers)

    incident_end = now - timedelta(minutes=args.incident_minutes_ago)
    incident_start = incident_end - timedelta(minutes=20)
    slow_start = incident_start - timedelta(minutes=15)
    drift_start = now - timedelta(days=DRIFT_DAYS)

    rows: list[list] = []
    # 1. Lưu lượng bình thường theo giờ (Poisson), bỏ trống đoạn sự cố để dựng riêng
    t_hour = start.replace(minute=0, second=0)
    while t_hour < now:
        vn = t_hour.astimezone(VN)
        weekend = 1.18 if vn.weekday() >= 5 else 1.0
        growth = 0.85 + 0.3 * ((t_hour - start).total_seconds() / max(1, (now - start).total_seconds()))
        lam = args.per_day * HOUR_WEIGHTS[vn.hour] / sum(HOUR_WEIGHTS) * weekend * growth
        n = poisson(rng, lam)
        for _ in range(n):
            t = t_hour + timedelta(seconds=rng.uniform(0, 3600))
            if t < start or t >= now or slow_start <= t < incident_end:
                continue
            rows.append(gen.normal_row(t, drift=t >= drift_start))
        t_hour += timedelta(hours=1)

    # 2. Sự cố: 15 phút chậm dần (P95 cao) rồi 20 phút ai-service không trả lời
    t = slow_start
    while t < incident_start:
        rows.append(gen.normal_row(t, drift=True, slow=True))
        t += timedelta(seconds=rng.uniform(25, 50))
    t = incident_start
    incident_rows = 0
    while t < incident_end:
        timeout = rng.random() < 0.7
        rows.append([t, gen.user(), "AI_UNAVAILABLE", None, None, None, None, None, LOG_MARK, None,
                     int(rng.uniform(30_010, 30_120)) if timeout else int(rng.uniform(12, 80)),
                     int(rng.lognormvariate(math.log(650_000), 0.5)), None,
                     "AI_TIMEOUT" if timeout else "AI_CONNECTION_FAILED"])
        incident_rows += 1
        t += timedelta(seconds=rng.uniform(25, 45))

    # 3. Ca chuyên gia: DiagnosisRecords mới có kết luận + log trỏ tới ca đó
    pairs = []
    for a, b in CONFUSION_HINTS:
        ca, cb = find_code(codes, a), find_code(codes, b)
        if ca and cb and ca != cb:
            pairs.append((ca, cb))
    n_cases = rng.randint(64, 76)
    verdicts = {"CORRECT": 0, "INCORRECT": 0, "INCONCLUSIVE": 0}
    for _ in range(n_cases):
        # Rải đều 60 ngày, nhiều hơn gần đây (chuyên gia mới bắt đầu dùng nút Đúng/Sai)
        age = timedelta(days=args.days * (rng.random() ** 1.6))
        created = max(start + timedelta(hours=1), now - age - timedelta(hours=6))
        reviewed = min(now - timedelta(minutes=30), created + timedelta(hours=rng.lognormvariate(math.log(8), 0.6)))
        roll = rng.random()
        if pairs and roll < 0.18:
            predicted, truth = rng.choice(pairs)
            verdict = "INCORRECT"
        elif not pairs and roll < 0.18:
            predicted = rng.choice(codes)
            truth = rng.choice([c for c in codes if c != predicted])
            verdict = "INCORRECT"
        elif roll < 0.255:
            predicted, truth, verdict = rng.choice(codes), None, "INCONCLUSIVE"
        else:
            predicted, truth, verdict = gen.pick_class(created >= drift_start), None, "CORRECT"
        verdicts[verdict] += 1
        conf = gen.confidence(created >= drift_start, predicted)
        if verdict != "CORRECT":
            conf = round(min(conf, rng.uniform(0.45, 0.86)), 4)
        rec_id = str(uuid.uuid4())
        user = rng.choice(farmers)
        cur.execute(
            'INSERT INTO "DiagnosisRecords" ("Id","UserId","DiseaseId","OriginalImageUrl","Confidence","IsUncertain",'
            '"Notes","CreatedAt","IsDeleted","RequiresExpert","ExpertNotes","ExpertReviewedAt","ExpertVerdict","ExpertDiseaseId") '
            "VALUES (%s,%s,%s,'',%s,%s,%s,%s,false,true,%s,%s,%s,%s)",
            (rec_id, user, code_to_id[predicted], conf, conf < UNCERTAIN_AT, NOTE_MARK, created,
             "Kết luận demo của chuyên gia.", reviewed, verdict, code_to_id[truth] if truth else None),
        )
        outcome = "CONFIDENT" if conf >= UNCERTAIN_AT else "UNCERTAIN"
        infer = int(clamp(rng.gauss(125, 28), 45, 600))
        rows.append([created, user, outcome, predicted, conf, in_dist_energy(rng), round(rng.uniform(0.15, 0.85), 4),
                     None, gen.model_for(created), infer, int(rng.lognormvariate(math.log(1100), 0.4)),
                     int(rng.lognormvariate(math.log(650_000), 0.5)), rec_id, None])

    # 4. Nạp nhanh bằng COPY
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")  # mã lớp có dấu phẩy, ví dụ "Pepper,_bell___healthy"
    for r in rows:
        vals = [str(uuid.uuid4())] + r
        writer.writerow(["" if v is None else (v.isoformat() if isinstance(v, datetime) else v) for v in vals])
    buf.seek(0)
    cols = ",".join(f'"{c}"' for c in COLUMNS)
    cur.copy_expert(f'COPY "VisionInferenceLogs" ({cols}) FROM STDIN WITH (FORMAT csv, NULL \'\')', buf)
    conn.commit()

    last30 = sum(1 for r in rows if r[0] >= now - timedelta(days=30))
    print(f"Đã tạo {len(rows):,} log ({last30:,} trong 30 ngày qua), {n_cases} ca chuyên gia "
          f"(đúng {verdicts['CORRECT']}, sai {verdicts['INCORRECT']}, chưa kết luận {verdicts['INCONCLUSIVE']}), "
          f"{len(farmers)} nông dân demo.")
    print(f"Lớp mùa mới (drift 7 ngày): {', '.join(gen.season) or '(không tìm thấy, drift chỉ còn phần confidence)'}")
    print(f"Sự cố: chậm {slow_start.astimezone(VN):%H:%M}–{incident_start.astimezone(VN):%H:%M}, "
          f"ai-service không trả lời {incident_start.astimezone(VN):%H:%M}–{incident_end.astimezone(VN):%H:%M} "
          f"giờ VN ({incident_rows} lượt). Cảnh báo 30 phút sẽ tắt dần sau khoảng {30 + args.incident_minutes_ago} phút.")


def poisson(rng: random.Random, lam: float) -> int:
    if lam <= 0:
        return 0
    if lam > 60:  # xấp xỉ chuẩn cho nhanh
        return max(0, int(round(rng.gauss(lam, math.sqrt(lam)))))
    k, p, limit = 0, 1.0, math.exp(-lam)
    while True:
        p *= rng.random()
        if p <= limit:
            return k
        k += 1


def clean(conn) -> None:
    cur = conn.cursor()
    cur.execute('DELETE FROM "VisionInferenceLogs" WHERE "ModelVersion" LIKE %s', (f"{LOG_MARK}%",))
    logs = cur.rowcount
    cur.execute('DELETE FROM "DiagnosisRecords" WHERE "Notes" = %s', (NOTE_MARK,))
    recs = cur.rowcount
    cur.execute('SELECT "Id" FROM "Users" WHERE "Email" LIKE %s', (EMAIL_PATTERN,))
    user_ids = [r[0] for r in cur.fetchall()]
    if user_ids:
        # Dữ liệu khác nông dân demo có thể đã tạo khi thử giao diện
        for table in ("CarePlans", "ChatPlanApprovals", "ChatSessions", "FarmerProfiles", "DiagnosisRecords"):
            cur.execute("SELECT to_regclass(%s)", (f'public."{table}"',))
            if cur.fetchone()[0] is not None:
                cur.execute(f'DELETE FROM "{table}" WHERE "UserId" = ANY(%s::uuid[])', (user_ids,))
        cur.execute('UPDATE "VisionInferenceLogs" SET "UserId" = NULL WHERE "UserId" = ANY(%s::uuid[])', (user_ids,))
        cur.execute('DELETE FROM "Users" WHERE "Id" = ANY(%s::uuid[])', (user_ids,))
    conn.commit()
    print(f"Đã xóa dữ liệu seed-demo nhận diện ảnh: {logs:,} log, {recs} ca chuyên gia, {len(user_ids)} nông dân demo.")


def main() -> int:
    ap = argparse.ArgumentParser(description="Log giả demo tab Nhận diện ảnh (chỉ Postgres local).")
    ap.add_argument("command", choices=["seed", "clean", "reset"])
    ap.add_argument("--dsn", help="Chuỗi kết nối libpq tới Postgres LOCAL")
    ap.add_argument("--days", type=int, default=60)
    ap.add_argument("--per-day", type=float, default=830.0, help="Số lượt trung bình mỗi ngày")
    ap.add_argument("--incident-minutes-ago", type=int, default=4, help="Sự cố kết thúc bao nhiêu phút trước")
    ap.add_argument("--random-seed", type=int, default=44)
    args = ap.parse_args()

    dsn = resolve_dsn(args.dsn)
    guard_local(dsn)
    conn = psycopg2.connect(dsn)
    try:
        cur = conn.cursor()
        cur.execute("SELECT current_database()")
        db = cur.fetchone()[0]
        p = psycopg2.extensions.parse_dsn(dsn)
        print(f"[seed-demo] Kết nối Postgres local: {p.get('host')}:{p.get('port', '5432')}, CSDL '{db}'.")
        if args.command in ("clean", "reset"):
            clean(conn)
        if args.command in ("seed", "reset"):
            seed(conn, args)
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
