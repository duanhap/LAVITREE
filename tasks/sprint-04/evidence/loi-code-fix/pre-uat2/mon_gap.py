"""Biểu đồ độ trễ / TTFT: nét đứt mờ nối khung trống, tooltip vẫn đúng."""
import os, sys
K = r'D:/PTIT Do An/ai-agent-task/kiem-thu-local'; sys.path.insert(0, K); os.chdir(K)
import ui
from playwright.sync_api import sync_playwright
sys.stdout.reconfigure(encoding='utf-8')
OUT = r'D:/PTIT Do An/LAVITREE-fix-plan/tasks/sprint-04/evidence/loi-code-fix/pre-uat2/'
with sync_playwright() as p:
    b = p.chromium.launch(channel='msedge'); c, g = ui.ctx(b, 'admin', 1440, 1000)
    g.goto(ui.W + '/admin/observability?service=agent&tab=monitor&hours=24'); g.wait_for_timeout(5000)
    card = g.get_by_text('Độ trễ', exact=True).first
    card.scroll_into_view_if_needed(); g.wait_for_timeout(800)
    sub = g.get_by_text('P50 / P95 / P99', exact=False).first
    print('phụ đề độ trễ:', sub.inner_text() if sub.count() else '-')
    t = g.get_by_text('P50 / P95, không tính', exact=False).first
    print('phụ đề TTFT:', t.inner_text() if t.count() else '-')
    dashed = g.locator('path.recharts-curve[stroke-dasharray="4 4"]').count()
    solid = g.locator('path.recharts-line-curve:not([stroke-dasharray])').count()
    print('đường nét đứt mờ:', dashed, '| đường liền:', solid)
    g.screenshot(path=OUT + 'mon-do-tre-ttft-1440.png', full_page=False)
    # Rê chuột lên biểu đồ độ trễ ở nhiều vị trí, xem tooltip có hiện
    svg = g.locator('svg.recharts-surface').nth(1)
    bb = svg.bounding_box(); shown = []
    for fx in (0.15, 0.35, 0.55, 0.75, 0.95):
        g.mouse.move(bb['x'] + bb['width'] * fx, bb['y'] + bb['height'] * 0.5); g.wait_for_timeout(300)
        tip = g.locator('.recharts-tooltip-wrapper').nth(1)
        shown.append(tip.inner_text().replace('\n', ' ')[:80] if tip.count() and tip.is_visible() else '(không)')
    print('tooltip:', shown)
    g.screenshot(path=OUT + 'mon-tooltip-1440.png')
    c.close(); b.close()
