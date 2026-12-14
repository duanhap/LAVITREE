"""fix/pre-uat2: kiểm tra giao diện local: khách hết lượt (15), huy hiệu chuyên gia (06), nút chọn nhanh ngày (P2)."""
import json, os, sys, time, urllib.request, urllib.error
K = r'D:/PTIT Do An/ai-agent-task/kiem-thu-local'; sys.path.insert(0, K); os.chdir(K)
import ui
from playwright.sync_api import sync_playwright
sys.stdout.reconfigure(encoding='utf-8')
OUT = r'D:/PTIT Do An/LAVITREE-fix-plan/tasks/sprint-04/evidence/loi-code-fix/pre-uat2/'
os.makedirs(OUT, exist_ok=True)

# 1. Khách hỏi tới khi hết lượt (bộ đếm khởi động lại cùng agent)
code, hdr, n = None, None, 0
while n < 8:
    n += 1
    req = urllib.request.Request('http://localhost:3000/api/v1/agent/chat',
                                 json.dumps({'message': 'xin chào Lavi'}).encode(), {'Content-Type': 'application/json'}, method='POST')
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            r.read(); code = r.status
    except urllib.error.HTTPError as e:
        code, hdr = e.code, e.headers.get('X-Lavi-Quota')
        body = e.read().decode('utf-8', 'replace')
        if code == 429 and hdr: break
        if code == 429: time.sleep(7); continue
    time.sleep(5)
print('khách: lần', n, 'mã', code, 'X-Lavi-Quota =', hdr)

with sync_playwright() as p:
    b = p.chromium.launch(channel='msedge')
    # Khách: khung chat ghi đúng câu và có nút Đăng nhập
    c = b.new_context(viewport={'width': 390, 'height': 844}, locale='vi-VN'); g = c.new_page()
    g.goto(ui.W + '/chat'); g.wait_for_timeout(2500)
    box = g.get_by_label('Câu hỏi cho Lavi'); box.fill('lá cà chua bị đốm nâu'); box.press('Enter')
    g.wait_for_timeout(3500)
    q = g.get_by_test_id('quota-login')
    print('khách: nút đăng nhập', q.count(), '| có "sự cố kết nối":', g.get_by_text('sự cố kết nối').count())
    g.screenshot(path=OUT + '15-khach-het-luot-390.png')
    c.close()
    # Nông dân: huy hiệu chuyên gia và nút chọn nhanh ngày
    c, g = ui.ctx(b, 'farmer', 1366, 900)
    g.add_init_script("if (!sessionStorage.getItem('dbg_once')) { sessionStorage.setItem('dbg_once','1'); for (const k of Object.keys(localStorage)) if (k.startsWith('lavitree_expert_seen_')) localStorage.removeItem(k) }")
    g.goto(ui.W + '/'); g.wait_for_timeout(3000)
    badge = g.locator('[aria-label$="phản hồi mới của chuyên gia"]')
    print('huy hiệu:', badge.count(), badge.first.inner_text() if badge.count() else '')
    g.screenshot(path=OUT + '06-huy-hieu-1366.png', clip={'x': 900, 'y': 0, 'width': 466, 'height': 90})
    g.goto(ui.W + '/history'); g.wait_for_timeout(3000)
    print('thẻ mới:', g.get_by_text('Chuyên gia vừa trả lời').count())
    g.screenshot(path=OUT + '06-lich-su-1366.png')
    card = g.get_by_text('Chuyên gia vừa trả lời').first
    if card.count():
        card.click(); g.wait_for_timeout(2500); g.screenshot(path=OUT + '13-3-chi-tiet-chuyen-gia-sua-1366.png'); g.keyboard.press('Escape')
    g.goto(ui.W + '/'); g.wait_for_timeout(2500)
    print('huy hiệu sau khi xem:', g.locator('[aria-label$="phản hồi mới của chuyên gia"]').count())
    c.close()
    c, g = ui.ctx(b, 'farmer', 1366, 900)
    g.add_init_script("localStorage.setItem('lavitree_care_plan_panel_open','true')")
    g.goto(ui.W + '/chat'); g.wait_for_timeout(2500)
    tab = g.locator('role=tab[name="Vườn của tôi"] >> visible=true')
    if tab.count(): tab.first.click(); g.wait_for_timeout(800)
    pick = g.get_by_role('button', name='1 tháng nữa')
    print('nút chọn nhanh:', pick.count())
    if pick.count():
        pick.first.click(); g.wait_for_timeout(500)
        print(g.get_by_text('Hái ngày').first.inner_text())
        pick.first.scroll_into_view_if_needed()
    g.screenshot(path=OUT + 'P2-chon-nhanh-ngay-1366.png')
    c.close(); b.close()
