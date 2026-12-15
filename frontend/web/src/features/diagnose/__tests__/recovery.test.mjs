import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countOverdueSteps,
  filterRecoveryStatusOptions,
  selectHandbookDiseases,
} from '../recoveryHelpers.ts';

test('73-1: filterRecoveryStatusOptions hides "Đang theo dõi" when no care plan is attached', () => {
  const withoutPlan = filterRecoveryStatusOptions(false);
  assert.equal(withoutPlan.includes('Đang theo dõi'), false);
  assert.deepEqual(withoutPlan, ['Đã đỡ', 'Đã khỏi', 'Bị lại']);

  const withPlan = filterRecoveryStatusOptions(true);
  assert.equal(withPlan.includes('Đang theo dõi'), true);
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

