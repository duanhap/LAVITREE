import test from 'node:test';
import assert from 'node:assert/strict';
import { plantsToAsk } from '../samePlantDoubt.ts';

const top = (...items) => items.map(([class_code, confidence]) => ({ class_code, disease_name: '', confidence }));

test('cùng bệnh trên hai cây thì hỏi cây (ảnh thật 25/12)', () => {
  assert.deepEqual(plantsToAsk(top(['Tomato___Early_blight', 0.58], ['Potato___Early_blight', 0.42])), ['Tomato', 'Potato']);
});

test('đã chọn cây, khác bệnh, tổng còn thấp, hoặc lá khỏe thì không hỏi', () => {
  const same = top(['Tomato___Early_blight', 0.58], ['Potato___Early_blight', 0.42]);
  assert.equal(plantsToAsk(same, 'Tomato'), null);
  assert.equal(plantsToAsk(top(['Tomato___Late_blight', 0.51], ['Tomato___Early_blight', 0.35])), null);
  assert.equal(plantsToAsk(top(['Tomato___Early_blight', 0.4], ['Potato___Early_blight', 0.3])), null);
  assert.equal(plantsToAsk(top(['Tomato___healthy', 0.5], ['Potato___healthy', 0.5])), null);
  assert.equal(plantsToAsk([]), null);
});
