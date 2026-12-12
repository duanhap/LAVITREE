#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Kiểm thử E2E TASK-44: log suy luận nhận diện ảnh (VisionInferenceLogs), kết luận chuyên gia,
GET /api/v1/admin/stats/vision và /vision/alerts.

Cách chạy (Core local + Postgres local + mock ai-service, KHÔNG BAO GIỜ trỏ tới Supabase):
    # ai-service giả lập có kịch bản theo tên file (uncertain / hand / bad422 / err500)
    PORT=18091 python ../ai-service/mock_ai_server.py
    # Core: SUPABASE_CONNECTION_STRING trỏ Postgres local, AI_SERVICE_URL=http://127.0.0.1:18091
    CORE_API_URL=http://127.0.0.1:15091 ADMIN_PASSWORD=<mật khẩu admin local> \
    TEST_DB_DSN="host=127.0.0.1 port=55434 dbname=lavitree_t44 user=postgres password=<mật khẩu>" \
    python test_task44_vision_stats.py

LƯU Ý: các số thống kê là phân vị trong cửa sổ "bây giờ", nên test XÓA SẠCH bảng VisionInferenceLogs
của DB local trước mỗi nhóm kiểm tra (chỉ cho phép khi DSN là 127.0.0.1/localhost và không chứa "supabase").
Hồ sơ chẩn đoán thử có ghi chú [t44-test] và tài khoản t44-test-*@test.local, được xóa ở cuối.
Core PHẢI trỏ MINIO_ENDPOINT vào một cổng ĐÓNG (ví dụ 127.0.0.1:19099): ca nông dân đăng nhập kiểm outcome STORAGE_ERROR.
Ca MinIO chạy bình thường nằm ở test_task50_minio_storage.py up.
"""
import io
import json
import os
import random
import sys
import uuid
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_db_guard import guard_live_db  # noqa: E402

CORE_API_URL = os.environ.get("CORE_API_URL", "http://127.0.0.1:15091").rstrip("/")
guard_live_db(os.path.basename(__file__), CORE_API_URL)

ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "admin@lavitree.vn")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")
TEST_DB_DSN = os.environ.get("TEST_DB_DSN", "")

try:
    import psycopg2  # noqa: E402
except ImportError:
    print("Cần psycopg2 (pip install psycopg2-binary).")
    sys.exit(2)
try:
    from PIL import Image  # noqa: E402
except ImportError:
    print("Cần Pillow để sinh ảnh thử.")
    sys.exit(2)


def _guard_dsn(dsn: str) -> None:
    if not dsn:
        print("Thiếu TEST_DB_DSN (chuỗi kết nối Postgres local).")
        sys.exit(2)
    if "supabase" in dsn.lower():
        print("[AN TOÀN CSDL] TEST_DB_DSN chứa 'supabase'. Từ chối chạy.")
        sys.exit(2)
    host = (psycopg2.extensions.parse_dsn(dsn).get("host") or "").lower()
    if host not in ("127.0.0.1", "localhost", "::1"):
        print(f"[AN TOÀN CSDL] TEST_DB_DSN trỏ tới '{host}', không phải máy local. Từ chối chạy.")
        sys.exit(2)


_guard_dsn(TEST_DB_DSN)

MARK = "t44-test"
RUN = uuid.uuid4().hex[:8]
passed = 0
failed = 0
UTC = timezone.utc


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
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, r.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8")


def make_jpeg(size_px: int = 64) -> bytes:
    """Ảnh JPEG nhiễu ngẫu nhiên: kích thước byte gần như duy nhất, dùng để tìm đúng dòng log."""
    img = Image.effect_noise((size_px, size_px), random.randint(10, 90)).convert("RGB")
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=random.randint(60, 95))
    return buf.getvalue()


def diagnose(filename: str, content: bytes, token: str | None = None, content_type: str = "image/jpeg"):
    boundary = "----t44" + uuid.uuid4().hex
    body = (
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{filename}\"\r\n"
        f"Content-Type: {content_type}\r\n\r\n"
    ).encode() + content + f"\r\n--{boundary}--\r\n".encode()
    headers = {"Content-Type": f"multipart/form-data; boundary={boundary}"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(f"{CORE_API_URL}/api/v1/diagnose", data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, r.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8")


def vision(token: str, query: str = ""):
    code, raw = http("GET", f"/api/v1/admin/stats/vision{query}", token)
    return code, (json.loads(raw) if code == 200 else raw), raw


def alerts(token: str):
    code, raw = http("GET", "/api/v1/admin/stats/vision/alerts", token)
    return code, (json.loads(raw) if code == 200 else raw)


LOG_COLS = ('"Id","CreatedAt","UserId","Outcome","Top1ClassCode","Confidence","EnergyScore","VegetationRatio",'
            '"ConfusionGroup","ModelVersion","InferenceMs","TotalMs","ImageBytes","DiagnosisRecordId","ErrorCode"')


def logs_for_bytes(cur, nbytes: int):
    cur.execute(f'SELECT {LOG_COLS} FROM "VisionInferenceLogs" WHERE "ImageBytes" = %s', (nbytes,))
    return cur.fetchall()


def truncate_logs(cur, conn) -> None:
    cur.execute('DELETE FROM "VisionInferenceLogs"')
    conn.commit()


def insert_log(cur, created: datetime, outcome: str, total_ms: int = 500, conf: float | None = 0.9,
               cls: str | None = "Tomato___Late_blight", inf_ms: int | None = 100, user_id=None,
               veg: float | None = 0.5, version: str = "t44-test") -> None:
    if outcome in ("OOD",):
        conf, cls = None, None
    if outcome in ("INVALID_IMAGE", "AI_UNAVAILABLE"):
        conf, cls, inf_ms, veg = None, None, None, None
    cur.execute(
        'INSERT INTO "VisionInferenceLogs" ("Id","CreatedAt","UserId","Outcome","Top1ClassCode","Confidence",'
        '"EnergyScore","VegetationRatio","ModelVersion","InferenceMs","TotalMs","ImageBytes","ErrorCode") '
        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
        (str(uuid.uuid4()), created, user_id, outcome, cls, conf, -0.5 if conf is not None else None, veg,
         version, inf_ms, total_ms, 1000, MARK),
    )


# ------------------------------------------------------------------ test ghi log
def test_log_written_for_every_outcome(cur, farmer_token: str) -> None:
    print("\n[1] test_log_written_for_every_outcome")
    cases = [
        ("CONFIDENT", "leaf.jpg", None, 200),
        ("UNCERTAIN", "uncertain_leaf.jpg", None, 200),
        ("OOD", "hand.jpg", None, 200),
        ("INVALID_IMAGE", "bad422_leaf.jpg", None, 422),
        ("AI_UNAVAILABLE", "err500_leaf.jpg", None, 502),
        ("STORAGE_ERROR", "leaf.jpg", farmer_token, 503),  # nông dân đăng nhập, MinIO chết (TASK-50)
    ]
    for expected, fname, token, want_code in cases:
        img = make_jpeg(random.randint(40, 120))
        code, raw = diagnose(fname, img, token)
        rows = logs_for_bytes(cur, len(img))
        check(f"{expected}: HTTP {want_code}, đúng 1 dòng log", code == want_code and len(rows) == 1,
              f"(code={code}, rows={len(rows)}, body={raw[:120]})")
        if rows:
            outcome = rows[0][3]
            check(f"{expected}: Outcome = {outcome}", outcome == expected,
                  "(Core đang nối được MinIO? Test này cần MINIO_ENDPOINT trỏ cổng đóng)" if token else "")
            if outcome in ("CONFIDENT", "UNCERTAIN", "OOD"):
                check(f"{expected}: có ModelVersion/EnergyScore/VegetationRatio/InferenceMs",
                      rows[0][9] is not None and rows[0][6] is not None and rows[0][7] is not None and rows[0][10] is not None,
                      str(rows[0]))
            if outcome == "AI_UNAVAILABLE":
                check("AI_UNAVAILABLE: ErrorCode AI_HTTP_500", rows[0][14] == "AI_HTTP_500", str(rows[0][14]))
            if outcome == "STORAGE_ERROR":
                check("STORAGE_ERROR: ErrorCode MINIO_UPLOAD_FAILED, không có DiagnosisRecordId",
                      rows[0][14] == "MINIO_UPLOAD_FAILED" and rows[0][13] is None, str(rows[0]))
            if token:
                check(f"{expected}: UserId được ghi cho nông dân đăng nhập", rows[0][2] is not None)
            check(f"{expected}: TotalMs >= 0", rows[0][11] is not None and rows[0][11] >= 0)

    # Định dạng không hỗ trợ (Core tự chặn, không tới ai-service)
    img = make_jpeg(50)
    code, _ = diagnose("leaf.txt", img, None, "text/plain")
    rows = logs_for_bytes(cur, len(img))
    check("File .txt: 400 và 1 dòng INVALID_IMAGE/UNSUPPORTED_FILE",
          code == 400 and len(rows) == 1 and rows[0][3] == "INVALID_IMAGE" and rows[0][14] == "UNSUPPORTED_FILE",
          f"(code={code}, rows={rows})")


def test_guest_request_logged_without_user(cur) -> None:
    print("\n[2] test_guest_request_logged_without_user")
    img = make_jpeg(77)
    code, _ = diagnose("leaf.jpg", img)
    rows = logs_for_bytes(cur, len(img))
    check("khách: 200 và 1 dòng log", code == 200 and len(rows) == 1, f"(code={code}, rows={len(rows)})")
    check("khách: UserId = NULL", rows and rows[0][2] is None)
    check("khách: không có DiagnosisRecordId (khách không lưu hồ sơ)", rows and rows[0][13] is None)


def test_log_failure_does_not_break_diagnose(cur, conn) -> None:
    print("\n[3] test_log_failure_does_not_break_diagnose")
    cur.execute('ALTER TABLE "VisionInferenceLogs" RENAME TO "VisionInferenceLogs_t44_off"')
    conn.commit()
    try:
        img = make_jpeg(66)
        code, raw = diagnose("leaf.jpg", img)
        check("bảng log mất (ghi log lỗi) -> chẩn đoán vẫn 200", code == 200, f"(code={code}, body={raw[:150]})")
        check("phản hồi vẫn có kết quả bệnh", code == 200 and json.loads(raw).get("result") is not None)
    finally:
        cur.execute('ALTER TABLE "VisionInferenceLogs_t44_off" RENAME TO "VisionInferenceLogs"')
        conn.commit()
    img = make_jpeg(67)
    diagnose("leaf.jpg", img)
    check("đổi tên lại bảng -> log ghi tiếp bình thường", len(logs_for_bytes(cur, len(img))) == 1)


def test_no_image_content_in_log(cur) -> None:
    print("\n[4] test_no_image_content_in_log")
    cur.execute(
        "SELECT column_name, data_type, character_maximum_length FROM information_schema.columns "
        "WHERE table_name = 'VisionInferenceLogs' ORDER BY ordinal_position")
    cols = cur.fetchall()
    names = {c[0] for c in cols}
    expected = {"Id", "CreatedAt", "UserId", "Outcome", "Top1ClassCode", "Confidence", "EnergyScore",
                "VegetationRatio", "ConfusionGroup", "ModelVersion", "InferenceMs", "TotalMs", "ImageBytes",
                "DiagnosisRecordId", "ErrorCode"}
    check("đúng 15 cột theo phiếu, không có cột ảnh/IP/SĐT", names == expected, str(sorted(names ^ expected)))
    check("không có cột text dài (mọi cột chữ ≤ 100 ký tự)",
          all(c[2] is None or c[2] <= 100 for c in cols if c[1].startswith("character")))
    cur.execute('SELECT * FROM "VisionInferenceLogs"')
    blob = json.dumps([[str(v) for v in r] for r in cur.fetchall()], ensure_ascii=False).lower()
    check("không dòng nào chứa base64 / data: / URL ảnh",
          "base64" not in blob and "data:image" not in blob and "http://" not in blob and "https://" not in blob and "/9j/" not in blob)


# ------------------------------------------------------------------ kết luận chuyên gia
def _seed_records(cur, conn, farmer_id: str, n: int, reviewed_at: datetime | None):
    cur.execute('SELECT "Id","ClassCode" FROM "Diseases" WHERE NOT "IsDeleted" ORDER BY "Id" LIMIT 4')
    diseases = cur.fetchall()
    ids = []
    for i in range(n):
        rid = str(uuid.uuid4())
        cur.execute(
            'INSERT INTO "DiagnosisRecords" ("Id","UserId","DiseaseId","OriginalImageUrl","Confidence","IsUncertain",'
            '"Notes","RecoveryStatus","RequiresExpert","ExpertReviewedAt","CreatedAt","IsDeleted") '
            "VALUES (%s,%s,%s,'',0.8,false,%s,'Đang theo dõi',true,%s,%s,false)",
            (rid, farmer_id, diseases[0][0], f"[{MARK}] ca {i}", reviewed_at, datetime.now(UTC) - timedelta(days=1)))
        ids.append(rid)
    conn.commit()
    return ids, diseases


def test_expert_verdict_validation(cur, conn, admin_token: str, farmer_id: str) -> None:
    print("\n[5] test_expert_verdict_validation")
    (rid,), diseases = _seed_records(cur, conn, farmer_id, 1, None)
    path = f"/api/v1/diagnose/{rid}/expert-review"
    code, raw = http("PATCH", path, admin_token, {"expert_notes": "ghi chú", "expert_verdict": "INCORRECT"})
    check("INCORRECT thiếu bệnh đúng -> 400 tiếng Việt", code == 400 and "bệnh đúng" in raw, f"({code} {raw[:120]})")
    code, raw = http("PATCH", path, admin_token, {"expert_notes": "x", "expert_verdict": "INCORRECT", "expert_disease_id": 987654})
    check("INCORRECT với mã bệnh không tồn tại -> 400", code == 400 and "không tồn tại" in raw, f"({code})")
    code, raw = http("PATCH", path, admin_token, {"expert_notes": "x", "expert_verdict": "MAYBE"})
    check("verdict lạ -> 400", code == 400, f"({code})")
    code, raw = http("PATCH", path, admin_token, {"expert_notes": "x", "expert_verdict": "INCORRECT", "expert_disease_id": diseases[0][0]})
    check("INCORRECT nhưng bệnh đúng trùng bệnh model đoán -> 400", code == 400, f"({code})")
    code, raw = http("PATCH", path, admin_token, {"expert_notes": "Client cũ chỉ gửi ghi chú"})
    check("client cũ chỉ gửi expert_notes -> 200", code == 200, f"({code} {raw[:120]})")
    cur.execute('SELECT "ExpertVerdict","ExpertDiseaseId","ExpertNotes" FROM "DiagnosisRecords" WHERE "Id"=%s', (rid,))
    row = cur.fetchone()
    check("client cũ: verdict vẫn NULL, ghi chú được lưu", row[0] is None and row[2] == "Client cũ chỉ gửi ghi chú", str(row))
    code, raw = http("PATCH", path, admin_token, {"expert_notes": "Thực ra là bệnh khác", "expert_verdict": "incorrect",
                                                  "expert_disease_id": diseases[1][0]})
    check("INCORRECT + bệnh đúng hợp lệ -> 200", code == 200 and json.loads(raw).get("expert_verdict") == "INCORRECT", f"({code})")
    code, raw = http("PATCH", path, admin_token, {"expert_notes": "Model đúng"})
    cur.execute('SELECT "ExpertVerdict","ExpertDiseaseId" FROM "DiagnosisRecords" WHERE "Id"=%s', (rid,))
    row = cur.fetchone()
    check("PATCH sau không gửi verdict -> giữ kết luận cũ", code == 200 and row == ("INCORRECT", diseases[1][0]), str(row))
    code, raw = http("GET", f"/api/v1/diagnose/escalations?predicted_class={diseases[0][1]}&expert_disease_id={diseases[1][0]}", admin_token)
    items = json.loads(raw) if code == 200 else []
    check("escalations lọc theo cặp nhầm lẫn trả đúng ca", code == 200 and any(i.get("id") == rid for i in items)
          and all(i.get("expertDiseaseId") == diseases[1][0] for i in items), f"({code} {raw[:150]})")


# ------------------------------------------------------------------ thống kê
def test_vision_stats_percentiles_and_rates(cur, conn, admin_token: str) -> None:
    print("\n[6] test_vision_stats_percentiles_and_rates")
    truncate_logs(cur, conn)
    now = datetime.now(UTC)
    outcomes = (["CONFIDENT"] * 10 + ["UNCERTAIN"] * 4 + ["OOD"] * 3 + ["INVALID_IMAGE", "AI_UNAVAILABLE", "STORAGE_ERROR"])
    confs = {"CONFIDENT": [0.95] * 8 + [0.75, 1.0], "UNCERTAIN": [0.55] * 4}
    ci = {"CONFIDENT": 0, "UNCERTAIN": 0}
    for i, oc in enumerate(outcomes):
        conf = None
        if oc in confs:
            conf = confs[oc][ci[oc]]
            ci[oc] += 1
        insert_log(cur, now - timedelta(minutes=50 - i), oc, total_ms=(i + 1) * 100, conf=conf,
                   veg=0.01 if i < 2 else 0.5, user_id=None if i % 2 == 0 else None)
    conn.commit()
    code, d, raw = vision(admin_token, "?hours=1")
    check("200", code == 200, f"({code} {raw[:200]})")
    if code != 200:
        return
    k = d["kpis"]
    check("requests = 20", k["requests"] == 20, str(k["requests"]))
    check("ood_rate_pct = 15", k["ood_rate_pct"] == 15.0, str(k["ood_rate_pct"]))
    check("uncertain_rate_pct = 20", k["uncertain_rate_pct"] == 20.0)
    check("error_rate_pct = 10 (AI_UNAVAILABLE + STORAGE_ERROR)", k["error_rate_pct"] == 10.0, str(k["error_rate_pct"]))
    check("invalid_image_rate_pct = 5 (không tính vào lỗi)", k["invalid_image_rate_pct"] == 5.0)
    # TotalMs 100..2000: percentile_cont 0.95 = 1900 + 0.05*100 = 1905; p50 = 1050; p99 = 1981
    check("total_p95_ms = 1905", k["total_p95_ms"] == 1905.0, str(k["total_p95_ms"]))
    check("total_p50_ms = 1050", k["total_p50_ms"] == 1050.0, str(k["total_p50_ms"]))
    check("total_p99_ms = 1981", k["total_p99_ms"] == 1981.0, str(k["total_p99_ms"]))
    check("inference_p50_ms = 100", k["inference_p50_ms"] == 100.0)
    # low vegetation: 2 dòng veg 0.01 trên số dòng có veg (OOD + CONFIDENT/UNCERTAIN + STORAGE = 18)
    check("low_vegetation_rate_pct = 2/18", k["low_vegetation_rate_pct"] == round(2 / 18 * 100, 2), str(k["low_vegetation_rate_pct"]))
    check("guest_share_pct = 100", k["guest_share_pct"] == 100.0)
    # median confidence của 14 giá trị: 0.55x4, 0.75, 0.95x8, 1.0 -> giữa (0.95, 0.95)
    check("median_confidence = 0.95", abs(k["median_confidence"] - 0.95) < 1e-4, str(k["median_confidence"]))
    check("model_versions có t44-test", any(v["model_version"] == "t44-test" for v in k["model_versions"]))
    h = {(b["from"], b["to"]): b["count"] for b in d["confidence_histogram"]}
    check("histogram có 10 ngăn", len(d["confidence_histogram"]) == 10)
    check("histogram 0,9–1,0 = 9 (gồm confidence = 1,0)", h[(0.9, 1.0)] == 9, str(h))
    check("histogram 0,7–0,8 = 1; 0,5–0,6 = 4; không tính OOD", h[(0.7, 0.8)] == 1 and h[(0.5, 0.6)] == 4
          and sum(h.values()) == 14, str(h))
    check("slo_latency_ms mặc định 5000", d["slo_latency_ms"] == 5000)


def test_vision_stats_timezone_and_zero_fill(cur, conn, admin_token: str) -> None:
    print("\n[7] test_vision_stats_timezone_and_zero_fill")
    truncate_logs(cur, conn)
    now = datetime.now(UTC)
    # 17:30 UTC của 3 ngày trước = 00:30 giờ VN ngày hôm sau
    day = (now - timedelta(days=3)).replace(hour=17, minute=30, second=0, microsecond=0)
    insert_log(cur, day, "CONFIDENT")
    conn.commit()
    code, d, raw = vision(admin_token, "?hours=120&bucket=1d")
    check("200", code == 200, raw[:200])
    if code != 200:
        return
    series = d["timeseries"]
    check("bucket 1d: 5 điểm", len(series) == 5, str(len(series)))
    check("mọi bucket_start là 00:00 +07:00", all(p["bucket_start"].endswith("T00:00:00+07:00") for p in series),
          series[0]["bucket_start"])
    vn_day = (day + timedelta(hours=7)).strftime("%Y-%m-%d")
    hit = [p for p in series if p["requests"] > 0]
    check("dòng 17:30 UTC rơi vào ngày VN hôm sau", len(hit) == 1 and hit[0]["bucket_start"].startswith(vn_day),
          str([(p['bucket_start'], p['requests']) for p in series]))
    check("bucket trống vẫn có điểm, requests 0, phân vị null",
          sum(1 for p in series if p["requests"] == 0 and p["total_p95_ms"] is None) == 4)
    code, d, _ = vision(admin_token, "?hours=24")
    check("hours=24 auto -> 1h, 24 điểm", code == 200 and d["bucket"] == "1h" and len(d["timeseries"]) == 24)
    code, d, _ = vision(admin_token, "?hours=3")
    check("hours=3 auto -> 5m", code == 200 and d["bucket"] == "5m")
    code, _, _ = vision(admin_token, "?hours=5000")
    check("hours quá 90 ngày -> 400", code == 400)
    code, _, _ = vision(admin_token, "?hours=720&bucket=5m")
    check("quá 400 điểm -> 400", code == 400)


def test_expert_accuracy_and_confusions(cur, conn, admin_token: str, farmer_id: str) -> None:
    print("\n[8] test_low_sample_flag + test_expert_accuracy_and_confusions")
    cur.execute('UPDATE "DiagnosisRecords" SET "ExpertVerdict" = NULL, "ExpertDiseaseId" = NULL')
    conn.commit()
    reviewed = datetime.now(UTC) - timedelta(minutes=30)
    ids, diseases = _seed_records(cur, conn, farmer_id, 12, reviewed)
    a, b, c = diseases[0][0], diseases[1][0], diseases[2][0]
    # 5 ca đầu: 4 đúng, 1 sai -> mẫu ít
    for rid in ids[:4]:
        cur.execute('UPDATE "DiagnosisRecords" SET "ExpertVerdict"=\'CORRECT\' WHERE "Id"=%s', (rid,))
    cur.execute('UPDATE "DiagnosisRecords" SET "ExpertVerdict"=\'INCORRECT\', "ExpertDiseaseId"=%s WHERE "Id"=%s', (b, ids[4]))
    conn.commit()
    code, d, _ = vision(admin_token, "?hours=2")
    ea = d["expert_accuracy"] if code == 200 else {}
    check("test_low_sample_flag: 5 ca -> low_sample = true", ea.get("reviewed") == 5 and ea.get("low_sample") is True, str(ea)[:200])
    check("5 ca: accuracy = 80%", ea.get("accuracy_pct") == 80.0)
    # thêm: 4 đúng, 2 sai (1 A->B, 1 A->C), 1 chưa kết luận -> 12 ca
    for rid in ids[5:9]:
        cur.execute('UPDATE "DiagnosisRecords" SET "ExpertVerdict"=\'CORRECT\' WHERE "Id"=%s', (rid,))
    cur.execute('UPDATE "DiagnosisRecords" SET "ExpertVerdict"=\'INCORRECT\', "ExpertDiseaseId"=%s WHERE "Id"=%s', (b, ids[9]))
    cur.execute('UPDATE "DiagnosisRecords" SET "ExpertVerdict"=\'INCORRECT\', "ExpertDiseaseId"=%s WHERE "Id"=%s', (c, ids[10]))
    cur.execute('UPDATE "DiagnosisRecords" SET "ExpertVerdict"=\'INCONCLUSIVE\' WHERE "Id"=%s', (ids[11],))
    conn.commit()
    code, d, _ = vision(admin_token, "?hours=2")
    ea = d["expert_accuracy"]
    check("reviewed 12, correct 8, incorrect 3, inconclusive 1",
          (ea["reviewed"], ea["correct"], ea["incorrect"], ea["inconclusive"]) == (12, 8, 3, 1), str(ea)[:200])
    check("accuracy = 8/11 = 72,73% (không tính chưa kết luận)", ea["accuracy_pct"] == 72.73, str(ea["accuracy_pct"]))
    check("low_sample = false khi ≥ 10 ca", ea["low_sample"] is False)
    conf = ea["confusions"]
    check("cặp nhầm lẫn top 1: A -> B, 2 lần", conf and conf[0]["expert_disease_id"] == b and conf[0]["count"] == 2, str(conf))
    check("có cặp A -> C 1 lần", any(x["expert_disease_id"] == c and x["count"] == 1 for x in conf))
    pc = ea["per_class"]
    check("per_class: lớp A 12 ca, 72,73% đúng", pc and pc[0]["cases"] == 12 and pc[0]["accuracy_pct"] == 72.73, str(pc)[:200])
    code, d, _ = vision(admin_token, "?hours=2")
    check("hours=2 vẫn tính 30 ngày (window_hours = 720)", d["expert_accuracy"]["reviewed"] == 12
          and d["expert_accuracy"]["window_hours"] == 720)
    _ = a


def test_kpi_and_charts_use_same_source(cur, conn, admin_token: str) -> None:
    """Thẻ KPI và tổng của biểu đồ phải ra cùng một số trên cùng dữ liệu (review TASK-44)."""
    print("\n[6b] test_kpi_and_charts_use_same_source")
    truncate_logs(cur, conn)
    now = datetime.now(UTC) - timedelta(minutes=5)
    confident = [0.70, 0.7001, 0.85, 0.91, 0.95, 0.99]       # 0,70 đúng biên: float4 -> 0,6999999 khi đổi float8
    uncertain = [0.6999, 0.69, 0.55, 0.30]
    for c in confident:
        insert_log(cur, now, "CONFIDENT", conf=c)
    for c in uncertain:
        insert_log(cur, now, "UNCERTAIN", conf=c, cls="Tomato___Early_blight")
    # Các lượt có Confidence nhưng KHÔNG phải kết quả nhận diện: không được vào histogram / trung vị / phân bố lớp
    insert_log(cur, now, "STORAGE_ERROR", conf=0.45)
    insert_log(cur, now, "INTERNAL_ERROR", conf=0.97)
    for _ in range(3):
        insert_log(cur, now, "OOD")
    cur.execute('UPDATE "VisionInferenceLogs" SET "Confidence" = 0.5, "Top1ClassCode" = %s WHERE "Outcome" = %s',
                ("Corn_(maize)___healthy", "OOD"))
    insert_log(cur, now, "INVALID_IMAGE")
    insert_log(cur, now, "AI_UNAVAILABLE")
    conn.commit()
    code, d, _ = vision(admin_token, "?hours=1")
    if code != 200:
        check("GET vision 200", False, str(code))
        return
    k, hist = d["kpis"], d["confidence_histogram"]
    recognized = k["outcomes"]["confident"] + k["outcomes"]["uncertain"]
    total_hist = sum(b["count"] for b in hist)
    below = sum(b["count"] for b in hist if b["to"] <= d["uncertainty_threshold"] + 1e-9)
    check("kpis.recognized = confident + uncertain = 10", k["recognized"] == recognized == 10, str(k["recognized"]))
    check("tổng histogram = kpis.recognized (không tính OOD/lỗi dù có Confidence)", total_hist == k["recognized"], f"{total_hist}")
    check("phần histogram dưới ngưỡng = số thẻ 'Chưa chắc chắn' (4, kể cả 0,70 ở biên)",
          below == k["outcomes"]["uncertain"] == 4, f"below={below} hist={[b['count'] for b in hist]}")
    check("uncertain_of_recognized_pct = phần dưới ngưỡng / tổng histogram = 40%",
          k["uncertain_of_recognized_pct"] == round(below * 100 / total_hist, 2) == 40.0, str(k["uncertain_of_recognized_pct"]))
    check("uncertain_rate_pct vẫn tính trên mọi lượt (4/17)", k["uncertain_rate_pct"] == round(400 / 17, 2), str(k["uncertain_rate_pct"]))
    check("class_distribution.total = kpis.recognized", d["class_distribution"]["total"] == k["recognized"],
          str(d["class_distribution"]["total"]))
    vals = sorted(confident + uncertain)
    med = (vals[4] + vals[5]) / 2
    check("median_confidence chỉ trên 10 lượt nhận diện được", abs((k["median_confidence"] or 0) - med) < 1e-3,
          f"{k['median_confidence']} vs {med}")
    pts = [p for p in d["timeseries"] if p["requests"] > 0]
    check("trung vị theo bucket cũng chỉ tính lượt nhận diện được",
          len(pts) == 1 and abs((pts[0]["median_confidence"] or 0) - med) < 1e-3, str(pts[:1])[:200])


def test_expert_accuracy_window_shared(cur, conn, admin_token: str, farmer_id: str) -> None:
    """Độ chính xác luôn tính tối thiểu 30 ngày: thẻ KPI, biểu đồ theo lớp, bảng nhầm lẫn ra cùng một số ở mọi kỳ."""
    print("\n[8b] test_expert_accuracy_window_shared")
    ten_days, forty_days = datetime.now(UTC) - timedelta(days=10), datetime.now(UTC) - timedelta(days=40)
    ids10, _ = _seed_records(cur, conn, farmer_id, 2, ten_days)
    ids40, _ = _seed_records(cur, conn, farmer_id, 3, forty_days)
    for rid in ids10 + ids40:
        cur.execute('UPDATE "DiagnosisRecords" SET "ExpertVerdict"=\'CORRECT\' WHERE "Id"=%s', (rid,))
    conn.commit()
    res = {}
    for h in (1, 24, 168, 720, 2160):
        code, d, _ = vision(admin_token, f"?hours={h}")
        res[h] = d["expert_accuracy"] if code == 200 else {}
    check("window_hours = max(hours, 720)", [res[h].get("window_hours") for h in res] == [720, 720, 720, 720, 2160],
          str([res[h].get("window_hours") for h in res]))
    same = {k: v for k, v in res[1].items()}
    check("hours=1/24/168/720 trả cùng một expert_accuracy", all(res[h] == same for h in (24, 168, 720)))
    check("ca duyệt 10 ngày trước được tính ở kỳ 24 giờ (14 = 12 + 2)", res[24].get("reviewed") == 14, str(res[24].get("reviewed")))
    check("ca duyệt 40 ngày trước chỉ tính ở kỳ 90 ngày", res[2160].get("reviewed") == 17, str(res[2160].get("reviewed")))
    for h in (24, 2160):
        ea = res[h]
        pc = ea.get("per_class", [])
        check(f"hours={h}: thẻ KPI = tổng biểu đồ theo lớp (ca, đúng, sai, chưa kết luận)",
              (ea["reviewed"], ea["correct"], ea["incorrect"], ea["inconclusive"])
              == (sum(c["cases"] for c in pc), sum(c["correct"] for c in pc), sum(c["incorrect"] for c in pc),
                  sum(c["inconclusive"] for c in pc)), str(ea)[:200])
        check(f"hours={h}: tổng bảng nhầm lẫn = số ca sai", sum(x["count"] for x in ea["confusions"]) == ea["incorrect"])
    code, al = alerts(admin_token)
    acc_alert = [a for a in (al or {}).get("alerts", []) if a["name"] == "VisionExpertAccuracyLow"] if code == 200 else []
    check("cảnh báo độ chính xác (nếu có) dùng đúng số của thẻ KPI",
          all(abs(a["value"] - (res[24]["accuracy_pct"] or 0)) < 0.01 for a in acc_alert), str(acc_alert)[:200])


def test_drift_null_when_insufficient_data(cur, conn, admin_token: str) -> None:
    print("\n[9] test_drift_null_when_insufficient_data")
    truncate_logs(cur, conn)
    now = datetime.now(UTC)
    for i in range(5):
        insert_log(cur, now - timedelta(hours=i + 1), "CONFIDENT", conf=0.9)
    conn.commit()
    code, d, _ = vision(admin_token, "?hours=24")
    dr = d["drift"]
    check("ít dữ liệu: week/baseline median, delta, class_shift_score = null",
          dr["week_median_confidence"] is None and dr["baseline_median_confidence"] is None
          and dr["delta"] is None and dr["class_shift_score"] is None, str(dr)[:200])
    check("week_requests = 5", dr["week_requests"] == 5)
    # Đủ dữ liệu: tuần này 30 lượt conf 0.7 lớp X, 4 tuần trước mỗi tuần 25 lượt conf 0.9 lớp Y
    for i in range(30):
        insert_log(cur, now - timedelta(hours=2 + i), "CONFIDENT", conf=0.7, cls="Corn_(maize)___Common_rust_")
    for w in range(1, 5):
        for i in range(25):
            insert_log(cur, now - timedelta(days=7 * w + 1, hours=i), "CONFIDENT", conf=0.9, cls="Tomato___Late_blight")
    conn.commit()
    code, d, _ = vision(admin_token, "?hours=24")
    dr = d["drift"]
    check("đủ dữ liệu: baseline 0,9, delta âm", dr["baseline_median_confidence"] == 0.9 and dr["delta"] is not None
          and dr["delta"] < -0.1, str(dr)[:250])
    check("class_shift_score > 0,5 khi phân bố lớp đổi gần hết", dr["class_shift_score"] is not None and dr["class_shift_score"] > 0.5,
          str(dr["class_shift_score"]))
    cd = d["class_distribution"]
    check("class_distribution có baseline_pct", cd["classes"] and "baseline_pct" in cd["classes"][0])


def test_vision_alerts_min_requests_and_rules(cur, conn, admin_token: str) -> None:
    print("\n[10] test_vision_alerts_min_requests_and_rules")
    truncate_logs(cur, conn)
    cur.execute('UPDATE "DiagnosisRecords" SET "ExpertVerdict" = NULL, "ExpertDiseaseId" = NULL')
    conn.commit()
    now = datetime.now(UTC)
    for i in range(7):
        insert_log(cur, now - timedelta(minutes=20 - i), "OOD")
    conn.commit()
    code, a = alerts(admin_token)
    names = {x["name"] for x in a["alerts"]} if code == 200 else set()
    check("7 request (100% OOD) < 10 -> không có VisionOodSpike", code == 200 and "VisionOodSpike" not in names, str(names))
    for i in range(3):
        insert_log(cur, now - timedelta(minutes=5 - i), "AI_UNAVAILABLE")
    conn.commit()
    code, a = alerts(admin_token)
    names = {x["name"] for x in a["alerts"]}
    check("3 AI_UNAVAILABLE / 10 phút -> VisionServiceDown (không cần ≥ 10 request)", "VisionServiceDown" in names, str(names))
    check("10 request: VisionOodSpike + VisionHighErrorRate", {"VisionOodSpike", "VisionHighErrorRate"} <= names, str(names))
    for i in range(10):
        insert_log(cur, now - timedelta(minutes=15, seconds=i), "CONFIDENT", total_ms=9000)
    conn.commit()
    code, a = alerts(admin_token)
    by = {x["name"]: x for x in a["alerts"]}
    check("P95 > 5000 ms -> VisionHighLatencyP95", "VisionHighLatencyP95" in by, str(list(by)))
    oo = by.get("VisionOodSpike") or {}
    check("summary tiếng Việt mô tả triệu chứng", "ảnh nông dân gửi bị từ chối" in oo.get("summary", ""), oo.get("summary"))
    check("cấu trúc giống TASK-43", all(k in oo for k in ("name", "severity", "summary", "value", "threshold", "since",
                                                          "runbook_url", "traces_link", "window_minutes", "requests")))
    check("runbook_url trỏ docs/runbooks/vision-ood-spike.md", oo.get("runbook_url", "").endswith("docs/runbooks/vision-ood-spike.md"))
    check("since là mốc 5 phút giờ VN", oo.get("since", "").endswith("+07:00") and oo["since"][14:16] in
          {f"{m:02d}" for m in range(0, 60, 5)}, oo.get("since"))
    check("critical đứng trước warning", [x["severity"] for x in a["alerts"]] == sorted(
        [x["severity"] for x in a["alerts"]], key=lambda s: {"critical": 0, "warning": 1}.get(s, 2)))
    # Drift: 60 lượt tuần này conf 0.6, 4 tuần trước conf 0.85
    for i in range(60):
        insert_log(cur, now - timedelta(hours=1, minutes=i), "UNCERTAIN", conf=0.6, total_ms=300)
    for w in range(1, 5):
        for i in range(25):
            insert_log(cur, now - timedelta(days=7 * w + 1, hours=i), "CONFIDENT", conf=0.85)
    conn.commit()
    code, a = alerts(admin_token)
    names = {x["name"] for x in a["alerts"]}
    check("median 7 ngày thấp hơn baseline > 0,10 và ≥ 50 lượt -> VisionConfidenceDrift", "VisionConfidenceDrift" in names, str(names))
    check("chưa đủ 20 ca chuyên gia -> không có VisionExpertAccuracyLow", "VisionExpertAccuracyLow" not in names)


def test_vision_stats_requires_admin_and_no_pii(cur, conn, admin_token: str, farmer_token: str, farmer_id: str,
                                               farmer_email: str) -> None:
    print("\n[11] test_vision_stats_requires_admin + test_vision_stats_has_no_pii")
    code, _ = http("GET", "/api/v1/admin/stats/vision")
    check("không token -> 401", code == 401, f"({code})")
    code, _ = http("GET", "/api/v1/admin/stats/vision", farmer_token)
    check("token FARMER -> 403", code == 403, f"({code})")
    code, _ = http("GET", "/api/v1/admin/stats/vision/alerts", farmer_token)
    check("alerts với FARMER -> 403", code == 403, f"({code})")
    insert_log(cur, datetime.now(UTC) - timedelta(minutes=3), "CONFIDENT", user_id=farmer_id)
    conn.commit()
    _, _, raw = vision(admin_token, "?hours=24")
    _, raw_alerts = http("GET", "/api/v1/admin/stats/vision/alerts", admin_token)
    for label, body in (("stats", raw), ("alerts", raw_alerts)):
        low = body.lower()
        check(f"{label}: không chứa UserId / email / user_id / phone",
              farmer_id.lower() not in low and farmer_email.lower() not in low and "user_id" not in low
              and "phone" not in low and "email" not in low)


def main() -> int:
    code, raw = http("POST", "/api/v1/auth/login", body={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
    if code != 200:
        print(f"Không đăng nhập được admin ({code}). Đặt ADMIN_PASSWORD.")
        return 2
    admin_token = json.loads(raw)["token"]
    farmer_email = f"{MARK}-farmer-{RUN}@test.local"
    code, raw = http("POST", "/api/v1/auth/register", body={
        "email": farmer_email, "password": f"Pass_{RUN}!2026", "full_name": "Nông Dân T44", "phone": "0909444444"})
    if code != 201:
        print(f"Không tạo được nông dân thử ({code}): {raw[:200]}")
        return 2
    farmer = json.loads(raw)
    farmer_token, farmer_id = farmer["token"], farmer["user"]["id"]

    conn = psycopg2.connect(TEST_DB_DSN)
    cur = conn.cursor()
    try:
        test_log_written_for_every_outcome(cur, farmer_token)
        test_guest_request_logged_without_user(cur)
        test_log_failure_does_not_break_diagnose(cur, conn)
        test_no_image_content_in_log(cur)
        test_expert_verdict_validation(cur, conn, admin_token, farmer_id)
        test_vision_stats_percentiles_and_rates(cur, conn, admin_token)
        test_vision_stats_timezone_and_zero_fill(cur, conn, admin_token)
        test_kpi_and_charts_use_same_source(cur, conn, admin_token)
        test_expert_accuracy_and_confusions(cur, conn, admin_token, farmer_id)
        test_expert_accuracy_window_shared(cur, conn, admin_token, farmer_id)
        test_drift_null_when_insufficient_data(cur, conn, admin_token)
        test_vision_alerts_min_requests_and_rules(cur, conn, admin_token)
        test_vision_stats_requires_admin_and_no_pii(cur, conn, admin_token, farmer_token, farmer_id, farmer_email)
    finally:
        conn.rollback()
        cur.execute('DELETE FROM "VisionInferenceLogs" WHERE "ErrorCode" = %s OR "ModelVersion" IN (%s, %s)',
                    (MARK, "t44-test", "mock-1.0"))
        cur.execute('DELETE FROM "DiagnosisRecords" WHERE "Notes" LIKE %s', (f"[{MARK}]%",))
        cur.execute('DELETE FROM "DiagnosisRecords" WHERE "UserId" IN (SELECT "Id" FROM "Users" WHERE "Email" LIKE %s)',
                    (f"{MARK}-%@test.local",))
        cur.execute('DELETE FROM "Users" WHERE "Email" LIKE %s', (f"{MARK}-%@test.local",))
        conn.commit()
        conn.close()

    print(f"\nKẾT QUẢ TASK-44: {passed} passed, {failed} failed")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
