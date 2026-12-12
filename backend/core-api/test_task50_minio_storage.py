#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Kiểm thử E2E TASK-50: lưu ảnh lên MinIO không được báo thành công khi thật ra đã hỏng.

Hai kịch bản, chọn bằng tham số:
    down  Core trỏ MinIO vào cổng ĐÓNG: /diagnose phải trả 503, không tạo hồ sơ, log STORAGE_ERROR.
    up    Core trỏ MinIO đang CHẠY: chẩn đoán lưu được ảnh, mở được bằng URL trả về, đúng số byte.

Cách chạy (Core local + Postgres local + mock ai-service, KHÔNG BAO GIỜ trỏ tới Supabase):
    PORT=18050 python ../ai-service/mock_ai_server.py
    # Core: SUPABASE_CONNECTION_STRING trỏ Postgres local, AI_SERVICE_URL=http://127.0.0.1:18050,
    #       MINIO_ENDPOINT=127.0.0.1:19099 (cổng đóng, kịch bản down) hoặc cổng MinIO thật (kịch bản up)
    CORE_API_URL=http://127.0.0.1:15050 ADMIN_PASSWORD=<mật khẩu admin local> \
    MINIO_ENDPOINT=127.0.0.1:19099 CORE_LOG_PATH=<file log của Core, tùy chọn> \
    TEST_DB_DSN="host=127.0.0.1 port=55450 dbname=lavitree_t50 user=postgres password=<mật khẩu>" \
    python test_task50_minio_storage.py down

Test tự kiểm cổng MINIO_ENDPOINT đóng/mở đúng với kịch bản; sai thì thoát mã 2 (không tính là đạt).
Tài khoản thử t50-test-*@test.local và dữ liệu của nó được xóa ở cuối.
"""
import io
import json
import os
import random
import socket
import sys
import uuid

import requests

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_db_guard import guard_live_db  # noqa: E402

CORE_API_URL = os.environ.get("CORE_API_URL", "http://127.0.0.1:15050").rstrip("/")
guard_live_db(os.path.basename(__file__), CORE_API_URL)

import psycopg2  # noqa: E402
from PIL import Image  # noqa: E402

ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "admin@lavitree.vn")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")
TEST_DB_DSN = os.environ.get("TEST_DB_DSN", "")
MINIO_ENDPOINT = os.environ.get("MINIO_ENDPOINT", "")
CORE_LOG_PATH = os.environ.get("CORE_LOG_PATH", "")
MARK = "t50-test"
RUN = uuid.uuid4().hex[:8]
MIB = 1024 * 1024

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


def die(msg: str) -> None:
    print(msg)
    sys.exit(2)


def guard_dsn() -> None:
    if not TEST_DB_DSN:
        die("Thiếu TEST_DB_DSN (chuỗi kết nối Postgres local).")
    host = (psycopg2.extensions.parse_dsn(TEST_DB_DSN).get("host") or "").lower()
    if "supabase" in TEST_DB_DSN.lower() or host not in ("127.0.0.1", "localhost", "::1"):
        die(f"[AN TOÀN CSDL] TEST_DB_DSN trỏ tới '{host}', không phải Postgres local. Từ chối chạy.")


def minio_port_open() -> bool:
    host, _, port = MINIO_ENDPOINT.replace("http://", "").partition(":")
    try:
        with socket.create_connection((host, int(port or 9000)), timeout=3):
            return True
    except OSError:
        return False


def make_jpeg(min_bytes: int = 0) -> bytes:
    """JPEG nhiễu ngẫu nhiên (số byte gần như duy nhất, dùng để tìm đúng dòng log); min_bytes để vượt ngưỡng 5 MiB."""
    size = random.randint(60, 160) if not min_bytes else 2600
    quality = random.randint(70, 95)
    while True:
        buf = io.BytesIO()
        Image.effect_noise((size, size), random.randint(60, 90)).convert("RGB").save(buf, format="JPEG", quality=quality)
        if buf.tell() >= min_bytes:
            return buf.getvalue()
        size += 400


def diagnose(content: bytes, token: str | None):
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    return requests.post(f"{CORE_API_URL}/api/v1/diagnose", headers=headers, timeout=120,
                         files={"image": ("leaf.jpg", content, "image/jpeg")}, data={"notes": f"[{MARK}] {RUN}"})


def upload_knowledge_image(admin_token: str, caption: str):
    return requests.post(
        f"{CORE_API_URL}/api/v1/knowledge/images", headers={"Authorization": f"Bearer {admin_token}"}, timeout=120,
        files={"file": ("leaf.jpg", make_jpeg(), "image/jpeg")},
        data={"ModelClass": "Tomato___Late_blight", "SourceUrl": "https://kiemthu.lavitree.internal/t50",
              "Caption": caption, "PlantPart": "LEAF", "Credit": "Kiểm thử TASK-50"})


class Db:
    def __init__(self):
        self.conn = psycopg2.connect(TEST_DB_DSN)
        self.conn.autocommit = True
        self.cur = self.conn.cursor()

    def rows(self, sql: str, *args):
        self.cur.execute(sql, args)
        return self.cur.fetchall()

    def run(self, sql: str, *args) -> None:
        self.cur.execute(sql, args)

    def logs(self, nbytes: int):
        return self.rows('SELECT "Outcome","ErrorCode","DiagnosisRecordId","UserId" FROM "VisionInferenceLogs" '
                         'WHERE "ImageBytes" = %s', nbytes)

    def records(self, user_id: str):
        return self.rows('SELECT "Id","OriginalImageUrl","GradCamImageUrl" FROM "DiagnosisRecords" WHERE "UserId" = %s', user_id)


def core_log_since(pos: int) -> str:
    if not CORE_LOG_PATH:
        return ""
    with open(CORE_LOG_PATH, "rb") as f:
        f.seek(pos)
        return f.read().decode("utf-8", "replace")


def scenario_down(db: Db, farmer_token: str, farmer_id: str, admin_token: str) -> None:
    log_start = os.path.getsize(CORE_LOG_PATH) if CORE_LOG_PATH else 0
    for label, min_bytes in (("ảnh nhỏ", 0), ("ảnh > 5 MiB, SDK tải nhiều phần", 5 * MIB + 1)):
        print(f"\n[down] Nông dân đăng nhập gửi {label}")
        img = make_jpeg(min_bytes)
        before = len(db.records(farmer_id))
        res = diagnose(img, farmer_token)
        detail = res.json().get("detail", "") if res.headers.get("content-type", "").startswith("application/json") else res.text
        check("HTTP 503", res.status_code == 503, f"(nhận {res.status_code}: {res.text[:160]})")
        check("thông báo tiếng Việt, không lộ lỗi kỹ thuật",
              "Không thể lưu trữ hình ảnh" in str(detail) and "Exception" not in res.text, f"({str(detail)[:120]})")
        recs = db.records(farmer_id)
        check("không tạo DiagnosisRecords", len(recs) == before, f"({recs})")
        logs = db.logs(len(img))
        check("đúng 1 dòng VisionInferenceLogs", len(logs) == 1, f"({logs})")
        outcome, code, record_id, user_id = logs[0] if logs else (None,) * 4
        check("Outcome = STORAGE_ERROR", outcome == "STORAGE_ERROR", f"({outcome})")
        check("ErrorCode = MINIO_UPLOAD_FAILED", code == "MINIO_UPLOAD_FAILED", f"({code})")
        check("log không trỏ tới hồ sơ nào, có UserId", logs != [] and record_id is None and str(user_id) == farmer_id)

    print("\n[down] Lịch sử khám của nông dân rỗng")
    res = requests.get(f"{CORE_API_URL}/api/v1/diagnose/history", headers={"Authorization": f"Bearer {farmer_token}"}, timeout=30)
    check("total_records = 0", res.status_code == 200 and res.json().get("total_records") == 0, res.text[:160])

    print("\n[down] Khách không lưu ảnh nên vẫn chẩn đoán được")
    img = make_jpeg()
    res = diagnose(img, None)
    logs = db.logs(len(img))
    check("HTTP 200, Outcome = CONFIDENT", res.status_code == 200 and len(logs) == 1 and logs[0][0] == "CONFIDENT",
          f"({res.status_code}, {logs})")

    print("\n[down] Admin tải ảnh triệu chứng")
    caption = f"[{MARK}] {RUN}"
    res = upload_knowledge_image(admin_token, caption)
    check("HTTP 502", res.status_code == 502, f"(nhận {res.status_code}: {res.text[:160]})")
    n = db.rows('SELECT count(*) FROM "KnowledgeImages" WHERE "Caption" = %s', caption)[0][0]
    check("không tạo KnowledgeImages", n == 0, f"({n} dòng)")

    if CORE_LOG_PATH:
        print("\n[down] Log của Core")
        text = core_log_since(log_start)
        check("không còn 'Uploaded object'", "Uploaded object" not in text)
        # Chỉ so phần ASCII của "Lỗi tải ảnh gốc lên MinIO storage.": console Windows có thể làm hỏng dấu tiếng Việt
        check("có ghi lỗi tải ảnh lên MinIO", "MinIO storage." in text)
        check("không chứa ảnh / base64", "base64" not in text.lower() and "/9j/" not in text and "data:image" not in text)
    else:
        print("\n[BỎ QUA] Chưa đặt CORE_LOG_PATH nên không kiểm nội dung log của Core.")


def scenario_up(db: Db, farmer_token: str, farmer_id: str, admin_token: str) -> None:
    for label, min_bytes in (("ảnh nhỏ", 0), ("ảnh > 5 MiB, SDK tải nhiều phần", 5 * MIB + 1)):
        print(f"\n[up] Nông dân đăng nhập gửi {label}")
        img = make_jpeg(min_bytes)
        res = diagnose(img, farmer_token)
        check("HTTP 200", res.status_code == 200, f"(nhận {res.status_code}: {res.text[:160]})")
        if res.status_code != 200:
            continue
        data = res.json()
        logs = db.logs(len(img))
        check("Outcome = CONFIDENT, có DiagnosisRecordId",
              len(logs) == 1 and logs[0][0] == "CONFIDENT" and str(logs[0][2]) == data["diagnosis_id"], f"({logs})")
        rec = [r for r in db.records(farmer_id) if str(r[0]) == data["diagnosis_id"]]
        check("có DiagnosisRecords", len(rec) == 1)
        if rec:
            orig = requests.get(rec[0][1], timeout=30)
            check("mở được ảnh gốc từ OriginalImageUrl, là JPEG đọc được",
                  orig.status_code == 200 and Image.open(io.BytesIO(orig.content)).size[0] > 0, f"({orig.status_code})")
            # Ảnh thử không có metadata nên sau khi xóa metadata chỉ lệch phần đầu tệp
            check("ảnh đã lưu đủ dữ liệu", abs(len(orig.content) - len(img)) < 1024, f"({len(orig.content)} vs {len(img)})")
            cam = requests.get(rec[0][2], timeout=30)
            check("mở được ảnh Grad-CAM", cam.status_code == 200 and len(cam.content) > 0, f"({cam.status_code})")

    print("\n[up] Admin tải ảnh triệu chứng")
    caption = f"[{MARK}] {RUN}"
    res = upload_knowledge_image(admin_token, caption)
    check("HTTP 201", res.status_code == 201, f"(nhận {res.status_code}: {res.text[:160]})")
    if res.status_code == 201:
        body = res.json()
        url = body.get("image_url") or body.get("imageUrl")
        check("mở được ảnh từ URL trả về", requests.get(url, timeout=30).status_code == 200, f"({url})")


def main() -> int:
    if len(sys.argv) != 2 or sys.argv[1] not in ("down", "up"):
        die("Cách dùng: python test_task50_minio_storage.py down|up")
    scenario = sys.argv[1]
    guard_dsn()
    if not MINIO_ENDPOINT:
        die("Thiếu MINIO_ENDPOINT (đúng giá trị đã đặt cho Core).")
    if minio_port_open() != (scenario == "up"):
        die(f"Kịch bản '{scenario}' cần cổng {MINIO_ENDPOINT} {'mở' if scenario == 'up' else 'đóng'}. Không chạy.")

    db = Db()
    if not db.rows('SELECT 1 FROM "Diseases" WHERE "ClassCode" = %s', "Tomato___Late_blight"):
        # Thiếu bệnh trong DB thì Core không lưu ảnh lẫn hồ sơ, test sẽ xanh/đỏ sai lý do
        die("DB chưa seed bệnh Tomato___Late_blight (thiếu thư mục seed cạnh Lavitree.Api.dll?). Không chạy.")

    res = requests.post(f"{CORE_API_URL}/api/v1/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD}, timeout=30)
    if res.status_code != 200:
        die(f"Không đăng nhập được admin ({res.status_code}). Đặt ADMIN_PASSWORD.")
    admin_token = res.json()["token"]
    res = requests.post(f"{CORE_API_URL}/api/v1/auth/register", timeout=30, json={
        "email": f"{MARK}-{RUN}@test.local", "password": f"Pass_{RUN}!2026", "full_name": "Nông Dân T50", "phone": "0909505050"})
    if res.status_code != 201:
        die(f"Không tạo được nông dân thử ({res.status_code}): {res.text[:200]}")
    farmer_token, farmer_id = res.json()["token"], res.json()["user"]["id"]

    try:
        (scenario_down if scenario == "down" else scenario_up)(db, farmer_token, farmer_id, admin_token)
    finally:
        db.run('DELETE FROM "VisionInferenceLogs" WHERE "UserId" = %s', farmer_id)
        db.run('DELETE FROM "DiagnosisRecords" WHERE "UserId" = %s', farmer_id)
        db.run('DELETE FROM "KnowledgeImages" WHERE "Caption" LIKE %s', f"[{MARK}]%")
        db.run('DELETE FROM "Users" WHERE "Id" = %s', farmer_id)
        db.conn.close()

    print(f"\nKẾT QUẢ TASK-50 ({scenario}): {passed} passed, {failed} failed")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
