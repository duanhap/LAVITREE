import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countOverdueSteps,
  filterRecoveryStatusOptions,
  findOverdueSteps,
  isViralDisease,
  selectHandbookDiseases,
  isIncurableDisease,
} from '../recoveryHelpers.ts';

test('73-1 & 73-11: filterRecoveryStatusOptions hides "Đang theo dõi" without plan and hides "Đã khỏi" for viral diseases', () => {
  const withoutPlan = filterRecoveryStatusOptions(false);
  assert.equal(withoutPlan.includes('Đang theo dõi'), false);
  assert.deepEqual(withoutPlan, ['Đã đỡ', 'Đã khỏi', 'Bị lại']);

  const withPlan = filterRecoveryStatusOptions(true);
  assert.equal(withPlan.includes('Đang theo dõi'), true);

  const viralWithPlan = filterRecoveryStatusOptions(true, true);
  assert.equal(viralWithPlan.includes('Đã khỏi'), false);
  assert.deepEqual(viralWithPlan, ['Đang theo dõi', 'Đã đỡ', 'Bị lại']);
  assert.equal(isViralDisease('Tomato___Tomato_mosaic_virus'), true);
  assert.equal(isViralDisease('Tomato___Tomato_Yellow_Leaf_Curl_Virus'), true);
  assert.equal(isViralDisease('Tomato___Late_blight'), false);
});

test('73-5: countOverdueSteps counts TODO steps before today across plans', () => {
  const plans = [
    {
      plant_name: 'Cà chua',
      steps: [
        { status: 'TODO', scheduled_date: '2026-12-10' },
        { status: 'DONE', scheduled_date: '2026-12-09' },
        { status: 'TODO', scheduled_date: '2026-12-15' },
      ],
    },
    {
      plant_name: 'Khoai tây',
      steps: [
        { status: 'TODO', scheduled_date: '2026-12-14' },
        { status: 'TODO', scheduled_date: '2026-12-16' },
      ],
    },
  ];
  assert.equal(countOverdueSteps(plans, '2026-12-15'), 2);
  const overdue = findOverdueSteps(plans, '2026-12-15');
  assert.equal(overdue.length, 2);
  assert.equal(overdue[0].scheduledDate, '2026-12-10');
});

test('73-6: selectHandbookDiseases does not pad with unrelated plants when owned plants have fewer than 3 diseases', () => {
  const all = [
    { classCode: 'Potato___Early_blight', plantName: 'Khoai tây', commonNameVi: 'Cháy lá sớm' },
    { classCode: 'Tomato___Late_blight', plantName: 'Cà chua', commonNameVi: 'Mốc sương' },
    { classCode: 'Grape___Black_rot', plantName: 'Nho', commonNameVi: 'Thối đen' },
    { classCode: 'Apple___Apple_scab', plantName: 'Táo', commonNameVi: 'Ghẻ táo' },
  ];

  const owned = selectHandbookDiseases(all, ['Khoai tây']);
  assert.equal(owned.hasOwnedPlants, true);
  assert.equal(owned.items.length, 1);
  assert.equal(owned.items[0].plantName, 'Khoai tây');

  const unowned = selectHandbookDiseases(all, []);
  assert.equal(unowned.hasOwnedPlants, false);
  assert.equal(unowned.items.length, 3);
});

test('bệnh chưa có thuốc chữa: do virus và vàng lá gân xanh', () => {
  assert.equal(isIncurableDisease('Orange___Haunglongbing_(Citrus_greening)'), true);
  assert.equal(isIncurableDisease('Tomato___Tomato_mosaic_virus'), true);
  assert.equal(isIncurableDisease('Tomato___Late_blight'), false);
  assert.equal(isIncurableDisease(null), false);
});
