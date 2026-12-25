import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPERT_EMPTY_TEXT,
  accuracyView,
  expertWindowLabel,
  classShiftTone,
  confusionLink,
  driftView,
  formatConfidence,
  formatDeltaPoints,
  formatRate,
  formatSignedConfidence,
  healthView,
  shortClassName,
  catalogMatch,
} from '../visionUtils.ts';

const ACC = (o) => ({ reviewed: 0, correct: 0, incorrect: 0, inconclusive: 0, accuracy_pct: null, low_sample: true, min_sample: 10, per_class: [], confusions: [], ...o });

test('formatRate: số nguyên, 1 chữ số thập phân kiểu VN, null', () => {
  assert.equal(formatRate(12), '12%');
  assert.equal(formatRate(9.0909), '9,1%');
  assert.equal(formatRate(0), '0%');
  assert.equal(formatRate(99.96), '100%');
  assert.equal(formatRate(null), '—');
  assert.equal(formatRate(undefined), '—');
  assert.equal(formatRate(Number.NaN), '—');
});

test('formatConfidence / formatSignedConfidence / formatDeltaPoints', () => {
  assert.equal(formatConfidence(0.9462), '0,95');
  assert.equal(formatConfidence(null), '—');
  assert.equal(formatSignedConfidence(-0.1234), '−0,12');
  assert.equal(formatSignedConfidence(0.03), '+0,03');
  assert.equal(formatSignedConfidence(0.001), '0,00');
  assert.equal(formatDeltaPoints(6.25), '+6,3 đ%');
  assert.equal(formatDeltaPoints(-4), '−4 đ%');
  assert.equal(formatDeltaPoints(null), '—');
});

test('accuracyView: chưa có ca → trạng thái rỗng kèm hướng dẫn', () => {
  const v = accuracyView(ACC({}));
  assert.equal(v.empty, true);
  assert.equal(v.value, '—');
  assert.equal(v.note, EXPERT_EMPTY_TEXT);
  assert.equal(accuracyView(undefined).empty, true);
});

test('accuracyView: mẫu ít vẫn hiện số nhưng cảnh báo, không tô màu', () => {
  const v = accuracyView(ACC({ reviewed: 4, correct: 3, incorrect: 1, accuracy_pct: 75, low_sample: true }));
  assert.equal(v.value, '75%');
  assert.equal(v.lowSample, true);
  assert.equal(v.tone, 'default');
  assert.match(v.note, /Mẫu ít \(4 < 10 ca\)/);
  assert.equal(v.sub, '4 ca đã duyệt');
});

test('accuracyView: đủ mẫu thì tô tốt/xấu theo ngưỡng 70%, ghi số ca chưa kết luận', () => {
  const good = accuracyView(ACC({ reviewed: 70, correct: 52, incorrect: 13, inconclusive: 5, accuracy_pct: 80, low_sample: false }));
  assert.equal(good.tone, 'good');
  assert.equal(good.note, null);
  assert.equal(good.sub, '70 ca đã duyệt · 5 chưa kết luận');
  const bad = accuracyView(ACC({ reviewed: 30, correct: 18, incorrect: 12, accuracy_pct: 60, low_sample: false }));
  assert.equal(bad.tone, 'bad');
  assert.equal(bad.value, '60%');
});

test('accuracyView: đủ ca nhưng tất cả "chưa kết luận" → không có tỷ lệ', () => {
  const v = accuracyView(ACC({ reviewed: 12, inconclusive: 12, accuracy_pct: null, low_sample: false }));
  assert.equal(v.value, '—');
  assert.match(v.note, /chưa kết luận/);
});

test('healthView: đã nạp / chưa nạp / không trả lời / OOD tắt', () => {
  const base = { reachable: true, model_loaded: true, model_version: 'sha256:abc', ood_threshold: -2.5, num_classes: 38, latency_ms: 3, checked_at: '' };
  assert.deepEqual(healthView(base), { state: 'ok', label: 'Model đã nạp', modelVersion: 'sha256:abc', oodThreshold: '-2,50', numClasses: '38' });
  assert.equal(healthView({ ...base, model_loaded: false }).state, 'not_loaded');
  assert.equal(healthView({ ...base, reachable: false, model_loaded: null }).state, 'down');
  assert.equal(healthView({ ...base, ood_threshold: null }).oodThreshold, 'Đang tắt');
  assert.equal(healthView(undefined).state, 'unknown');
});

test('classShiftTone: tăng/giảm ≥ 5 điểm %, lớp mới, ổn định', () => {
  assert.equal(classShiftTone({ pct: 20, baseline_pct: 10, baseline_count: 40 }), 'up');
  assert.equal(classShiftTone({ pct: 3, baseline_pct: 12, baseline_count: 40 }), 'down');
  assert.equal(classShiftTone({ pct: 11, baseline_pct: 9, baseline_count: 40 }), 'flat');
  assert.equal(classShiftTone({ pct: 8, baseline_pct: null, baseline_count: 0 }), 'new');
  assert.equal(classShiftTone({ pct: 1, baseline_pct: null, baseline_count: 0 }), 'flat');
});

test('driftView: thiếu dữ liệu và có drift', () => {
  assert.equal(driftView({ min_samples: 20, delta: null }).ready, false);
  assert.match(driftView(null).headline, /cần ≥ 20 lượt/);
  const v = driftView({ min_samples: 20, week_requests: 900, week_median_confidence: 0.74, baseline_median_confidence: 0.86, delta: -0.12 });
  assert.equal(v.ready, true);
  assert.equal(v.tone, 'bad');
  assert.match(v.headline, /0,74 so với 0,86.*−0,12/);
});

test('confusionLink: mã hoá query lọc Ca chuyên gia', () => {
  assert.equal(
    confusionLink({ predicted_class_code: 'Tomato___Late_blight', expert_disease_id: 7 }),
    '/admin/escalations?predicted_class=Tomato___Late_blight&expert_disease_id=7',
  );
});

test('shortClassName: bỏ phần tiếng Anh trong ngoặc, dự phòng theo mã lớp', () => {
  assert.equal(shortClassName('Bệnh mốc sương (Late blight)', 'x'), 'Bệnh mốc sương');
  assert.equal(shortClassName(null, 'Tomato___Late_blight'), 'Tomato: Late blight');
});

import { normalizeVi, searchDiseases } from '../visionUtils.ts';

const DISEASES = [
  { id: 1, classCode: 'Tomato___Late_blight', plantName: 'Cà chua', commonNameVi: 'Bệnh mốc sương (Late blight)' },
  { id: 2, classCode: 'Tomato___Early_blight', plantName: 'Cà chua', commonNameVi: 'Bệnh đốm vòng (Early blight)' },
  { id: 3, classCode: 'Potato___Late_blight', plantName: 'Khoai tây', commonNameVi: 'Bệnh mốc sương khoai tây' },
];

test('normalizeVi: bỏ dấu, đ → d, viết thường', () => {
  assert.equal(normalizeVi('  Bệnh Đốm lá '), 'benh dom la');
});

test('searchDiseases: tìm không dấu theo nhiều từ, loại bệnh model đã đoán', () => {
  assert.deepEqual(searchDiseases(DISEASES, 'moc suong').map((d) => d.id), [1, 3]);
  assert.deepEqual(searchDiseases(DISEASES, 'mốc sương cà chua').map((d) => d.id), [1]);
  assert.deepEqual(searchDiseases(DISEASES, 'dom').map((d) => d.id), [2]);
  assert.deepEqual(searchDiseases(DISEASES, 'moc suong', 'Tomato___Late_blight').map((d) => d.id), [3]);
  assert.equal(searchDiseases(DISEASES, '').length, 3);
  assert.equal(searchDiseases(DISEASES, '', undefined, 2).length, 2);
});

import { classLabels, truncateLabel } from '../visionUtils.ts';

test('classLabels: tên trùng thì thêm tên cây (bỏ ngoặc), tên riêng giữ nguyên', () => {
  assert.deepEqual(
    classLabels([
      { name: 'Cây khỏe mạnh', plant: 'Táo (Apple)' },
      { name: 'Bệnh mốc sương', plant: 'Cà chua' },
      { name: 'Cây khỏe mạnh', plant: 'Nho (Grape)' },
    ]),
    ['Cây khỏe mạnh · Táo', 'Bệnh mốc sương', 'Cây khỏe mạnh · Nho'],
  );
});

test('truncateLabel', () => {
  assert.equal(truncateLabel('Bệnh gỉ sắt ngô', 20), 'Bệnh gỉ sắt ngô');
  assert.equal(truncateLabel('Bệnh đốm mắt chim / Target spot', 13), 'Bệnh đốm mắt…');
});

test('expertWindowLabel: nhãn cửa sổ độ chính xác dùng chung cho thẻ KPI và biểu đồ', () => {
  assert.equal(expertWindowLabel({ window_hours: 720 }), '30 ngày');
  assert.equal(expertWindowLabel({ window_hours: 2160 }), '90 ngày');
  assert.equal(expertWindowLabel({ window_hours: 30 }), '30 giờ');
  assert.equal(expertWindowLabel(undefined), '30 ngày');
});

test('catalogMatch: nhận ra bệnh tự nhập đã có trong danh mục', () => {
  const list = [
    { id: 1, commonNameVi: 'Bệnh thối đen trên nho', plantName: 'Nho', classCode: 'Grape___Black_rot' },
    { id: 2, commonNameVi: 'Bệnh mốc sương (Late blight)', plantName: 'Cà chua', classCode: 'Tomato___Late_blight' },
  ];
  assert.equal(catalogMatch(list, { plant: 'nho', disease: 'thoi den' })?.id, 1);
  assert.equal(catalogMatch(list, { plant: 'Cà chua', disease: 'Bệnh mốc sương' })?.id, 2);
  assert.equal(catalogMatch(list, { plant: 'Khoai tây', disease: 'Bệnh mốc sương' }), null);
  assert.equal(catalogMatch(list, { plant: 'Bưởi', disease: 'Bệnh ghẻ sẹo' }), null);
  assert.equal(catalogMatch(list, { plant: '', disease: 'thối đen' }), null);
});
