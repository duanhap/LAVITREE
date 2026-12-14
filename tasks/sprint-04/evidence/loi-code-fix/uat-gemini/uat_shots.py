"""UAT Gemini P1-5/6/7: ảnh trạng thái chờ, khung cảnh báo ⛔, thẻ thuốc khi mở 3 khung (1366)."""
import os, sys, time
K = r'D:/PTIT Do An/ai-agent-task/kiem-thu-local'; sys.path.insert(0, K); os.chdir(K)
import ui
from playwright.sync_api import sync_playwright
sys.stdout.reconfigure(encoding='utf-8')
OUT = r'D:/PTIT Do An/LAVITREE-fix-plan/tasks/sprint-04/evidence/loi-code-fix/uat-gemini/'


def send(g, text, shot_prefix):
    box = g.get_by_label('Câu hỏi cho Lavi'); box.fill(text); box.press('Enter')
    seen, t0 = [], time.time()
    status = g.locator('[role=status]').filter(has_text='…').last
    while time.time() - t0 < 150:
        try:
            if status.count():
                t = status.inner_text(timeout=300).strip()
                if t and t not in seen:
                    seen.append(t)
                    if len(seen) <= 3:
                        g.screenshot(path=OUT + f'{shot_prefix}-cho-{len(seen)}.png')
            elif seen:
                break
        except Exception:
            pass
        g.wait_for_timeout(120)
    g.wait_for_timeout(2000)
    print('trạng thái chờ đã thấy:', seen)
    return seen


with sync_playwright() as p:
    b = p.chromium.launch(channel='msedge')
    c, g = ui.ctx(b, 'farmer', 1366, 900)
    g.add_init_script("localStorage.setItem('lavitree_care_plan_panel_open','true')")
    g.goto(ui.W + '/chat'); g.wait_for_timeout(2500)
    new = g.get_by_label('Tạo cuộc trò chuyện mới')
    if new.count(): new.first.click(); g.wait_for_timeout(800)
    hist = g.locator('[title="Mở lịch sử trò chuyện"]')
    if hist.count() and hist.first.is_visible(): hist.first.click(); g.wait_for_timeout(600)
    seen1 = send(g, 'cà chua bị mốc sương, còn 2 ngày thu hoạch phun Ridomil Gold kịp không', '01')
    callout = g.get_by_test_id('safety-callout').last
    if callout.count():
        callout.scroll_into_view_if_needed(); g.wait_for_timeout(400)
        g.screenshot(path=OUT + '02-khung-canh-bao-1366.png')
        print('khung cảnh báo:', callout.inner_text()[:300].replace('\n', ' | '))
    else:
        print('KHÔNG thấy khung cảnh báo')
    g.wait_for_timeout(65000)  # giới hạn Gemini miễn phí
    send(g, 'lô cà chua mới còn hơn 2 tuần thu hoạch bị mốc sương dùng thuốc gì', '03')
    cards = g.get_by_text('Sản phẩm điều trị gợi ý').last
    if cards.count():
        cards.scroll_into_view_if_needed(); g.mouse.wheel(0, 250); g.wait_for_timeout(600)
        g.screenshot(path=OUT + '04-the-thuoc-3-khung-1366.png')
        names = g.locator('h4[title]').all_inner_texts()
        print('thẻ thuốc:', names)
        boxes = [h.bounding_box() for h in g.locator('h4[title]').all()]
        print('cột (x):', sorted({round(bx['x']) for bx in boxes if bx}))
        clamp = g.locator('h4[title]').evaluate_all('els => els.map(e => [e.scrollHeight > e.clientHeight + 1, e.innerText])')
        print('tên bị cắt:', [t for cut, t in clamp if cut])
        btn = g.get_by_text('Chi tiết', exact=False).all()
        print('nút Chi tiết y:', sorted({round(x.bounding_box()['y']) for x in btn if x.bounding_box()}))
    else:
        print('KHÔNG có thẻ thuốc')
    c.close(); b.close()
