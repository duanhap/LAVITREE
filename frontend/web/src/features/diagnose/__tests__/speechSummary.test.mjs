import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDiagnosisSpeech, spokenConfidence, stripEnglishAside } from '../speechSummary.ts';

const base = {
  success: true,
  is_ood: false,
  is_uncertain: false,
  result: {
    plant_name: 'Cà chua',
    disease_name: 'Bệnh mốc sương',
    class_code: 'Tomato___Late_blight',
    confidence: 0.873,
    severity_level: 'Nặng',
    is_uncertain: false,
    top3: [],
  },
  treatment_guidelines: [
    { step_order: 2, action_title: 'Phun thuốc', instructions: 'Phun đều hai mặt lá.' },
    { step_order: 1, action_title: 'Cắt bỏ lá bệnh', instructions: 'Ngắt lá bị đốm, đem đốt. Không vứt ra ruộng.' },
  ],
  recommended_products: [
    { id: 1, name: 'Ridomil Gold', active_ingredient: 'x', price: 1, unit: 'gói', phi_days: 7 },
    { id: 2, name: 'Trichoderma', active_ingredient: 'y', price: 1, unit: 'gói', phi_days: 0 },
  ],
  verified_sources: [],
};

test('độ tin cậy đọc thành số tròn, không nói 100', () => {
  assert.equal(spokenConfidence(0.873), 'khoảng 87 phần trăm');
  assert.equal(spokenConfidence(0.9996), 'trên 99 phần trăm');
  assert.equal(spokenConfidence(55), 'khoảng 55 phần trăm');
  assert.equal(spokenConfidence(null), null);
});

test('bệnh rõ: tên bệnh, độ chắc, bước đầu tiên, thời gian cách ly', () => {
  const text = buildDiagnosisSpeech(base, null);
  const lines = text.split('\n');
  assert.equal(lines[0], 'Cây Cà chua: Lavi đoán là Bệnh mốc sương.');
  assert.match(lines[1], /khoảng 87 phần trăm/);
  assert.equal(lines[2], 'Việc cần làm ngay: Cắt bỏ lá bệnh. Ngắt lá bị đốm, đem đốt.');
  assert.equal(lines[3], 'Nếu dùng Ridomil Gold: phun xong phải chờ đủ 7 ngày mới được hái.');
  assert.equal(lines.length, 4, 'thuốc cách ly 0 ngày thì không đọc');
});

test('chưa chắc: khuyên chụp lại, không đọc thuốc', () => {
  const text = buildDiagnosisSpeech({ ...base, is_uncertain: true }, null);
  assert.match(text, /chưa chắc chắn, chỉ khoảng 87 phần trăm/);
  assert.match(text, /chụp lại/);
  assert.match(text, /khoan phun thuốc/);
  assert.doesNotMatch(text, /Ridomil|Việc cần làm ngay|Cắt bỏ lá bệnh|Sổ tay chưa có/);
});

test('ảnh không phải lá và lá khỏe', () => {
  assert.match(buildDiagnosisSpeech({ ...base, is_ood: true }, null), /chưa nhìn rõ lá/);
  assert.match(buildDiagnosisSpeech(base, 'healthy'), /^Lá Cà chua trong ảnh khỏe/);
  assert.match(buildDiagnosisSpeech(base, 'maybe_healthy'), /chưa chắc/);
  assert.equal(buildDiagnosisSpeech(null, null), '');
  assert.equal(buildDiagnosisSpeech({ ...base, result: null }, null), '');
});

test('hướng dẫn dài bị cắt gọn ở câu đầu', () => {
  const long = 'a '.repeat(200);
  const text = buildDiagnosisSpeech(
    { ...base, treatment_guidelines: [{ step_order: 1, action_title: 'Làm vệ sinh', instructions: long }], recommended_products: [] },
    null
  );
  const line = text.split('\n')[2];
  assert.ok(line.length < 200, line);
});

test('không đọc tên tiếng Anh trong ngoặc và số thứ tự bước', () => {
  assert.equal(stripEnglishAside('Bệnh mốc sương (Late blight)'), 'Bệnh mốc sương');
  assert.equal(stripEnglishAside('Cắt lá (Biện pháp canh tác)'), 'Cắt lá (Biện pháp canh tác)');
  const text = buildDiagnosisSpeech(
    {
      ...base,
      result: { ...base.result, disease_name: 'Bệnh mốc sương (Late blight)' },
      treatment_guidelines: [{ step_order: 1, action_title: '1. Cắt tỉa lá bệnh', instructions: 'Đem đốt.' }],
    },
    null
  );
  assert.match(text, /^Cây Cà chua: Lavi đoán là Bệnh mốc sương\.$/m);
  assert.match(text, /^Việc cần làm ngay: Cắt tỉa lá bệnh\. Đem đốt\.$/m);
});

test('bệnh chưa có bài Sổ tay: nói thật là chưa có cách xử lý, nhờ chuyên gia (UAT 21/12)', () => {
  const text = buildDiagnosisSpeech({ ...base, treatment_guidelines: [] }, null);
  assert.match(text, /Sổ tay chưa có cách xử lý cho bệnh này/);
});

test('bước lấy từ Sổ tay (markdown): đọc tên các việc in đậm, không đọc ký hiệu', () => {
  const text = buildDiagnosisSpeech(
    {
      ...base,
      treatment_guidelines: [{
        step_order: 1,
        action_title: 'Canh tác nông nghiệp & Vệ sinh đồng ruộng',
        instructions: '* **Nhổ bỏ cây bệnh:** đem đốt.\n* **Rửa dụng cụ:** sau mỗi lần cắt.',
      }],
    },
    null
  );
  assert.match(text, /^Việc cần làm ngay: Canh tác nông nghiệp và Vệ sinh đồng ruộng\. Nhổ bỏ cây bệnh; Rửa dụng cụ\.$/m);
  assert.doesNotMatch(text, /\*/);
});

test('cây máy chỉ biết một loại: không khen lá khỏe, không đọc phần trăm', () => {
  const healthy = buildDiagnosisSpeech({ ...base, result: { ...base.result, class_code: 'Soybean___healthy', plant_name: 'Đậu nành' } }, 'healthy');
  assert.match(healthy, /chưa biết bệnh nào/);
  assert.doesNotMatch(healthy, /trong ảnh khỏe/);
  const orange = buildDiagnosisSpeech({ ...base, result: { ...base.result, class_code: 'Orange___Haunglongbing_(Citrus_greening)', plant_name: 'Cam' } }, null);
  assert.match(orange, /mới biết đúng một bệnh/);
  assert.doesNotMatch(orange, /phần trăm/);
});

test('chuyên gia đã sửa bệnh: đọc theo chuyên gia, không đọc % hay câu chụp lại', () => {
  const text = buildDiagnosisSpeech({ ...base, expert_verdict: 'INCORRECT', expert_disease_name: 'Bệnh mốc sương', expert_notes: 'Cắt lá bệnh.' }, null);
  assert.match(text, /^Cây Cà chua: chuyên gia kết luận là Bệnh mốc sương\./);
  assert.doesNotMatch(text, /phần trăm|Lavi đoán|chụp lại/);
  assert.match(text, /lời dặn của chuyên gia/);
  assert.match(text, /Cắt bỏ lá bệnh/);
  const noGuide = buildDiagnosisSpeech({ ...base, treatment_guidelines: [], expert_verdict: 'INCORRECT', expert_disease_name: 'Bệnh ghẻ sẹo', expert_notes: 'Cắt lá bệnh.' }, null);
  assert.match(noGuide, /làm theo lời dặn của chuyên gia/);
  assert.doesNotMatch(noGuide, /nên nhờ chuyên gia/);
  assert.match(buildDiagnosisSpeech({ ...base, expert_verdict: 'INCORRECT', expert_disease_name: 'Khỏe' }, 'healthy'), /Chuyên gia kết luận lá Cà chua này khỏe/);
});
