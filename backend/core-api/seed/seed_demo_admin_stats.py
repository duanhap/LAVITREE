#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Dữ liệu GIẢ để demo trang Tổng quan Admin (TASK-42). CHỈ CHẠY VỚI POSTGRES LOCAL.

Tạo khoảng 90 ngày dữ liệu tính tới hôm nay:
  - vài chục nông dân (email seed-demo+N@lavitree.local, không đăng nhập được),
  - vài trăm đơn hàng đủ 5 trạng thái, COD và VietQR, ghi chú bắt đầu bằng "[seed-demo]",
    doanh thu tăng nhẹ theo thời gian và cao hơn vào cuối tuần,
  - vài trăm lượt chẩn đoán nhiều loại bệnh, có ca chưa chắc chắn và ca cần chuyên gia
    (phần lớn đã được duyệt, vài ca gần đây còn chờ), ghi chú "[seed-demo]",
  - ~10 sản phẩm vật tư tên chung chung (đánh dấu InfoSourceUrl = 'seed-demo://product'),
    2 sản phẩm tồn kho thấp để thấy cảnh báo "Sắp hết".

Cách dùng (thư mục backend/core-api):
    python seed/seed_demo_admin_stats.py seed  --dsn "host=127.0.0.1 port=55432 dbname=lavitree user=postgres password=..."
    python seed/seed_demo_admin_stats.py clean --dsn "..."
    python seed/seed_demo_admin_stats.py reset --dsn "..."    # clean rồi seed lại
Không truyền --dsn thì đọc SEED_DB_DSN, rồi SUPABASE_CONNECTION_STRING (dạng Npgsql "Host=...;Port=...").

AN TOÀN: từ chối chạy nếu host không phải 127.0.0.1 / localhost, hoặc chuỗi kết nối có chữ "supabase".
Không có cờ bỏ qua: dữ liệu giả không bao giờ được ghi lên Supabase / production.
"""
from __future__ import annotations

import argparse
import math
import os
import random
import sys
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

try:
    import psycopg2
    import psycopg2.extras
except ImportError:
    print("Cần psycopg2: pip install psycopg2-binary")
    sys.exit(2)

MARK = "[seed-demo]"
EMAIL_PATTERN = "seed-demo+%@lavitree.local"
PRODUCT_MARK = "seed-demo://product"
LOCAL_HOSTS = {"127.0.0.1", "localhost"}
VN = timezone(timedelta(hours=7))
DAYS = 90

FAMILY = ["Nguyễn", "Trần", "Lê", "Phạm", "Hoàng", "Huỳnh", "Phan", "Vũ", "Võ", "Đặng", "Bùi", "Đỗ", "Hồ", "Ngô", "Dương"]
MIDDLE = ["Văn", "Thị", "Hữu", "Minh", "Ngọc", "Thanh", "Quốc", "Đức", "Thu", "Kim"]
GIVEN = ["An", "Bình", "Cường", "Dũng", "Hà", "Hải", "Hạnh", "Hòa", "Hùng", "Lan", "Long", "Mai", "Nam", "Nga",
         "Phúc", "Quang", "Sơn", "Tâm", "Thảo", "Trung", "Tuấn", "Vân", "Yến", "Lộc", "Khánh"]
PROVINCES = ["Lâm Đồng", "Đắk Lắk", "Tiền Giang", "Bến Tre", "Sơn La", "Hưng Yên", "Bắc Giang", "Đồng Tháp", "Gia Lai"]

# Sản phẩm demo: tên chung chung (không dùng tên thương mại thật), giá, tồn kho, loại
DEMO_PRODUCTS = [
    ("Thuốc trừ nấm gốc đồng 77WP (gói 100g)", 38000, 140, "Hóa học"),
    ("Thuốc trừ nấm Mancozeb 80WP (gói 500g)", 72000, 95, "Hóa học"),
    ("Thuốc trừ sâu sinh học Bt (gói 100g)", 46000, 7, "Sinh học"),
    ("Chế phẩm nấm đối kháng Trichoderma (1kg)", 65000, 160, "Sinh học"),
    ("Thuốc trừ nhện Abamectin 3.6EC (chai 100ml)", 54000, 3, "Hóa học"),
    ("Phân bón lá NPK 20-20-20 (gói 1kg)", 89000, 220, "Vật tư canh tác"),
    ("Dầu khoáng SK 99EC (chai 1 lít)", 125000, 60, "Sinh học"),
    ("Bình phun điện 16 lít", 690000, 25, "Vật tư canh tác"),
    ("Bẫy dính côn trùng màu vàng (bộ 20 tấm)", 85000, 120, "Vật tư canh tác"),
    ("Vôi bột xử lý đất (bao 25kg)", 110000, 80, "Vật tư canh tác"),
]


# ------------------------------------------------------------------ kết nối & chốt an toàn
def npgsql_to_libpq(conn: str) -> str:
    """'Host=127.0.0.1;Port=55432;Database=x;Username=u;Password=p' -> chuỗi libpq."""
    keymap = {"host": "host", "server": "host", "port": "port", "database": "dbname", "username": "user",
              "user id": "user", "userid": "user", "password": "password"}
    parts = []
    for item in conn.split(";"):
        if "=" not in item:
            continue
        k, v = item.split("=", 1)
        k = keymap.get(k.strip().lower())
        if k:
            parts.append(f"{k}={v.strip()}")
    return " ".join(parts)


def resolve_dsn(cli_dsn: str | None) -> str:
    if cli_dsn:
        return cli_dsn
    if os.environ.get("SEED_DB_DSN"):
        return os.environ["SEED_DB_DSN"]
    if os.environ.get("SUPABASE_CONNECTION_STRING"):
        return npgsql_to_libpq(os.environ["SUPABASE_CONNECTION_STRING"])
    print("Thiếu chuỗi kết nối: dùng --dsn hoặc đặt SEED_DB_DSN.")
    sys.exit(2)


def guard_local(dsn: str) -> None:
    if "supabase" in dsn.lower():
        refuse("chuỗi kết nối có chữ 'supabase'")
    try:
        params = psycopg2.extensions.parse_dsn(dsn)
    except psycopg2.ProgrammingError as e:
        refuse(f"không đọc được chuỗi kết nối ({e})")
    host = (params.get("host") or "").strip().lower()
    if host not in LOCAL_HOSTS:
        refuse(f"host là '{host or '(trống)'}', không phải 127.0.0.1 hoặc localhost")
    if "hostaddr" in params:
        refuse("không chấp nhận hostaddr (có thể trỏ ra ngoài máy)")


def refuse(reason: str) -> None:
    print("!" * 72)
    print(f"  [AN TOÀN CSDL] TỪ CHỐI chạy seed demo: {reason}.")
    print("  Script này chỉ ghi dữ liệu giả vào Postgres trên máy local (127.0.0.1 / localhost).")
    print("!" * 72)
    sys.exit(2)


# ------------------------------------------------------------------ sinh dữ liệu
def vn_to_utc(d: date, hour: int, minute: int) -> datetime:
    return datetime(d.year, d.month, d.day, hour, minute, tzinfo=VN).astimezone(timezone.utc)


def day_weight(i: int, d: date, rng: random.Random) -> float:
    """Xu hướng tăng nhẹ (~+60% sau 90 ngày), cuối tuần cao hơn, cộng nhiễu."""
    trend = 1.0 + 0.6 * (i / DAYS)
    weekend = 1.45 if d.weekday() >= 5 else (1.1 if d.weekday() == 4 else 1.0)
    wave = 1.0 + 0.12 * math.sin(i / 6.0)
    return trend * weekend * wave * rng.uniform(0.75, 1.25)


def poisson(rng: random.Random, lam: float) -> int:
    l, k, p = math.exp(-lam), 0, 1.0
    while True:
        p *= rng.random()
        if p <= l:
            return k
        k += 1


def seed(conn, rng: random.Random) -> None:
    cur = conn.cursor()
    cur.execute('SELECT COUNT(*) FROM "Users" WHERE "Email" LIKE %s', (EMAIL_PATTERN,))
    if cur.fetchone()[0] > 0:
        print("Đã có dữ liệu seed-demo. Dùng 'reset' để xóa và tạo lại, hoặc 'clean' để xóa.")
        sys.exit(1)

    today = datetime.now(VN).date()
    start = today - timedelta(days=DAYS - 1)
    now_utc = datetime.now(timezone.utc)

    # Sản phẩm: dùng sản phẩm đang bán được + sản phẩm demo
    products: list[tuple[int, Decimal, float]] = []  # (id, giá, trọng số bán)
    for name, price, stock, mtype in DEMO_PRODUCTS:
        cur.execute(
            'INSERT INTO "Products" ("Name","Price","DosageInstruction","StockQuantity","CreatedAt","IsDeleted",'
            '"IsAllowed","RainResistant","MedicineType","Availability","InfoSourceUrl") '
            "VALUES (%s,%s,%s,%s,%s,false,true,false,%s,'IN_STOCK',%s) RETURNING \"Id\"",
            (name, Decimal(price), "Theo hướng dẫn trên nhãn.", stock, vn_to_utc(start - timedelta(days=30), 9, 0),
             mtype, PRODUCT_MARK),
        )
        products.append((cur.fetchone()[0], Decimal(price), rng.uniform(0.5, 2.2)))
    cur.execute(
        'SELECT "Id","Price" FROM "Products" WHERE NOT "IsDeleted" AND "IsAllowed" AND "Price" > 0 '
        'AND UPPER("Availability") <> \'NOT_SOLD\' AND COALESCE("InfoSourceUrl",\'\') <> %s',
        (PRODUCT_MARK,),
    )
    for pid, price in cur.fetchall():
        products.append((pid, Decimal(price), rng.uniform(1.0, 2.5)))
    weights = [w for _, _, w in products]

    # Nông dân: 15 tài khoản cũ (trước kỳ), còn lại đăng ký rải trong 90 ngày, càng về sau càng nhiều
    farmers: list[tuple[str, date]] = []
    n_farmers = 48
    for n in range(1, n_farmers + 1):
        if n <= 15:
            joined = start - timedelta(days=rng.randint(10, 120))
        else:
            joined = start + timedelta(days=int(DAYS * math.sqrt(rng.random())) - 1)
            joined = min(joined, today)
        fid = str(uuid.uuid4())
        name = f"{rng.choice(FAMILY)} {rng.choice(MIDDLE)} {rng.choice(GIVEN)}"
        cur.execute(
            'INSERT INTO "Users" ("Id","Email","PasswordHash","FullName","Phone","Role","CreatedAt","IsDeleted") '
            "VALUES (%s,%s,'seed-demo-khong-dang-nhap',%s,NULL,'FARMER',%s,false)",
            (fid, f"seed-demo+{n}@lavitree.local", f"{name} (demo)", vn_to_utc(joined, rng.randint(6, 21), rng.randint(0, 59))),
        )
        farmers.append((fid, joined))

    def pick_farmer(d: date) -> str:
        eligible = [f for f, j in farmers if j <= d]
        return rng.choice(eligible) if eligible else farmers[0][0]

    # Đơn hàng
    orders = items = 0
    for i in range(DAYS):
        d = start + timedelta(days=i)
        for _ in range(poisson(rng, 4.0 * day_weight(i, d, rng))):
            hour = rng.choices(range(6, 23), weights=[2, 4, 5, 5, 4, 3, 3, 3, 4, 5, 6, 7, 7, 6, 4, 2, 1])[0]
            created = vn_to_utc(d, hour, rng.randint(0, 59))
            if created > now_utc:
                created = now_utc - timedelta(minutes=rng.randint(5, 120))
            age = (today - d).days
            if age <= 1:
                status = rng.choices(["PENDING", "CONFIRMED", "SHIPPING", "CANCELLED"], [50, 25, 20, 5])[0]
            elif age <= 4:
                status = rng.choices(["PENDING", "CONFIRMED", "SHIPPING", "COMPLETED", "CANCELLED"], [10, 15, 35, 32, 8])[0]
            else:
                status = rng.choices(["COMPLETED", "CANCELLED", "SHIPPING"], [86, 12, 2])[0]
            pay = "VIETQR" if rng.random() < (0.3 + 0.2 * i / DAYS) else "COD"
            chosen = rng.choices(products, weights=weights, k=rng.choices([1, 2, 3], [55, 32, 13])[0])
            lines: dict[int, tuple[Decimal, int]] = {}
            for pid, price, _ in chosen:
                qty = rng.choices([1, 2, 3, 4, 6], [45, 28, 14, 8, 5])[0]
                old = lines.get(pid, (price, 0))
                lines[pid] = (price, old[1] + qty)
            total = sum(p * q for p, q in lines.values())
            oid = str(uuid.uuid4())
            province = rng.choice(PROVINCES)
            cur.execute(
                'INSERT INTO "Orders" ("Id","UserId","TotalAmount","Status","PaymentMethod","ShippingAddress",'
                '"PhoneNumber","ReceiverName","Notes","CreatedAt","UpdatedAt","IsDeleted") '
                "VALUES (%s,%s,%s,%s,%s,%s,'0900000000',NULL,%s,%s,%s,false)",
                (oid, pick_farmer(d), total, status, pay, f"Địa chỉ demo, {province}", f"{MARK} đơn demo", created,
                 created + timedelta(hours=rng.randint(1, 72)) if status != "PENDING" else None),
            )
            for pid, (price, qty) in lines.items():
                cur.execute(
                    'INSERT INTO "OrderItems" ("OrderId","ProductId","Quantity","UnitPrice") VALUES (%s,%s,%s,%s)',
                    (oid, pid, qty, price),
                )
                items += 1
            orders += 1

    # Chẩn đoán: bệnh có trọng số (bệnh hay gặp nhiều hơn), ít ca "Cây khỏe mạnh"
    cur.execute('SELECT "Id","PathogenType" FROM "Diseases" WHERE NOT "IsDeleted"')
    diseases = cur.fetchall()
    if not diseases:
        print("Không có bệnh nào trong bảng Diseases: bỏ qua phần chẩn đoán.")
    d_weights = [(0.25 if ptype == "Khỏe mạnh" else rng.choice([0.5, 1, 1, 2, 3, 5])) for _, ptype in diseases]
    diag = experts = pending = 0
    for i in range(DAYS if diseases else 0):
        d = start + timedelta(days=i)
        for _ in range(poisson(rng, 3.2 * day_weight(i, d, rng))):
            created = vn_to_utc(d, rng.randint(6, 20), rng.randint(0, 59))
            if created > now_utc:
                created = now_utc - timedelta(minutes=rng.randint(5, 120))
            disease_id = rng.choices(diseases, weights=d_weights)[0][0]
            conf = round(rng.betavariate(6, 1.6), 3)
            uncertain = conf < 0.7
            requires_expert = rng.random() < (0.45 if uncertain else 0.05)
            reviewed = None
            if requires_expert:
                experts += 1
                age_h = (now_utc - created).total_seconds() / 3600
                wait_h = rng.lognormvariate(math.log(9), 0.7)
                if wait_h < age_h and rng.random() < 0.92:
                    reviewed = created + timedelta(hours=wait_h)
                else:
                    pending += 1
            cur.execute(
                'INSERT INTO "DiagnosisRecords" ("Id","UserId","DiseaseId","OriginalImageUrl","Confidence","IsUncertain",'
                '"Notes","CreatedAt","IsDeleted","RequiresExpert","ExpertNotes","ExpertReviewedAt") '
                "VALUES (%s,%s,%s,'',%s,%s,%s,%s,false,%s,%s,%s)",
                (str(uuid.uuid4()), pick_farmer(d), disease_id, conf, uncertain, MARK, created, requires_expert,
                 "Phản hồi demo của chuyên gia." if reviewed else None, reviewed),
            )
            diag += 1

    conn.commit()
    print(f"Đã tạo: {len(DEMO_PRODUCTS)} sản phẩm demo, {n_farmers} nông dân, {orders} đơn ({items} dòng hàng), "
          f"{diag} lượt chẩn đoán ({experts} ca cần chuyên gia, {pending} ca còn chờ). Kỳ {start} -> {today}.")


def clean(conn) -> None:
    cur = conn.cursor()
    cur.execute('SELECT "Id" FROM "Users" WHERE "Email" LIKE %s', (EMAIL_PATTERN,))
    user_ids = [r[0] for r in cur.fetchall()]
    cur.execute(
        'DELETE FROM "OrderItems" WHERE "OrderId" IN (SELECT "Id" FROM "Orders" WHERE "Notes" LIKE %s)', (f"{MARK}%",)
    )
    cur.execute('DELETE FROM "Orders" WHERE "Notes" LIKE %s', (f"{MARK}%",))
    cur.execute('DELETE FROM "DiagnosisRecords" WHERE "Notes" = %s', (MARK,))
    if user_ids:
        # Dữ liệu khác người dùng demo có thể đã tạo khi thử giao diện (không có trong seed)
        for table in ("CarePlans", "ChatPlanApprovals", "ChatSessions", "FarmerProfiles", "DiagnosisRecords", "Orders"):
            cur.execute("SELECT to_regclass(%s)", (f'public."{table}"',))
            if cur.fetchone()[0] is None:
                continue
            if table == "Orders":
                cur.execute('DELETE FROM "OrderItems" WHERE "OrderId" IN (SELECT "Id" FROM "Orders" WHERE "UserId" = ANY(%s::uuid[]))', (user_ids,))
            cur.execute(f'DELETE FROM "{table}" WHERE "UserId" = ANY(%s::uuid[])', (user_ids,))
        cur.execute('DELETE FROM "Users" WHERE "Id" = ANY(%s::uuid[])', (user_ids,))
    # Sản phẩm demo: xóa hẳn nếu không còn đơn nào dùng; còn đơn thật dùng thì chỉ ẩn (IsDeleted)
    cur.execute('SELECT "Id" FROM "Products" WHERE "InfoSourceUrl" = %s', (PRODUCT_MARK,))
    prod_ids = [r[0] for r in cur.fetchall()]
    hidden = 0
    for pid in prod_ids:
        cur.execute('SELECT 1 FROM "OrderItems" WHERE "ProductId" = %s LIMIT 1', (pid,))
        if cur.fetchone():
            cur.execute('UPDATE "Products" SET "IsDeleted" = true WHERE "Id" = %s', (pid,))
            hidden += 1
        else:
            for table in ("DiseaseProducts", "ProductSuggestions", "ProductUsageRules"):
                cur.execute("SELECT to_regclass(%s)", (f'public."{table}"',))
                if cur.fetchone()[0] is not None:
                    cur.execute(f'DELETE FROM "{table}" WHERE "ProductId" = %s', (pid,))
            cur.execute('DELETE FROM "Products" WHERE "Id" = %s', (pid,))
    conn.commit()
    print(f"Đã xóa dữ liệu seed-demo: {len(user_ids)} nông dân, {len(prod_ids) - hidden} sản phẩm"
          + (f" (ẩn {hidden} sản phẩm còn đơn khác dùng)" if hidden else "") + ".")


def main() -> int:
    ap = argparse.ArgumentParser(description="Dữ liệu giả demo trang Tổng quan Admin (chỉ Postgres local).")
    ap.add_argument("command", choices=["seed", "clean", "reset"])
    ap.add_argument("--dsn", help="Chuỗi kết nối libpq tới Postgres LOCAL")
    ap.add_argument("--random-seed", type=int, default=42)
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
            seed(conn, random.Random(args.random_seed))
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
