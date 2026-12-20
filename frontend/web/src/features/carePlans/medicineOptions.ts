/** Phần thuần của ô chọn thuốc trong kế hoạch: lọc, xếp, liều theo cây, hạn cuối phun. Không import alias để test bằng node --test. */
import { matchesSearch } from '../../lib/searchText.ts';

const SUPPLY = 'Vật tư canh tác';

interface DoseProfile {
  dose_text?: string | null;
  interval_days?: { min?: number | null; max?: number | null } | null;
  max_applications_per_season?: number | null;
  no_season_limit?: boolean | null;
}
interface DoseRule {
  usage_profile?: DoseProfile | null;
  is_verified?: boolean;
}
/** Liều Core gửi kèm mỗi sản phẩm: liều chung theo bao bì, liều theo cây và theo bệnh. */
export interface MedicineUsage extends DoseProfile {
  plant_rules?: Record<string, DoseRule> | null;
  disease_rules?: Record<string, DoseRule> | null;
}
export interface MedicineLike {
  id: number;
  name: string;
  active_ingredient: string | null;
  medicine_type: string;
  phi_days: number | null;
  target_diseases?: string[] | null;
  usage_profile?: MedicineUsage | null;
}
interface DiseaseLike {
  classCode: string;
  commonNameVi: string;
}
interface PlanContext {
  plantName?: string | null;
  diseaseCode?: string | null;
}

const isSupply = (m: MedicineLike) => m.medicine_type === SUPPLY;
const oneLine = (text: string | null | undefined) => (text || '').replace(/\s+/g, ' ').trim();

/**
 * Liều để điền sẵn: chỉ lấy liều ghi đúng cho cây (hoặc bệnh) của kế hoạch. Không có thì để trống,
 * không lấy liều của cây khác (Bác Tư: chọn Ridomil cho cà chua mà ra liều lúa, thuốc lá).
 */
export function doseForPlan(m: MedicineLike | null | undefined, ctx: PlanContext, max = 300): string {
  const u = m?.usage_profile;
  if (!u) return '';
  const rule = (ctx.diseaseCode && u.disease_rules?.[ctx.diseaseCode]) || (ctx.plantName && u.plant_rules?.[ctx.plantName]) || null;
  const text = oneLine(rule?.usage_profile?.dose_text);
  return text.length <= max ? text : '';
}

const hasScheduleRule = (p: DoseProfile | null | undefined, supply: boolean) => {
  const interval = p?.interval_days?.min ?? p?.interval_days?.max ?? 0;
  if (!p || interval < 1) return false;
  return p.max_applications_per_season ? supply || !p.no_season_limit : supply && Boolean(p.no_season_limit);
};

/** Cùng luật với Core: phiếu đã duyệt của bệnh, rồi của cây, rồi tới liều bao bì, phải đủ khoảng cách và số lần. */
export function canSchedule(m: MedicineLike, ctx: PlanContext): boolean {
  const u = m.usage_profile;
  if (!u) return false;
  const verified = [ctx.diseaseCode && u.disease_rules?.[ctx.diseaseCode], ctx.plantName && u.plant_rules?.[ctx.plantName]].find(
    (r): r is DoseRule => Boolean(r && r.is_verified && r.usage_profile)
  );
  return hasScheduleRule(verified ? verified.usage_profile : u, isSupply(m));
}

/** Lọc theo loại việc và chữ đang gõ (tên, hoạt chất, tên bệnh; không cần dấu). Thuốc trị đúng bệnh của kế hoạch đứng trước. */
export function pickMedicines<M extends MedicineLike>(
  medicines: M[],
  opts: { stepType: string; search: string; diseaseCode?: string | null; diseases?: DiseaseLike[] }
): M[] {
  const names = new Map((opts.diseases ?? []).map((d) => [d.classCode, d.commonNameVi]));
  const treats = (m: M) => Boolean(opts.diseaseCode && m.target_diseases?.includes(opts.diseaseCode));
  return medicines
    .filter((m) => (opts.stepType === 'FERTILIZE' ? isSupply(m) : opts.stepType === 'SPRAY' ? !isSupply(m) : true))
    .filter((m) => matchesSearch(opts.search, [m.name, m.active_ingredient, ...(m.target_diseases ?? []).map((c) => names.get(c))]))
    .map((m, i) => ({ m, i }))
    .sort((a, b) => Number(treats(b.m)) - Number(treats(a.m)) || a.i - b.i)
    .map(({ m }) => m);
}

/** Ngày cuối được phun (yyyy-MM-dd), cùng luật với HarvestPhiRule của Core. Không biết thời gian cách ly thì null. */
export function lastSprayDate(m: MedicineLike | null | undefined, harvestDate: string | null | undefined): string | null {
  if (!m || !harvestDate || isSupply(m) || m.phi_days === null) return null;
  const free = m.phi_days === 0 && m.medicine_type.trim().toLowerCase() === 'sinh học';
  const d = new Date(`${harvestDate.slice(0, 10)}T00:00:00Z`);
  if (!free) d.setUTCDate(d.getUTCDate() - m.phi_days - 1);
  return d.toISOString().slice(0, 10);
}
