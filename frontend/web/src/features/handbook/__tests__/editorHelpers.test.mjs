import test from 'node:test';
import assert from 'node:assert/strict';
import { relatedPassages } from '../relatedPassages.ts';
import { buildAiPrompt, parseAiDraft } from '../aiDraft.ts';

const ARTICLE = `## 2. Triệu chứng
- Lá non xuất hiện đốm xanh ô liu như nhung ở mặt dưới.
- Quả bị sẹo đen sần sùi và nứt khi lớn. Cây rụng lá sớm.
## 3. Điều kiện
Nấm qua đông trong lá rụng và phát tán nhờ mưa xuân.`;

test('chỉ đúng câu có thể lấy từ đoạn bị bỏ duyệt', () => {
  const gone = 'Triệu chứng trên quả: quả bị sẹo đen sần sùi và nứt khi lớn, mất giá bán.';
  const [hit, ...rest] = relatedPassages(ARTICLE, gone, []);
  assert.equal(hit.text, '- Quả bị sẹo đen sần sùi và nứt khi lớn.');
  assert.equal(ARTICLE.slice(hit.start, hit.start + hit.text.length), hit.text);
  assert.equal(rest.length, 0);
});

test('câu vẫn còn đoạn đã duyệt khác chứng minh thì không báo', () => {
  const text = 'Nấm qua đông trong lá rụng và phát tán nhờ mưa xuân.';
  assert.equal(relatedPassages(ARTICLE, text, []).length, 1);
  assert.equal(relatedPassages(ARTICLE, text, [text]).length, 0);
  assert.deepEqual(relatedPassages('', text, []), []);
});

test('đọc kết quả AI: JSON trong khối mã, Markdown thuần, chữ thường', () => {
  const json = '```json\n{"title":"Bệnh vảy táo (Apple___Apple_scab)","content_markdown":"## 1. A\\n\\n- b","faq":[{"q":"Hỏi?","a":"Đáp"}]}\n```';
  const d = parseAiDraft(json, 'Apple___Apple_scab');
  assert.equal(d.title, 'Bệnh vảy táo');
  assert.equal(d.content, '## 1. A\n\n- b');
  assert.deepEqual(d.faq, [{ question: 'Hỏi?', answer: 'Đáp' }]);
  assert.equal(parseAiDraft('## 1. Giới thiệu\nNội dung', 'X').content, '## 1. Giới thiệu\nNội dung');
  assert.equal(parseAiDraft('xin chào', 'X'), null);
});

test('câu lệnh AI có kèm đoạn đã duyệt', () => {
  const p = buildAiPrompt([{ id: '1', sourceTitle: 'Bài A', sourceUrl: '', unitType: 'SYMPTOMS', evidenceText: 'Đốm nâu', organization: '' }], 'Bệnh vảy táo', 'Táo');
  assert.match(p, /Đốm nâu/);
  assert.match(p, /trên cây Táo/);
});
