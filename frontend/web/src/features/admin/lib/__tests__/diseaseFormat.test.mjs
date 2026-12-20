import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultTopic, mainTopic, topicChange } from '../disease-format.ts';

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
