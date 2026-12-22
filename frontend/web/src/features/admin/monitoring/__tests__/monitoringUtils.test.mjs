import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDrilldownSearch,
  computeBudgetView,
  formatBucketRange,
  formatBucketTick,
  formatMs,
  healthFindings,
  normalizeWindowHours,
  qualityRows,
  resolveAutoBucket,
} from '../monitoringUtils.ts';

test('resolveAutoBucket: khớp quy tắc auto của backend', () => {
  assert.equal(resolveAutoBucket(1), '5m');
  assert.equal(resolveAutoBucket(6), '5m');
  assert.equal(resolveAutoBucket(24), '1h');
  assert.equal(resolveAutoBucket(48), '1h');
  assert.equal(resolveAutoBucket(168), '6h');
  assert.equal(resolveAutoBucket(720), '1d');
});

test('normalizeWindowHours: chỉ nhận preset hợp lệ, còn lại về 24h', () => {
  assert.equal(normalizeWindowHours('168'), 168);
  assert.equal(normalizeWindowHours('5'), 24);
  assert.equal(normalizeWindowHours(null), 24);
});

test('formatMs: ms dưới 1 giây, giây có dấu phẩy thập phân', () => {
  assert.equal(formatMs(null), '—');
  assert.equal(formatMs(undefined), '—');
  assert.equal(formatMs(0), '0 ms');
  assert.equal(formatMs(849.6), '850 ms');
  assert.equal(formatMs(4500), '4,5 s');
  assert.equal(formatMs(9120.4), '9,1 s');
  assert.equal(formatMs(125000), '125 s');
});

test('computeBudgetView: còn X% ngân sách, kẹp thanh tiến độ, báo vượt', () => {
  const ok = computeBudgetView(75, 7);
  assert.equal(ok.label, 'Còn 75% ngân sách lỗi trong 7 ngày');
  assert.equal(ok.barPct, 75);
  assert.equal(ok.tone, 'ok');

  assert.equal(computeBudgetView(40, 7).tone, 'warning');
  assert.equal(computeBudgetView(10, 7).tone, 'critical');

  const over = computeBudgetView(-50, 7);
  assert.equal(over.barPct, 0);
  assert.equal(over.tone, 'critical');
  assert.match(over.label, /Đã vượt ngân sách lỗi 7 ngày/);

  const none = computeBudgetView(null, 7);
  assert.equal(none.remainingPct, null);
  assert.equal(none.tone, 'none');
});

test('formatBucketTick/formatBucketRange: đọc giờ VN từ chuỗi +07:00', () => {
  const iso = '2026-12-10T14:00:00+07:00';
  assert.equal(formatBucketTick(iso, '1h'), '14:00');
  assert.equal(formatBucketTick(iso, '1d'), '10/12');
  assert.equal(formatBucketTick(iso, '6h'), '10/12 14:00');
  assert.equal(formatBucketRange(iso, 3600), '14:00–15:00 10/12');
  assert.equal(formatBucketRange('2026-12-10T23:55:00+07:00', 300), '23:55–00:00 10/12');
  assert.equal(formatBucketRange('2026-12-10T00:00:00+07:00', 86400), 'Ngày 10/12');
});

test('buildDrilldownSearch: chuyển tab danh sách kèm khung giờ', () => {
  assert.equal(buildDrilldownSearch(1796886000, 1796889600), 'tab=traces&from_epoch=1796886000&to_epoch=1796889600');
  assert.equal(
    buildDrilldownSearch(1796886000.4, 1796889600.2, 'slow'),
    'tab=traces&from_epoch=1796886000&to_epoch=1796889601&filter=slow',
  );
});

test('đường nối mờ dưới biểu đồ độ trễ/TTFT: nét đứt, không chấm, không lên chú thích/tooltip', async () => {
  const { gapBridgeLineProps } = await import('../monitoringUtils.ts');
  const p = gapBridgeLineProps('p95_ms', '#123456');
  assert.equal(p.dataKey, 'p95_ms');
  assert.equal(p.stroke, '#123456');
  assert.equal(p.connectNulls, true);
  assert.equal(p.strokeDasharray, '4 4');
  assert.ok(p.strokeOpacity > 0.2 && p.strokeOpacity < 0.5);
  assert.equal(p.dot, false);
  assert.equal(p.activeDot, false);
  assert.equal(p.legendType, 'none');
  assert.equal(p.tooltipType, 'none');
  assert.equal(p.isAnimationActive, false);
});

test('hasInteriorGap: chỉ tính khung trống nằm giữa hai khung có số liệu', async () => {
  const { hasInteriorGap } = await import('../monitoringUtils.ts');
  assert.equal(hasInteriorGap([null, 120, null, 300, null]), true);
  assert.equal(hasInteriorGap([null, 120, 200, null]), false);
  assert.equal(hasInteriorGap([null, null]), false);
  assert.equal(hasInteriorGap([]), false);
  assert.equal(hasInteriorGap([0, undefined, 5]), true);
});

test('formatPricingLine shows the three Gemini prices, or null when not configured', async () => {
  const { formatPricingLine } = await import('../monitoringUtils.ts');
  assert.equal(
    formatPricingLine({ input_per_1m_usd: 0.3, output_per_1m_usd: 2.5, cached_per_1m_usd: 0.03 }),
    'Vào 0,30 · Ra 2,50 · Cached 0,03 USD / 1 triệu token'
  );
  assert.equal(formatPricingLine(null), null);
});

test('costPerRequest divides total cost by requests and guards empty windows', async () => {
  const { costPerRequest } = await import('../monitoringUtils.ts');
  assert.equal(costPerRequest(0.5, 100), 0.005);
  assert.equal(costPerRequest(0.5, 0), null);
  assert.equal(costPerRequest(null, 10), null);
});

test('qualityRows: đổi về %, so với mức cần đạt, điểm chưa đo không bị coi là trượt', () => {
  const rows = Object.fromEntries(
    qualityRows({ faithfulness: 0.85, answer_relevancy: 0.79, context_precision: null, attack_block_rate_pct: 100 }).map((r) => [r.key, r]),
  );
  assert.deepEqual([rows.faithfulness.pct, rows.faithfulness.ok], [85, true]);
  assert.equal(rows.answer_relevancy.ok, false);
  assert.deepEqual([rows.context_precision.pct, rows.context_precision.ok], [null, null]);
  assert.equal(rows.tool_accuracy_pct.ok, null);
  assert.equal(rows.attack_block_rate_pct.ok, true);
});

test('healthFindings: chỉ báo chỗ vượt ngưỡng và trỏ đúng biểu đồ', () => {
  const base = { requests: 80, errorRatePct: 0, ttftP50Ms: 2000, targetMs: 3000, tools: [{ tool_name: 'a', calls: 20, error_count: 1 }], failedQuality: [] };
  assert.deepEqual(healthFindings(base), []);
  const bad = healthFindings({ ...base, errorRatePct: 5, ttftP50Ms: 4350, tools: [{ tool_name: 'a', calls: 20, error_count: 2 }], failedQuality: ['Chặn câu bẫy'] });
  assert.deepEqual(bad.map((f) => f.target), ['chart-errors', 'chart-ttft', 'chart-tools', 'chart-quality']);
  assert.deepEqual(healthFindings({ ...base, requests: 0, errorRatePct: null, ttftP50Ms: null, tools: [] }), []);
});
