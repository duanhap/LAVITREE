import io
import time
import uuid
import requests
from PIL import Image

import os
from pathlib import Path

BASE_URL = os.getenv("CORE_API_URL", "http://localhost:5176")
import sys

# BUG-79: không chạy trên Supabase / máy chủ thật (test ghi dữ liệu mà API không xóa được)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_db_guard import guard_live_db  # noqa: E402
guard_live_db(os.path.basename(__file__), BASE_URL)

# BUG-18: API quản trị chỉ nhận JWT role ADMIN (đã bỏ khóa dùng chung X-Admin-Key).
# Mật khẩu đọc từ môi trường, tuyệt đối không hardcode.
ADMIN_EMAIL = os.getenv("ADMIN_EMAIL", "admin@lavitree.vn")
ADMIN_PASSWORD = os.getenv("ADMIN_INITIAL_PASSWORD")
if not ADMIN_PASSWORD:
    raise RuntimeError("Thiếu ADMIN_INITIAL_PASSWORD trong biến môi trường.")

_login = requests.post(f"{BASE_URL}/api/v1/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
assert _login.status_code == 200, f"Đăng nhập Admin thất bại: HTTP {_login.status_code}"
ADMIN_HEADERS = {"Authorization": f"Bearer {_login.json()['token']}"}

def create_sample_leaf_image():
    buf = io.BytesIO()
    img = Image.new("RGB", (224, 224), color=(34, 139, 34))
    img.save(buf, format="JPEG")
    buf.seek(0)
    return buf.getvalue()

def create_ood_image():
    buf = io.BytesIO()
    img = Image.new("RGB", (224, 224), color=(200, 160, 140))
    img.save(buf, format="JPEG")
    buf.seek(0)
    return buf.getvalue()

print("==================================================================")
print("     KIỂM THỬ TOÀN DIỆN TASK-04: CORE API & BẢO MẬT (SPRINT 1)    ")
print("==================================================================")

# --- TEST 1: Bảo mật API quản trị (chỉ JWT role ADMIN, BUG-18) ---
print("\n[TEST 1] Kiểm tra bảo mật API quản trị trên KnowledgeController...")

# 1.1 Không đăng nhập
res1 = requests.get(f"{BASE_URL}/api/v1/knowledge/export")
print(f" -> 1.1 GET /export (không token): HTTP {res1.status_code}")
assert res1.status_code == 401, f"Expected 401, got {res1.status_code}"

# 1.2 Khóa cũ X-Admin-Key không còn được chấp nhận
res2 = requests.get(f"{BASE_URL}/api/v1/knowledge/export", headers={"X-Admin-Key": os.getenv("ADMIN_SECRET_KEY", "old_key")})
print(f" -> 1.2 GET /export (X-Admin-Key): HTTP {res2.status_code}")
assert res2.status_code == 401, f"Expected 401, got {res2.status_code}"

# 1.3 JWT Admin hợp lệ
res3 = requests.get(f"{BASE_URL}/api/v1/knowledge/export", headers=ADMIN_HEADERS)
print(f" -> 1.3 GET /export (JWT Admin): HTTP {res3.status_code}, Length: {len(res3.content)} bytes")
assert res3.status_code == 200, f"Expected 200, got {res3.status_code}"
assert "Lavitree_Knowledge_Sources" in res3.headers.get("Content-Disposition", "")

# 1.4 POST /sources không đăng nhập
res4 = requests.post(f"{BASE_URL}/api/v1/knowledge/sources", json={})
print(f" -> 1.4 POST /sources (không token): HTTP {res4.status_code}")
assert res4.status_code == 401, f"Expected 401, got {res4.status_code}"
print(" => [PASSED] API quản trị chỉ nhận JWT Admin!")


# --- TEST 2: Kiểm tra Validation File Upload (HTTP 400 & 422) ---
print("\n[TEST 2] Kiểm tra Validation File Upload...")

# 2.1 Không gửi file
res5 = requests.post(f"{BASE_URL}/api/v1/diagnose")
print(f" -> 2.1 Không đính kèm tệp: HTTP {res5.status_code}")
assert res5.status_code == 400, f"Expected 400, got {res5.status_code}"

# 2.2 Tệp sai định dạng (.txt)
res6 = requests.post(
    f"{BASE_URL}/api/v1/diagnose",
    files={"image": ("test.txt", b"plain text", "text/plain")}
)
print(f" -> 2.2 Định dạng tệp sai (.txt): HTTP {res6.status_code}, detail: {res6.json().get('detail')}")
assert res6.status_code == 400, f"Expected 400, got {res6.status_code}"

# 2.3 Tệp ảnh hỏng byte
res7 = requests.post(
    f"{BASE_URL}/api/v1/diagnose",
    files={"image": ("corrupted.jpg", b"corrupted bytes content not an image", "image/jpeg")}
)
print(f" -> 2.3 Ảnh hỏng byte: HTTP {res7.status_code}, detail: {res7.json().get('detail')}")
assert res7.status_code == 422, f"Expected 422, got {res7.status_code}"
print(" => [PASSED] Validation & Error Handling (400/422) đạt chuẩn 100%!")


# --- TEST 3: Kiểm tra Chính sách Lưu trữ & Quyền riêng tư OOD ---
print("\n[TEST 3] Kiểm tra Out-of-Distribution (OOD) Privacy Policy...")
ood_bytes = create_ood_image()
res8 = requests.post(
    f"{BASE_URL}/api/v1/diagnose",
    files={"image": ("hand_ood_sample.jpg", ood_bytes, "image/jpeg")}
)
print(f" -> 3.1 Gửi ảnh ngoại lai (OOD): HTTP {res8.status_code}")
assert res8.status_code == 200, f"Expected 200, got {res8.status_code}"
ood_data = res8.json()
print(f"     is_ood: {ood_data.get('is_ood')}")
print(f"     diagnosis_id: {ood_data.get('diagnosis_id')}")
print(f"     result: {ood_data.get('result')}")
print(f"     visual_evidence: {ood_data.get('visual_evidence')}")
print(f"     warning: {ood_data.get('warning')}")

assert ood_data["is_ood"] is True
assert ood_data["diagnosis_id"] is None
assert ood_data["result"] is None
assert ood_data["visual_evidence"] is None
assert len(ood_data["treatment_guidelines"]) == 0
assert len(ood_data["recommended_products"]) == 0
assert len(ood_data["verified_sources"]) == 0
print(" => [PASSED] OOD Privacy Policy đạt chuẩn (Không ghi DB, Không lưu MinIO)!")


# --- Tài khoản nông dân: hồ sơ và ảnh chỉ được lưu khi đã đăng nhập ---
farmer = requests.post(f"{BASE_URL}/api/v1/auth/register", json={
    "email": f"farmer_task04_{uuid.uuid4().hex[:8]}@test.local",
    "password": f"Pass_{uuid.uuid4().hex[:8]}!2026",
    "full_name": "Nông Dân TASK-04",
    "phone": "0909040404",
})
assert farmer.status_code == 201, f"Không tạo được nông dân thử: HTTP {farmer.status_code}"
FARMER_HEADERS = {"Authorization": f"Bearer {farmer.json()['token']}"}


def diagnose_late_blight(headers=None):
    return requests.post(
        f"{BASE_URL}/api/v1/diagnose",
        headers=headers,
        files={"image": ("tomato_late_blight_leaf.jpg", create_sample_leaf_image(), "image/jpeg")},
        data={"notes": "Vườn cà chua 2 sào tại Đà Lạt"}
    )


# --- TEST 4: Chẩn đoán ca bệnh mẫu Tomato Late Blight toàn trình ---
print("\n[TEST 4] Kiểm tra Chẩn đoán khép kín toàn trình (Tomato___Late_blight)...")

# 4.0 Khách vãng lai: có kết quả nhưng không lưu hồ sơ, không lưu ảnh
# (docs/spec/screens.md mục 4 "Guest: kết quả chỉ lưu trong phiên trình duyệt",
#  docs/spec/roles-usecases.md bảng phân quyền "Lưu trữ lịch sử chẩn đoán": Khách không; BUG-13 phiếu TASK-A02)
guest = diagnose_late_blight()
print(f" -> 4.0 Khách vãng lai: HTTP {guest.status_code}")
assert guest.status_code == 200, f"Expected 200, got {guest.status_code}"
guest_diag = guest.json()
assert guest_diag["result"]["class_code"] == "Tomato___Late_blight"
assert guest_diag["diagnosis_id"] is None, "Khách vãng lai không được lưu hồ sơ chẩn đoán"
assert not guest_diag["visual_evidence"]["original_image_url"], "Ảnh của khách không được lưu lên MinIO"
assert guest_diag["visual_evidence"]["gradcam_image_url"].startswith("data:image/"), "Grad-CAM của khách phải là data URL"

# 4.1 Nông dân đăng nhập: đi hết luồng, có lưu hồ sơ và ảnh (cần MinIO chạy)
t0 = time.perf_counter()
res9 = diagnose_late_blight(FARMER_HEADERS)
latency = (time.perf_counter() - t0) * 1000
print(f" -> 4.1 POST /api/v1/diagnose: HTTP {res9.status_code}, Thời gian phản hồi: {latency:.1f}ms")
assert res9.status_code == 200, f"Expected 200, got {res9.status_code}"

diag = res9.json()
assert diag["success"] is True
assert diag["is_ood"] is False
assert diag["diagnosis_id"] is not None
print(f"     Mã ca chẩn đoán (diagnosis_id): {diag['diagnosis_id']}")

result = diag["result"]
print(f"     Cây trồng: {result['plant_name']}")
print(f"     Bệnh: {result['disease_name']} ({result['class_code']})")
print(f"     Độ tin cậy: {result['confidence']:.4f}")
print(f"     Mức độ nghiêm trọng: {result['severity_level']}")
assert result["class_code"] == "Tomato___Late_blight"
assert "Cà chua" in result["plant_name"]
assert "mốc sương" in result["disease_name"].lower() or "sương mai" in result["disease_name"].lower()

# Kiểm tra Top 3
print("\n     Top 3 Dự đoán:")
for idx, top in enumerate(result["top3"], 1):
    print(f"       {idx}. {top['disease_name']} ({top['class_code']}): {top['confidence']:.4f}")
assert len(result["top3"]) == 3

# Kiểm tra IPM Guidelines
print(f"\n     Hướng dẫn xử lý chuẩn Khuyến nông & IPM ({len(diag['treatment_guidelines'])} bước linh hoạt):")
for step in diag["treatment_guidelines"]:
    iso = f" (Cách ly: {step['isolation_days']})" if step['isolation_days'] else ""
    print(f"       Bước {step['step_order']}: {step['action_title']}{iso}")
assert len(diag["treatment_guidelines"]) >= 3

# Kiểm tra Sản phẩm thuốc BVTV
print(f"\n     Vật tư thuốc BVTV khuyến nghị ({len(diag['recommended_products'])} sản phẩm):")
for prod in diag["recommended_products"]:
    print(f"       - {prod['name']} ({prod['active_ingredient']}) - {prod['price']:,.0f} đ/{prod['unit']}")
assert len(diag["recommended_products"]) >= 3

# Kiểm tra Nguồn tài liệu đối chứng
print(f"\n     Nguồn khuyến nông đối chứng ({len(diag['verified_sources'])} tài liệu):")
for src in diag["verified_sources"]:
    print(f"       - [{src['organization']}] {src['title']}")
assert len(diag["verified_sources"]) >= 1

# Kiểm tra Visual Evidence URLs
print("\n     Bằng chứng trực quan (Visual Evidence):")
print(f"       Ảnh gốc: {diag['visual_evidence']['original_image_url']}")
print(f"       Grad-CAM: {diag['visual_evidence']['gradcam_image_url']}")
for key in ("original_image_url", "gradcam_image_url"):
    stored = requests.get(diag["visual_evidence"][key], timeout=30)
    assert stored.status_code == 200 and stored.content, f"{key} không mở được: HTTP {stored.status_code}"

history = requests.get(f"{BASE_URL}/api/v1/diagnose/history", headers=FARMER_HEADERS)
assert history.status_code == 200, f"Expected 200, got {history.status_code}"
assert [i["id"] for i in history.json()["items"]] == [diag["diagnosis_id"]], "Lịch sử phải có đúng ca vừa khám"

assert latency <= 1500, f"Latency {latency}ms exceeds 1500ms SLA"
print(f"\n => [PASSED] Chẩn đoán toàn trình thành công xuất sắc! SLA {latency:.1f}ms <= 1.5s!")
print("\n==================================================================")
print("     HOÀN TẤT KIỂM THỬ 100% TEST CASES ĐẠT YÊU CẦU NGHIỆM THU!     ")
print("==================================================================")
