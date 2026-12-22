import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultTopic, mainTopic, paragraphTopic, topicChange } from '../disease-format.ts';

const SCORCH = 'Strawberry___Leaf_scorch';
const HEALTHY = 'Strawberry___healthy';

test('chuyên mục chính là bệnh, không phải kỹ thuật canh tác', () => {
  assert.equal(mainTopic([HEALTHY, SCORCH]), SCORCH);
  assert.equal(mainTopic([HEALTHY]), HEALTHY);
  assert.equal(mainTopic([]), '');
});

test('đổi chuyên mục thì lưu được, nhiều chuyên mục thì gán ở từng đoạn', () => {
  assert.equal(topicChange([SCORCH], [SCORCH]), 'none');
  assert.equal(topicChange([SCORCH, HEALTHY], [HEALTHY, SCORCH]), 'none');
  assert.equal(topicChange([SCORCH], [HEALTHY]), 'replace');
  assert.equal(topicChange([SCORCH, HEALTHY], [SCORCH]), 'replace');
  assert.equal(topicChange([SCORCH], [SCORCH, HEALTHY]), 'per-paragraph');
  assert.equal(topicChange([SCORCH], []), 'none');
});

test('đoạn mới: bệnh Admin chọn thắng, AI chỉ bù khi bài chưa có bệnh', () => {
  assert.equal(defaultTopic('', [HEALTHY, SCORCH]), SCORCH); // Gemini lỗi
  assert.equal(defaultTopic(HEALTHY, [SCORCH]), SCORCH);
  assert.equal(defaultTopic(SCORCH, [HEALTHY]), SCORCH);
  assert.equal(defaultTopic(SCORCH, []), SCORCH);
  assert.equal(defaultTopic('', [HEALTHY]), HEALTHY);
});

test('bài nhiều bệnh: mỗi đoạn theo bệnh AI nhận ra ở đoạn đó, khác cây thì theo bài', () => {
  const MOSAIC = 'Tomato___Tomato_mosaic_virus';
  const BLIGHT = 'Tomato___Late_blight';
  assert.equal(paragraphTopic(BLIGHT, MOSAIC), BLIGHT);
  assert.equal(paragraphTopic(null, MOSAIC), MOSAIC);
  assert.equal(paragraphTopic(SCORCH, MOSAIC), MOSAIC);
  assert.equal(paragraphTopic('Tomato___healthy', MOSAIC), MOSAIC);
  assert.equal(paragraphTopic(BLIGHT, ''), BLIGHT);
});
