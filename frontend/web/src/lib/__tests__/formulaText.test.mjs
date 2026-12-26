import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formulaToText } from '../formulaText.ts';

test('công thức LaTeX trong bài thành chữ thường', () => {
  assert.equal(formulaToText('mật độ cao ($10^7\\text{ CFU/g}$) gồm nấm'), 'mật độ cao (10⁷ CFU/g) gồm nấm');
  assert.equal(formulaToText('$1 \\times 10^{-6}$ và $25^\\circ\\text{C}$'), '1 × 10⁻⁶ và 25°C');
  assert.equal(formulaToText('$\\geq 70\\%$'), '≥ 70%');
});

test('chữ thường và tiền có dấu $ thì để nguyên', () => {
  for (const t of ['giá $5 đến $10', 'không có gì', 'dòng 1 $ a\ndòng 2 ^ $']) assert.equal(formulaToText(t), t);
});
