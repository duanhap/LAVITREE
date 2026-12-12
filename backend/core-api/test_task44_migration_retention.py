#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Kiểm thử TASK-44 cần khởi động lại Core / chạy migration, nên tách khỏi test_task44_vision_stats.py:
  - test_migration_on_fresh_local_db: DB local trống -> áp toàn bộ migration -> Down -> Up; snapshot khớp model.
  - test_migration_applies_on_existing_local_db: DB local ở migration trước (AddCareScheduler) CÓ DỮ LIỆU
    -> áp AddVisionInferenceLogs -> dữ liệu cũ còn nguyên, cột mới NULL -> Down về AddCareScheduler -> Up lại.
  - test_retention_cleanup_deletes_old_rows_only: chèn 12.003 dòng cũ > 90 ngày và vài dòng mới,
    chạy Core thật với VISION_LOG_RETENTION_INITIAL_DELAY_SECONDS=2, chờ log "[VisionLogRetention] Đã xóa",
    kiểm chỉ dòng cũ bị xóa (xóa theo lô 5000 -> 3 lô).

AN TOÀN: chỉ chạy với Postgres local. Script tự tạo DB riêng `lavitree_t44_mig` trên cùng server local
(TEST_PG_ADMIN_DSN trỏ DB "postgres" local), từ chối host khác 127.0.0.1/localhost hoặc chuỗi có "supabase".
Mọi lệnh dotnet ef đều truyền --connection trỏ DB local và đặt SUPABASE_CONNECTION_STRING local trong env con.

Chạy:
  TEST_PG_ADMIN_DSN="host=127.0.0.1 port=55434 dbname=postgres user=postgres password=<mật khẩu>" \
  JWT_SECRET_KEY=<khóa local> ADMIN_INITIAL_PASSWORD=<mật khẩu local> \
  python test_task44_migration_retention.py
"""
import os
import subprocess
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone

import psycopg2

HERE = os.path.dirname(os.path.abspath(__file__))
ADMIN_DSN = os.environ.get("TEST_PG_ADMIN_DSN", "")
DB_NAME = "lavitree_t44_mig"
CORE_PORT = int(os.environ.get("T44_MIG_CORE_PORT", "15093"))
PREV_MIGRATION = "AddCareScheduler"
NEW_MIGRATION = "AddVisionInferenceLogs"

passed = 0
failed = 0


def check(name, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print(f"  [PASS] {name}")
    else:
        failed += 1
        print(f"  [FAIL] {name} {detail}")


def guard(dsn: str) -> dict:
    if not dsn:
        print("Thiếu TEST_PG_ADMIN_DSN.")
        sys.exit(2)
    if "supabase" in dsn.lower():
        print("[AN TOÀN CSDL] DSN chứa 'supabase'. Từ chối.")
        sys.exit(2)
    p = psycopg2.extensions.parse_dsn(dsn)
    if (p.get("host") or "").lower() not in ("127.0.0.1", "localhost", "::1"):
        print(f"[AN TOÀN CSDL] Host {p.get('host')} không phải local. Từ chối.")
        sys.exit(2)
    return p


P = guard(ADMIN_DSN)
NPGSQL = (f"Host={P['host']};Port={P.get('port', '5432')};Database={DB_NAME};"
          f"Username={P.get('user', 'postgres')};Password={P.get('password', '')}")
DB_DSN = " ".join(f"{k}={v}" for k, v in {**P, "dbname": DB_NAME}.items())


def child_env(**extra):
    env = dict(os.environ)
    env["SUPABASE_CONNECTION_STRING"] = NPGSQL  # NoClobber: biến môi trường thắng mọi .env
    env.pop("ConnectionStrings__DefaultConnection", None)
    env.update({k: str(v) for k, v in extra.items()})
    assert "supabase" not in env["SUPABASE_CONNECTION_STRING"].lower()
    return env


def ef_update(target: str) -> None:
    cmd = ["dotnet", "ef", "database", "update", target, "--connection", NPGSQL,
           "--project", "src/Lavitree.Infrastructure", "--startup-project", "src/Lavitree.Api", "--no-build"]
    r = subprocess.run(cmd, cwd=HERE, env=child_env(), capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        print(r.stdout[-2000:], r.stderr[-2000:])
        raise RuntimeError(f"dotnet ef database update {target} thất bại")


def recreate_db() -> None:
    conn = psycopg2.connect(ADMIN_DSN)
    conn.autocommit = True
    cur = conn.cursor()
    cur.execute(f'DROP DATABASE IF EXISTS "{DB_NAME}" WITH (FORCE)')
    cur.execute(f'CREATE DATABASE "{DB_NAME}"')
    conn.close()


def scalar(cur, sql, args=()):
    cur.execute(sql, args)
    return cur.fetchone()[0]


def test_migration_on_fresh_local_db() -> None:
    """DB local trống -> áp toàn bộ migration của main + TASK-44 -> Down về AddCareScheduler -> Up lại."""
    print("\n[0] test_migration_on_fresh_local_db")
    r = subprocess.run(["dotnet", "ef", "migrations", "list", "--project", "src/Lavitree.Infrastructure",
                        "--startup-project", "src/Lavitree.Api", "--no-build", "--no-connect"],
                       cwd=HERE, env=child_env(), capture_output=True, text=True, encoding="utf-8", errors="replace")
    ids = [ln.strip().split()[0] for ln in r.stdout.splitlines() if ln.strip()[:8].isdigit()]
    check("AddVisionInferenceLogs là migration MỚI NHẤT, sau AddCareScheduler",
          bool(ids) and ids[-1].endswith("_" + NEW_MIGRATION) and ids[-2].endswith("_" + PREV_MIGRATION), str(ids[-3:]))
    r = subprocess.run(["dotnet", "ef", "migrations", "has-pending-model-changes", "--project", "src/Lavitree.Infrastructure",
                        "--startup-project", "src/Lavitree.Api", "--no-build"],
                       cwd=HERE, env=child_env(), capture_output=True, text=True, encoding="utf-8", errors="replace")
    check("snapshot khớp model (không còn thay đổi chưa có migration)", r.returncode == 0, (r.stdout + r.stderr)[-400:])
    recreate_db()
    ef_update(NEW_MIGRATION)
    conn = psycopg2.connect(DB_DSN)
    cur = conn.cursor()
    tables = {t[0] for t in (cur.execute("SELECT table_name FROM information_schema.tables WHERE table_schema='public'") or cur.fetchall())}
    check("DB mới có đủ bảng care plan (TASK-39/49) lẫn bảng vision",
          {"CarePlans", "CarePlanRevisions", "CarePlanProposals", "CareSchedulePreferences", "CareScheduleBusyDates",
           "VisionInferenceLogs"} <= tables, str(sorted(tables)))
    hist = [x[0] for x in (cur.execute('SELECT "MigrationId" FROM "__EFMigrationsHistory" ORDER BY "MigrationId"') or cur.fetchall())]
    check("lịch sử migration đủ và TASK-44 đứng cuối", hist == ids, f"{len(hist)} vs {len(ids)}")
    conn.close()
    ef_update(PREV_MIGRATION)
    conn = psycopg2.connect(DB_DSN)
    cur = conn.cursor()
    check("Down trên DB mới: bảng log gỡ, bảng care scheduler còn",
          scalar(cur, "SELECT count(*) FROM information_schema.tables WHERE table_name='VisionInferenceLogs'") == 0
          and scalar(cur, "SELECT count(*) FROM information_schema.tables WHERE table_name='CareSchedulePreferences'") == 1)
    conn.close()
    ef_update(NEW_MIGRATION)
    conn = psycopg2.connect(DB_DSN)
    cur = conn.cursor()
    check("Up lại trên DB mới", scalar(cur, "SELECT count(*) FROM information_schema.tables WHERE table_name='VisionInferenceLogs'") == 1)
    conn.close()


def test_migration_applies_on_existing_local_db() -> None:
    print("\n[1] test_migration_applies_on_existing_local_db")
    recreate_db()
    ef_update(PREV_MIGRATION)
    conn = psycopg2.connect(DB_DSN)
    cur = conn.cursor()
    now = datetime.now(timezone.utc)
    uid, rid = str(uuid.uuid4()), str(uuid.uuid4())
    cur.execute('INSERT INTO "PlantCategories" ("Id","Name","CreatedAt","IsDeleted") VALUES (9001,%s,%s,false)', ("Cà chua", now))
    cur.execute('INSERT INTO "Diseases" ("Id","PlantId","ClassCode","CommonNameVi","PathogenType","Symptoms","Prevention",'
                '"SeverityLevel","CreatedAt","IsDeleted") VALUES (9001,9001,%s,%s,%s,%s,%s,2,%s,false)',
                ("Tomato___Late_blight", "Mốc sương", "Nấm", "-", "-", now))
    cur.execute('INSERT INTO "Users" ("Id","Email","PasswordHash","FullName","Role","CreatedAt","IsDeleted") '
                "VALUES (%s,'t44-mig@test.local','x','Mig','FARMER',%s,false)", (uid, now))
    cur.execute('INSERT INTO "DiagnosisRecords" ("Id","UserId","DiseaseId","OriginalImageUrl","Confidence","IsUncertain",'
                '"RequiresExpert","ExpertNotes","ExpertReviewedAt","CreatedAt","IsDeleted") '
                "VALUES (%s,%s,9001,'http://x/a.jpg',0.81,false,true,'đã duyệt trước TASK-44',%s,%s,false)", (rid, uid, now, now))
    # Dữ liệu của TASK-38/49 (migration của main) cũng phải còn nguyên
    pid = str(uuid.uuid4())
    cur.execute('INSERT INTO "CarePlans" ("Id","UserId","Title","Status","CreatedAt","IsDeleted") '
                "VALUES (%s,%s,'Vườn cà chua','ACTIVE',%s,false)", (pid, uid, now))
    cur.execute('INSERT INTO "CareSchedulePreferences" ("UserId","BusyWeekdays","MaxSpraysPerDay","UpdatedAt") '
                "VALUES (%s,65,2,%s)", (uid, now))
    conn.commit()
    conn.close()

    ef_update(NEW_MIGRATION)
    conn = psycopg2.connect(DB_DSN)
    cur = conn.cursor()
    cur.execute('SELECT "Confidence","ExpertNotes","ExpertVerdict","ExpertDiseaseId" FROM "DiagnosisRecords" WHERE "Id"=%s', (rid,))
    row = cur.fetchone()
    check("dữ liệu cũ còn nguyên, ExpertVerdict/ExpertDiseaseId = NULL",
          row is not None and abs(row[0] - 0.81) < 1e-6 and row[1] == "đã duyệt trước TASK-44" and row[2] is None and row[3] is None,
          str(row))
    check("kế hoạch chăm vườn và cài đặt lập lịch (TASK-38/49) còn nguyên",
          scalar(cur, 'SELECT "Title" FROM "CarePlans" WHERE "Id"=%s', (pid,)) == "Vườn cà chua"
          and scalar(cur, 'SELECT "MaxSpraysPerDay" FROM "CareSchedulePreferences" WHERE "UserId"=%s', (uid,)) == 2)
    check("bảng VisionInferenceLogs tồn tại",
          scalar(cur, "SELECT count(*) FROM information_schema.tables WHERE table_name='VisionInferenceLogs'") == 1)
    idx = {r[0] for r in (cur.execute("SELECT indexname FROM pg_indexes WHERE tablename='VisionInferenceLogs'") or cur.fetchall())}
    check("đủ 3 index theo phiếu", {"IX_VisionInferenceLogs_CreatedAt", "IX_VisionInferenceLogs_Outcome_CreatedAt",
                                    "IX_VisionInferenceLogs_DiagnosisRecordId"} <= idx, str(idx))
    try:
        cur.execute('UPDATE "DiagnosisRecords" SET "ExpertVerdict"=\'WRONG\' WHERE "Id"=%s', (rid,))
        conn.commit()
        check("CHECK constraint chặn ExpertVerdict lạ", False)
    except psycopg2.Error:
        conn.rollback()
        check("CHECK constraint chặn ExpertVerdict lạ", True)
    conn.close()

    ef_update(PREV_MIGRATION)  # Down
    conn = psycopg2.connect(DB_DSN)
    cur = conn.cursor()
    check("Down: bảng log bị gỡ, hồ sơ cũ vẫn còn",
          scalar(cur, "SELECT count(*) FROM information_schema.tables WHERE table_name='VisionInferenceLogs'") == 0
          and scalar(cur, 'SELECT count(*) FROM "DiagnosisRecords" WHERE "Id"=%s', (rid,)) == 1)
    conn.close()
    ef_update(NEW_MIGRATION)  # Up lại
    conn = psycopg2.connect(DB_DSN)
    cur = conn.cursor()
    check("Up lại thành công", scalar(cur, 'SELECT count(*) FROM "__EFMigrationsHistory" WHERE "MigrationId" LIKE %s',
                                     (f"%_{NEW_MIGRATION}",)) == 1)
    conn.close()


def test_retention_cleanup_deletes_old_rows_only() -> None:
    print("\n[2] test_retention_cleanup_deletes_old_rows_only")
    conn = psycopg2.connect(DB_DSN)
    cur = conn.cursor()
    cur.execute('DELETE FROM "VisionInferenceLogs"')
    # 12.003 dòng 100 ngày trước, 2 dòng 89 ngày trước, 3 dòng hôm qua
    cur.execute('INSERT INTO "VisionInferenceLogs" ("Id","CreatedAt","Outcome","TotalMs","ErrorCode") '
                "SELECT gen_random_uuid(), now() - interval '100 days' - (g || ' seconds')::interval, 'CONFIDENT', 100, 'old' "
                "FROM generate_series(1, 12003) g")
    for days, n, tag in ((89, 2, "keep89"), (1, 3, "keep1")):
        for _ in range(n):
            cur.execute('INSERT INTO "VisionInferenceLogs" ("Id","CreatedAt","Outcome","TotalMs","ErrorCode") '
                        "VALUES (gen_random_uuid(), now() - %s * interval '1 day', 'OOD', 50, %s)", (days, tag))
    conn.commit()

    dll = os.path.join(HERE, "src", "Lavitree.Api", "bin", "Debug", "net8.0", "Lavitree.Api.dll")
    env = child_env(VISION_LOG_RETENTION_INITIAL_DELAY_SECONDS=2, ASPNETCORE_URLS=f"http://127.0.0.1:{CORE_PORT}",
                    ASPNETCORE_ENVIRONMENT="Development")
    env["Logging__LogLevel__Microsoft.EntityFrameworkCore"] = "Warning"
    proc = subprocess.Popen(["dotnet", dll], cwd=os.path.dirname(dll), env=env, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
    line_found = None
    deadline = time.time() + 120
    try:
        for line in proc.stdout:
            if "[VisionLogRetention]" in line:
                line_found = line.strip()
                break
            if time.time() > deadline:
                break
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            proc.kill()
    print(f"    log Core: {line_found}")
    check("BackgroundService ghi log số dòng đã xóa", line_found is not None and " 12003 " in line_found, str(line_found))
    cur.execute('SELECT "ErrorCode", count(*) FROM "VisionInferenceLogs" GROUP BY 1')
    left = dict(cur.fetchall())
    check("chỉ dòng > 90 ngày bị xóa (còn 2 dòng 89 ngày, 3 dòng hôm qua)", left == {"keep89": 2, "keep1": 3}, str(left))
    conn.close()


def main() -> int:
    try:
        test_migration_on_fresh_local_db()
        test_migration_applies_on_existing_local_db()
        test_retention_cleanup_deletes_old_rows_only()
    finally:
        try:
            conn = psycopg2.connect(ADMIN_DSN)
            conn.autocommit = True
            conn.cursor().execute(f'DROP DATABASE IF EXISTS "{DB_NAME}" WITH (FORCE)')
            conn.close()
        except Exception as exc:  # noqa: BLE001
            print(f"Không xóa được DB thử {DB_NAME}: {exc}")
    print(f"\nKẾT QUẢ TASK-44 (migration + retention): {passed} passed, {failed} failed")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
