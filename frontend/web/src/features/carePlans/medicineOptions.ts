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
  dosage_instruction?: string | null;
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

/** Ghi ngay trong liều được lưu, để về sau mở kế hoạch vẫn biết số này không riêng cho cây. Cùng chữ với Lavi (tools.py). */
export const GENERAL_DOSE_LABEL = 'Liều chung, xem lại nhãn: ';
const DOSE_NUMBER = /\d\s*(?:g|kg|mg|ml|cc|lít|gói|viên|chai)(?![\p{L}])/iu;

/**
 * Liều chung của sản phẩm (không riêng cây nào): liều bao bì, không có thì dòng liều trong "Hướng dẫn sử dụng".
 * Chỉ nhận dòng có số kèm đơn vị; giữ chữ "(lúa)", "(ngô, lạc)" để biết con số đó của cây nào.
 */
export function generalDose(m: MedicineLike): string {
  const [, guide = ''] = (m.dosage_instruction ?? '').split('Hướng dẫn sử dụng:');
  const labelled = /Liều lượng:\s*([^\n]+)/.exec(guide)?.[1];
  const lines = [m.usage_profile?.dose_text, ...(labelled ? [labelled] : guide.split('\n'))];
  const line = lines.map(oneLine).find((t) => DOSE_NUMBER.test(t)) ?? '';
  return line.replace(/^Không có liều riêng[^;]*;\s*tham khảo (?:mức )?/i, '');
}

/**
 * Liều để điền sẵn: ưu tiên liều ghi đúng cho bệnh, cho cây của kế hoạch; không có thì dùng liều chung.
 * `general` = true để màn hình nói rõ đây là liều chung và nhắc xem lại nhãn.
 */
export function doseForPlan(m: MedicineLike | null | undefined, ctx: PlanContext, max = 300): { text: string; general: boolean } {
  const none = { text: '', general: false };
  if (!m) return none;
  const u = m.usage_profile;
  const rules = [ctx.diseaseCode && u?.disease_rules?.[ctx.diseaseCode], ctx.plantName && u?.plant_rules?.[ctx.plantName]];
  const own = rules.map((r) => oneLine((r || null)?.usage_profile?.dose_text)).find((t) => t && t.length <= max);
  if (own) return { text: own, general: false };
  const common = generalDose(m);
  const text = GENERAL_DOSE_LABEL + common;
  return common && text.length <= max ? { text, general: true } : none;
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
