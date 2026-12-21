import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyClassGuide } from '../plantCorrection.ts';

const machine = {
  success: true, is_ood: false, is_uncertain: false, diagnosis_id: 'd1',
  result: { plant_name: 'Khoai tây', disease_name: 'Bệnh đốm vòng khoai tây', class_code: 'Potato___Early_blight',
    confidence: 0.9971, severity_level: 'Trung bình', is_uncertain: false, top3: [] },
  treatment_guidelines: [{ step_order: 1, action_title: 'Khoai', instructions: 'x' }],
  recommended_products: [], verified_sources: [],
};
const tomato = {
  class_code: 'Tomato___Early_blight', plant_name: 'Cà chua', disease_name: 'Bệnh đốm vòng / Cháy lá sớm',
  treatment_guidelines: [{ step_order: 1, action_title: 'Cà chua', instructions: 'y' }],
  recommended_products: [{ id: 10, name: 'Ortiva', active_ingredient: 'a', price: 1, unit: 'Chai' }],
  verified_sources: [], other_plants: [],
};

test('chọn lại cây thì trang đổi sang bệnh của cây đó, giữ độ tin cậy và mã ca khám', () => {
  const out = applyClassGuide(machine, tomato);
  assert.equal(out.result.plant_name, 'Cà chua');
  assert.equal(out.result.class_code, 'Tomato___Early_blight');
  assert.equal(out.result.confidence, 0.9971);
  assert.equal(out.diagnosis_id, 'd1');
  assert.equal(out.treatment_guidelines[0].action_title, 'Cà chua');
  assert.equal(out.recommended_products[0].name, 'Ortiva');
  assert.equal(out.machine_pick.class_code, 'Potato___Early_blight');
  assert.equal(out.machine_pick.plant_name, 'Khoai tây');
});

test('đổi lại về cây máy nhận ra thì bỏ ghi chú đã đổi', () => {
  const potato = { ...tomato, class_code: 'Potato___Early_blight', plant_name: 'Khoai tây', disease_name: 'Bệnh đốm vòng khoai tây' };
  const back = applyClassGuide(applyClassGuide(machine, tomato), potato);
  assert.equal(back.result.plant_name, 'Khoai tây');
  assert.equal(back.machine_pick, null);
});

test('chọn bệnh khác trong top-3 rồi đổi tiếp vẫn nhớ kết quả gốc của máy', () => {
  const grape = { ...tomato, class_code: 'Grape___Black_rot', plant_name: 'Nho', disease_name: 'Bệnh thối đen trên nho' };
  const out = applyClassGuide(applyClassGuide(machine, grape), tomato);
  assert.equal(out.result.class_code, 'Tomato___Early_blight');
  assert.equal(out.machine_pick.disease_name, 'Bệnh đốm vòng khoai tây');
});
