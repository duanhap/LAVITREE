#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Kiểm thử E2E TASK-42: GET /api/v1/admin/stats/overview (thống kê trang Tổng quan Admin).

Cách chạy (Core local + Postgres local, KHÔNG BAO GIỜ trỏ tới Supabase):
    CORE_API_URL=http://localhost:5176 \
    ADMIN_EMAIL=admin@lavitree.vn ADMIN_PASSWORD=<mật khẩu admin local> \
    TEST_DB_DSN="host=127.0.0.1 port=55432 dbname=lavitree user=postgres password=<mật khẩu>" \
    python test_task42_admin_stats.py

Vì API không cho đặt CreatedAt (cần đơn lúc 23:30 UTC, đơn ở kỳ trước...), test ghi thẳng dữ liệu vào
Postgres local bằng psycopg2, trong một khoảng ngày ở năm 2001 không có dữ liệu thật, rồi xóa sạch ở cuối.
Dấu nhận biết: email t42-test-*@test.local, ghi chú đơn [t42-test], sản phẩm "[t42-test] ...".

Có 8 ca theo phiếu mục 4:
  test_overview_requires_admin, test_revenue_counts_only_completed, test_daily_bucket_uses_vietnam_timezone,
  test_empty_days_are_zero_filled, test_prev_period_zero_returns_null_pct, test_top_products_use_order_unit_price,
  test_response_has_no_pii, test_range_validation
Thêm ở vòng 2: test_admin_orders_period_filter (GET /orders/admin?from=&to= theo giờ VN, khớp phễu cùng kỳ).
"""
import json
import os
import sys
import uuid
import urllib.error
import urllib.request
from datetime import datetime, timezone
from decimal import Decimal

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_db_guard import guard_live_db  # noqa: E402

CORE_API_URL = os.environ.get("CORE_API_URL", "http://localhost:5176").rstrip("/")
guard_live_db(os.path.basename(__file__), CORE_API_URL)

ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "admin@lavitree.vn")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")
TEST_DB_DSN = os.environ.get("TEST_DB_DSN", "")

try:
    import psycopg2  # noqa: E402
except ImportError:
    print("Cần psycopg2 (pip install psycopg2-binary) để ghi dữ liệu thử vào Postgres local.")
    sys.exit(2)


def _guard_dsn(dsn: str) -> None:
    """Chỉ cho phép ghi vào Postgres trên máy này."""
    if not dsn:
        print("Thiếu TEST_DB_DSN (chuỗi kết nối Postgres local).")
        sys.exit(2)
    params = psycopg2.extensions.parse_dsn(dsn)
    host = (params.get("host") or "").lower()
    if host not in ("127.0.0.1", "localhost", "::1"):
        print(f"[AN TOÀN CSDL] TEST_DB_DSN trỏ tới '{host}', không phải máy local. Từ chối chạy.")
        sys.exit(2)


_guard_dsn(TEST_DB_DSN)

MARK = "t42-test"
RUN = uuid.uuid4().hex[:8]
WINDOW_FROM, WINDOW_TO = "2001-03-01", "2001-03-07"  # kỳ 7 ngày, kỳ trước 2001-02-22..28 để trống
EMPTY_FROM, EMPTY_TO = "2001-06-01", "2001-06-07"

FARMER_NAME = "Nguyễn Bí Mật T42"
FARMER_EMAIL = f"{MARK}-farmer-{RUN}@test.local"
FARMER_PHONE = "0909424242"
SHIP_ADDRESS = "123 Đường Bí Mật T42, Xã Thử Nghiệm"
SHIP_PHONE = "0988424242"
RECEIVER = "Người Nhận Bí Mật T42"
UNIT_PRICE = Decimal("100000")

passed = 0
failed = 0


def check(name: str, cond: bool, detail: str = "") -> None:
    global passed, failed
    if cond:
        passed += 1
        print(f"  [PASS] {name}")
    else:
        failed += 1
        print(f"  [FAIL] {name} {detail}")


def http(method: str, path: str, token: str | None = None, body: dict | None = None):
    headers = {"Accept": "application/json"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(f"{CORE_API_URL}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read().decode("utf-8")
            return r.status, raw
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8")


def overview(token: str, query: str):
    code, raw = http("GET", f"/api/v1/admin/stats/overview?{query}", token)
    return code, (json.loads(raw) if raw and code == 200 else raw), raw


def utc(s: str) -> datetime:
    return datetime.strptime(s, "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc)


# ------------------------------------------------------------------ seed / cleanup
def seed(cur) -> dict:
    farmer_id = uuid.uuid4()
    cur.execute(
        'INSERT INTO "Users" ("Id","Email","PasswordHash","FullName","Phone","Role","CreatedAt","IsDeleted") '
        "VALUES (%s,%s,'x',%s,%s,'FARMER',%s,false)",
        (str(farmer_id), FARMER_EMAIL, FARMER_NAME, FARMER_PHONE, utc("2001-03-01 03:00")),
    )
    cur.execute(
        'INSERT INTO "Products" ("Name","Price","DosageInstruction","StockQuantity","CreatedAt","IsDeleted",'
        '"IsAllowed","RainResistant","MedicineType","Availability") '
        "VALUES (%s,%s,'-',5,%s,false,true,false,'Hóa học','IN_STOCK') RETURNING \"Id\"",
        (f"[{MARK}] Thuốc thử {RUN}", UNIT_PRICE, utc("2001-01-01 00:00")),
    )
    product_id = cur.fetchone()[0]

    # (trạng thái, thanh toán, số lượng, thời điểm UTC). 12:00 VN = 05:00 UTC.
    orders = [
        ("PENDING", "COD", 1, "2001-03-02 05:00"),
        ("CONFIRMED", "COD", 2, "2001-03-02 05:00"),
        ("SHIPPING", "VIETQR", 3, "2001-03-02 05:00"),
        ("COMPLETED", "COD", 4, "2001-03-02 05:00"),
        ("COMPLETED", "VIETQR", 5, "2001-03-02 05:00"),
        ("CANCELLED", "COD", 6, "2001-03-02 05:00"),
        # Kiểm múi giờ: 23:30 UTC ngày 03/03 = 06:30 VN ngày 04/03; 16:30 UTC 04/03 = 23:30 VN 04/03
        ("COMPLETED", "COD", 1, "2001-03-03 23:30"),
        ("COMPLETED", "COD", 1, "2001-03-04 16:30"),
    ]
    for status, pay, qty, at in orders:
        oid = uuid.uuid4()
        cur.execute(
            'INSERT INTO "Orders" ("Id","UserId","TotalAmount","Status","PaymentMethod","ShippingAddress",'
            '"PhoneNumber","ReceiverName","Notes","CreatedAt","IsDeleted") '
            "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,false)",
            (str(oid), str(farmer_id), UNIT_PRICE * qty, status, pay, SHIP_ADDRESS, SHIP_PHONE, RECEIVER,
             f"[{MARK}] {RUN}", utc(at)),
        )
        cur.execute(
            'INSERT INTO "OrderItems" ("OrderId","ProductId","Quantity","UnitPrice") VALUES (%s,%s,%s,%s)',
            (str(oid), product_id, qty, UNIT_PRICE),
        )

    cur.execute('SELECT MIN("Id") FROM "Diseases"')
    disease_id = cur.fetchone()[0]
    # 2 lượt chẩn đoán: 1 ca cần chuyên gia, được duyệt sau đúng 10 giờ
    cur.execute(
        'INSERT INTO "DiagnosisRecords" ("Id","UserId","DiseaseId","OriginalImageUrl","Confidence","IsUncertain",'
        '"Notes","CreatedAt","IsDeleted","RequiresExpert","ExpertReviewedAt") '
        "VALUES (%s,%s,%s,'t42://img',0.9,false,%s,%s,false,false,NULL),"
        "       (%s,%s,%s,'t42://img',0.4,true,%s,%s,false,true,%s)",
        (str(uuid.uuid4()), str(farmer_id), disease_id, f"[{MARK}]", utc("2001-03-05 02:00"),
         str(uuid.uuid4()), str(farmer_id), disease_id, f"[{MARK}]", utc("2001-03-05 02:00"), utc("2001-03-05 12:00")),
    )
    return {"farmer_id": farmer_id, "product_id": product_id}


def cleanup(cur) -> None:
    cur.execute(
        'DELETE FROM "OrderItems" WHERE "OrderId" IN (SELECT "Id" FROM "Orders" WHERE "Notes" LIKE %s)',
        (f"[{MARK}]%",),
    )
    cur.execute('DELETE FROM "Orders" WHERE "Notes" LIKE %s', (f"[{MARK}]%",))
    cur.execute('DELETE FROM "DiagnosisRecords" WHERE "Notes" = %s', (f"[{MARK}]",))
    cur.execute('DELETE FROM "Products" WHERE "Name" LIKE %s', (f"[{MARK}]%",))
    cur.execute('DELETE FROM "Users" WHERE "Email" LIKE %s', (f"{MARK}-%@test.local",))


# ------------------------------------------------------------------ tests
def test_overview_requires_admin(farmer_token: str) -> None:
    print("\n[1] test_overview_requires_admin")
    code, _ = http("GET", "/api/v1/admin/stats/overview")
    check("không token -> 401", code == 401, f"(nhận {code})")
    code, _ = http("GET", "/api/v1/admin/stats/overview", farmer_token)
    check("token FARMER -> 403", code == 403, f"(nhận {code})")


def test_revenue_counts_only_completed(data: dict) -> None:
    print("\n[2] test_revenue_counts_only_completed")
    k = data["kpis"]
    # COMPLETED: 4 + 5 + 1 + 1 = 11 x 100.000
    check("revenue = tổng đơn COMPLETED (1.100.000)", Decimal(str(k["revenue"])) == Decimal("1100000"), str(k["revenue"]))
    check("pendingRevenue = CONFIRMED + SHIPPING (500.000)", Decimal(str(k["pendingRevenue"])) == Decimal("500000"), str(k["pendingRevenue"]))
    check("orders = 8 (kể cả CANCELLED)", k["orders"] == 8, str(k["orders"]))
    check("completedOrders = 4", k["completedOrders"] == 4, str(k["completedOrders"]))
    check("aov = 275.000", Decimal(str(k["aov"])) == Decimal("275000"), str(k["aov"]))
    check("cancelRatePct = 12.5", k["cancelRatePct"] == 12.5, str(k["cancelRatePct"]))
    funnel = {f["status"]: f["count"] for f in data["orderFunnel"]}
    check("phễu đủ 5 trạng thái đúng thứ tự",
          [f["status"] for f in data["orderFunnel"]] == ["PENDING", "CONFIRMED", "SHIPPING", "COMPLETED", "CANCELLED"])
    check("phễu: COMPLETED = 4, CANCELLED = 1", funnel.get("COMPLETED") == 4 and funnel.get("CANCELLED") == 1, str(funnel))
    check("nông dân mới = 1, hoạt động = 1", k["newFarmers"] == 1 and k["activeFarmers"] == 1,
          f'{k["newFarmers"]}/{k["activeFarmers"]}')
    check("lượt chẩn đoán = 2, cần chuyên gia 50%", k["diagnoses"] == 2 and k["expertRequiredPct"] == 50.0,
          f'{k["diagnoses"]}/{k["expertRequiredPct"]}')
    check("trung vị chuyên gia xử lý = 10 giờ", k["expertMedianHours"] == 10.0, str(k["expertMedianHours"]))


def test_daily_bucket_uses_vietnam_timezone(data: dict) -> None:
    print("\n[3] test_daily_bucket_uses_vietnam_timezone")
    days = {d["date"]: d for d in data["dailyRevenue"]}
    d02, d03, d04 = days["2001-03-02"], days["2001-03-03"], days["2001-03-04"]
    check("ngày 02/03: COD 400.000, VietQR 500.000, 6 đơn",
          Decimal(str(d02["codRevenue"])) == 400000 and Decimal(str(d02["vietqrRevenue"])) == 500000 and d02["orders"] == 6,
          str(d02))
    check("đơn 23:30 UTC ngày 03/03 KHÔNG nằm ở 03/03", d03["orders"] == 0, str(d03))
    check("ngày 04/03 (VN) có 2 đơn, COD 200.000",
          d04["orders"] == 2 and Decimal(str(d04["codRevenue"])) == 200000, str(d04))


def test_empty_days_are_zero_filled(data: dict, empty: dict) -> None:
    print("\n[4] test_empty_days_are_zero_filled")
    for label, payload in (("kỳ có dữ liệu", data), ("kỳ trống", empty)):
        dr, dd = payload["dailyRevenue"], payload["dailyDiagnoses"]
        check(f"{label}: dailyRevenue đủ 7 phần tử", len(dr) == 7, str(len(dr)))
        check(f"{label}: dailyDiagnoses đủ 7 phần tử", len(dd) == 7, str(len(dd)))
    dates = [d["date"] for d in empty["dailyRevenue"]]
    check("kỳ trống: ngày liên tục 01/06 -> 07/06", dates == [f"2001-06-0{i}" for i in range(1, 8)], str(dates))
    check("kỳ trống: mọi điểm = 0",
          all(d["orders"] == 0 and d["codRevenue"] == 0 and d["vietqrRevenue"] == 0 for d in empty["dailyRevenue"]))


def test_prev_period_zero_returns_null_pct(data: dict, empty: dict) -> None:
    print("\n[5] test_prev_period_zero_returns_null_pct")
    k = data["kpis"]
    check("kỳ trước: revenuePrev = 0, ordersPrev = 0", k["revenuePrev"] == 0 and k["ordersPrev"] == 0)
    check("kỳ trước: aovPrev = null, cancelRatePctPrev = null", k["aovPrev"] is None and k["cancelRatePctPrev"] is None,
          f'{k["aovPrev"]}/{k["cancelRatePctPrev"]}')
    check("range.prevFrom/prevTo = 2001-02-22..2001-02-28",
          data["range"]["prevFrom"] == "2001-02-22" and data["range"]["prevTo"] == "2001-02-28", str(data["range"]))
    e = empty["kpis"]
    check("kỳ trống: aov, cancelRatePct, expertRequiredPct, expertMedianHours đều null",
          e["aov"] is None and e["cancelRatePct"] is None and e["expertRequiredPct"] is None and e["expertMedianHours"] is None,
          json.dumps(e))
    check("kỳ trống: revenue = 0 thật, không bịa số", e["revenue"] == 0 and e["orders"] == 0 and e["diagnoses"] == 0)


def test_top_products_use_order_unit_price(admin_token: str, cur, conn, product_id: int) -> None:
    print("\n[6] test_top_products_use_order_unit_price")
    cur.execute('UPDATE "Products" SET "Price" = 999999 WHERE "Id" = %s', (product_id,))
    conn.commit()
    code, data, _ = overview(admin_token, f"from={WINDOW_FROM}&to={WINDOW_TO}")
    check("200 OK", code == 200, str(code))
    if code != 200:
        return
    top = next((p for p in data["topProducts"] if p["productId"] == product_id), None)
    check("sản phẩm thử có trong topProducts", top is not None)
    if top:
        check("quantity = 11 (chỉ đơn COMPLETED)", top["quantity"] == 11, str(top["quantity"]))
        check("revenue = 1.100.000 theo UnitPrice cũ (không theo Price mới 999.999)",
              Decimal(str(top["revenue"])) == Decimal("1100000"), str(top["revenue"]))
        check("tồn 5 < ngưỡng -> lowStock = true", top["lowStock"] is True and top["stockQuantity"] == 5, str(top))
    check("inventory.lowStockThreshold có trong response", isinstance(data["inventory"]["lowStockThreshold"], int))


def test_response_has_no_pii(raw: str) -> None:
    print("\n[7] test_response_has_no_pii")
    for label, value in (("email", FARMER_EMAIL), ("tên khách", FARMER_NAME), ("SĐT khách", FARMER_PHONE),
                         ("địa chỉ giao", SHIP_ADDRESS), ("SĐT nhận", SHIP_PHONE), ("người nhận", RECEIVER)):
        check(f"không chứa {label}", value not in raw)
    check("không có khóa email/phone/address", not any(x in raw.lower() for x in ('"email"', '"phone', 'address"', 'customer')))


def test_range_validation(admin_token: str) -> None:
    print("\n[8] test_range_validation")
    cases = [
        ("from > to", "from=2001-03-07&to=2001-03-01", 400),
        ("367 ngày", "from=2001-01-01&to=2002-01-02", 400),
        ("366 ngày (biên trên)", "from=2001-01-01&to=2002-01-01", 200),
        ("sai định dạng ngày", "from=01-03-2001&to=2001-03-07", 400),
        ("thiếu to", "from=2001-03-01", 400),
        ("range lạ", "range=abc", 400),
        ("range=400d", "range=400d", 400),
        ("range=90d", "range=90d", 200),
    ]
    for label, q, expected in cases:
        code, body, raw = overview(admin_token, q)
        ok = code == expected
        if expected == 400 and ok:
            try:
                ok = bool(json.loads(raw).get("detail"))
            except Exception:
                ok = False
        check(f"{label} -> {expected}", ok, f"(nhận {code}: {raw[:120]})")


def admin_orders(token: str, query: str):
    code, raw = http("GET", f"/api/v1/orders/admin?{query}", token)
    body = json.loads(raw) if raw and code == 200 else raw
    if code == 200:  # chỉ giữ đơn của lần chạy này (cửa sổ 2001 không có dữ liệu thật)
        body = [o for o in body if (o.get("notes") or "").endswith(RUN)]
    return code, body, raw


def test_admin_orders_period_filter(admin_token: str, data: dict) -> None:
    print("\n[9] test_admin_orders_period_filter")
    # 04/03 giờ VN gồm đơn 23:30 UTC 03/03 (06:30 VN 04/03) và 16:30 UTC 04/03 (23:30 VN 04/03)
    code, body, raw = admin_orders(admin_token, "from=2001-03-04&to=2001-03-04")
    check("from=to=2001-03-04 -> 2 đơn (biên theo giờ VN)", code == 200 and len(body) == 2, f"({code}: {str(body)[:160]})")
    code, body, _ = admin_orders(admin_token, "from=2001-03-03&to=2001-03-03")
    check("2001-03-03 giờ VN -> 0 đơn (đơn 23:30 UTC đã sang 04/03)", code == 200 and len(body) == 0, str(body)[:160])
    code, body, _ = admin_orders(admin_token, f"from={WINDOW_FROM}&to={WINDOW_TO}")
    check("cả kỳ 7 ngày -> 8 đơn", code == 200 and len(body) == 8, str(len(body)) if code == 200 else str(code))
    # Số đơn theo từng trạng thái khớp phễu của overview cùng kỳ
    funnel = {f["status"]: f["count"] for f in data["orderFunnel"]}
    for st in ("PENDING", "COMPLETED", "CANCELLED"):
        code, body, _ = admin_orders(admin_token, f"status={st}&from={WINDOW_FROM}&to={WINDOW_TO}")
        check(f"status={st} + kỳ khớp phễu ({funnel.get(st)})", code == 200 and len(body) == funnel.get(st),
              str(len(body)) if code == 200 else str(code))
    for label, q in (("from > to", "from=2001-03-07&to=2001-03-01"), ("thiếu to", "from=2001-03-01"),
                     ("sai định dạng", "from=2001/03/01&to=2001-03-07")):
        code, _, raw = admin_orders(admin_token, q)
        ok = code == 400
        try:
            ok = ok and bool(json.loads(raw).get("detail"))
        except Exception:
            ok = False
        check(f"{label} -> 400 có detail", ok, f"(nhận {code}: {raw[:120]})")


def main() -> int:
    print("=" * 72)
    print(f"  TASK-42 E2E: /api/v1/admin/stats/overview  ->  {CORE_API_URL}")
    print("=" * 72)
    if not ADMIN_PASSWORD:
        print("Thiếu ADMIN_PASSWORD.")
        return 2

    code, raw = http("POST", "/api/v1/auth/login", body={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
    if code != 200:
        print(f"Đăng nhập admin thất bại ({code}): {raw[:200]}")
        return 2
    admin_token = json.loads(raw)["token"]

    conn = psycopg2.connect(TEST_DB_DSN)
    cur = conn.cursor()
    cleanup(cur)  # dọn dư của lần chạy hỏng trước (trước khi đăng ký, để không xóa nhầm tài khoản vừa tạo)
    conn.commit()
    farmer_reg_email = f"{MARK}-reg-{RUN}@test.local"
    code, raw = http("POST", "/api/v1/auth/register", body={
        "email": farmer_reg_email, "password": f"T42-{RUN}-pass", "full_name": "Nông dân thử T42"})
    if code not in (200, 201):
        print(f"Đăng ký nông dân thử thất bại ({code}): {raw[:200]}")
        conn.close()
        return 2
    farmer_token = json.loads(raw)["token"]

    try:
        ids = seed(cur)
        conn.commit()

        code, data, raw = overview(admin_token, f"from={WINDOW_FROM}&to={WINDOW_TO}")
        if code != 200:
            print(f"Gọi overview thất bại ({code}): {raw[:300]}")
            return 1
        _, empty, _ = overview(admin_token, f"from={EMPTY_FROM}&to={EMPTY_TO}")

        test_overview_requires_admin(farmer_token)
        test_revenue_counts_only_completed(data)
        test_daily_bucket_uses_vietnam_timezone(data)
        test_empty_days_are_zero_filled(data, empty)
        test_prev_period_zero_returns_null_pct(data, empty)
        test_top_products_use_order_unit_price(admin_token, cur, conn, ids["product_id"])
        test_response_has_no_pii(raw)
        test_range_validation(admin_token)
        test_admin_orders_period_filter(admin_token, data)
    finally:
        conn.rollback()
        cleanup(cur)
        conn.commit()
        conn.close()
        print("\n[*] Đã xóa dữ liệu thử (t42-test).")

    print("\n" + "=" * 72)
    print(f"  KẾT QUẢ: {passed} đạt, {failed} lỗi")
    print("=" * 72)
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
