"""UAT Gemini 14/12: phát lại 4 lượt với Gemini thật (stack local), 2 lần. Không in khóa."""
import json, os, re, sys, time, uuid, urllib.request, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
K = r'D:/PTIT Do An/ai-agent-task/kiem-thu-local'; sys.path.insert(0, K); os.chdir(K)
import prep
_s, _f = prep.login('nongdan59@lavitree.test', prep.env['FARMER_PASSWORD']); T = _f['token']
OUT = r'D:/PTIT Do An/LAVITREE-fix-plan/tasks/sprint-04/evidence/loi-code-fix/uat-gemini/phat-lai-model-that.md'
os.makedirs(os.path.dirname(OUT), exist_ok=True)
TURNS = [
    'lá cà chua đốm nâu, mốc trắng mặt dưới',
    'còn 2 ngày thu hoạch phun Ridomil Gold kịp không',
    'vậy giờ tôi nên làm gì để cứu cây?',
    'lô cà chua mới còn hơn 2 tuần thu hoạch bị mốc sương dùng thuốc gì',
]


def chat(msg, conv):
    body = {'message': msg, 'conversation_id': conv}
    req = urllib.request.Request('http://localhost:3000/api/v1/agent/chat', json.dumps(body).encode(),
                                 {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + T}, method='POST')
    t0 = time.time()
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, timeout=240) as r:
                raw = r.read().decode('utf-8', 'replace')
            break
        except urllib.error.HTTPError as e:
            if e.code != 429 or attempt == 5: raise
            print('429, chờ', 20 * (attempt + 1), 'giây'); time.sleep(20 * (attempt + 1))
    events, name = [], None
    for line in raw.splitlines():
        if line.startswith('event:'):
            name = line[6:].strip()
        elif line.startswith('data:'):
            try: events.append((name, json.loads(line[5:])))
            except ValueError: pass
    fin = [d for n, d in events if isinstance(d, dict) and 'answer' in d]
    final = fin[-1] if fin else {}
    deltas, buf = [], ''
    for n, d in events:
        if n == 'answer_reset': buf = ''
        elif n == 'delta' and isinstance(d, dict): buf += d.get('token', '')
    actions = [f"{d.get('tool')}({(d.get('params') or {}).get('disease_code', '')})" for n, d in events if n == 'action' and isinstance(d, dict)]
    return final, buf, actions, time.time() - t0


lines = [f'# UAT Gemini 14/12: phát lại 4 lượt với Gemini thật (stack local, {time.strftime("%d/%m/%Y %H:%M")})', '',
         'Giữa các lượt chờ 70 giây vì khóa Gemini miễn phí giới hạn 15 lượt gọi/phút. Cơ sở dữ liệu local chưa có ảnh mẫu đã duyệt nên mục ảnh mẫu luôn trống (P0-1 kiểm bằng unit test). Nông dân thử nongdan59 (nhiều kế hoạch nên không tự gắn kế hoạch nào), không chọn kế hoạch, cùng một cuộc trò chuyện cho 4 lượt; chạy 2 lần với 2 cuộc trò chuyện mới.', '']
for run in (1, 2):
    conv = f'conv-uat-{uuid.uuid4().hex[:8]}'
    lines += [f'## Lần {run}', '']
    for i, q in enumerate(TURNS, 1):
        if run > 1 or i > 1: time.sleep(70)  # Gemini miễn phí: 15 lượt gọi/phút
        final, streamed, actions, dt = chat(q, conv)
        ans = final.get('answer', '')
        body = ans.split('⛔ NGUY CƠ TỒN DƯ', 1)[0]
        imgs = [(im.get('caption') or '') for im in final.get('reference_images') or []]
        prods = [p.get('product_name') for p in final.get('suggested_products') or []]
        flags = {
            'ngoại tuyến': bool(final.get('is_offline_fallback')),
            'Score 250EC': 'Score' in ans or any('Score' in (p or '') for p in prods),
            'Ridomil ở phần thân': 'Ridomil' in body,
            'dòng trơ số thứ tự': bool(re.search(r'^\s*(?:\d+[.)]|[-*•])?\s*(?:\*\*)?\s*$', body.strip(), re.M) and any(
                re.fullmatch(r'\s*(?:\d+[.)]|[-*•])\s*(?:\*\*)?\s*', l) for l in body.splitlines())),
            'chữ stream = chữ cuối': streamed.strip() == ans.strip(),
        }
        print(f'lần {run} lượt {i} ({dt:.0f}s) {flags} ảnh={imgs} thuốc={prods}')
        lines += [f'### Lượt {i} ({dt:.0f} giây)', '', f'Hỏi: {q}', '',
                  f'- Các bước: {", ".join(a or "?" for a in actions) or "không"}',
                  f'- Ảnh mẫu: {imgs or "không"}', f'- Thẻ thuốc: {prods or "không"}', f'- Dấu hiệu: {flags}', '',
                  '```', ans.strip(), '```', '']
open(OUT, 'w', encoding='utf-8').write('\n'.join(lines))
print('ghi', OUT)
