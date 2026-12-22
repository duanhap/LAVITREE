/**
 * Thời tiết theo buổi trên lịch tuần: dữ liệu từ GET /care-plans/{id}/weather-slots (Core gộp dự báo 3 giờ của OpenWeather hoặc Open-Meteo).
 * File thuần, không import alias, để test bằng node --test.
 */

export interface PartOfDayWeather {
  rain_probability_percent: number;
  rain_mm: number;
}

export interface DayWeather {
  date: string; // YYYY-MM-DD
  morning: PartOfDayWeather | null;
  afternoon: PartOfDayWeather | null;
}

export interface PlanWeatherSlots {
  plan_id: string;
  location: string | null;
  missing_location: boolean;
  available: boolean;
  is_simulated: boolean;
  /** TASK-69: openweather | openmeteo | simulated */
  provider?: string | null;
  forecast_until: string | null;
  days: DayWeather[];
}

/** TASK-70: dự báo theo buổi của một địa điểm, dùng chung cho các kế hoạch ở đó. */
export interface LocationWeather {
  location: string;
  plan_ids: string[];
  available: boolean;
  is_simulated: boolean;
  provider?: string | null;
  forecast_until: string | null;
  days: DayWeather[];
}

export const weatherKey = (location: string) => location.trim().toLowerCase();

/** Đổi danh sách dự báo theo địa điểm thành bảng tra (khóa không phân biệt hoa thường) cho lịch tuần. */
export function weatherByLocation(list: LocationWeather[] | null | undefined): Record<string, PlanWeatherSlots> {
  const map: Record<string, PlanWeatherSlots> = {};
  for (const w of list ?? []) {
    map[weatherKey(w.location)] = {
      plan_id: w.plan_ids[0] ?? '',
      location: w.location,
      missing_location: false,
      available: w.available,
      is_simulated: w.is_simulated,
      provider: w.provider ?? null,
      forecast_until: w.forecast_until,
      days: w.days,
    };
  }
  return map;
}

export function lookupWeather(map: Record<string, PlanWeatherSlots>, location: string | null | undefined): PlanWeatherSlots | null {
  return location ? map[weatherKey(location)] ?? null : null;
}

export const OPEN_METEO_URL = 'https://open-meteo.com/';

/** Open-Meteo (CC BY 4.0) bắt buộc ghi nguồn cạnh chỗ hiện dữ liệu, chỉ khi đang dùng nguồn này. */
export function needsOpenMeteoCredit(data: { provider?: string | null; available?: boolean } | null | undefined): boolean {
  return Boolean(data && data.available !== false && data.provider === 'openmeteo');
}

/** Số ngày có dự báo (OpenWeather 5 ngày, Open-Meteo 7 ngày). */
export function forecastDayCount(data: PlanWeatherSlots | null | undefined): number {
  if (!data || !data.available) return 0;
  return data.days.length;
}

export type RainLevel = 'dry' | 'maybe' | 'rain';

/** Ngưỡng: từ 60% hoặc từ 2 mm là mưa; từ 30% hoặc từ 0,5 mm là có thể mưa; còn lại khô ráo. */
export function rainLevel(w: PartOfDayWeather): RainLevel {
  const pop = Number(w.rain_probability_percent) || 0;
  const mm = Number(w.rain_mm) || 0;
  if (pop >= 60 || mm >= 2) return 'rain';
  if (pop >= 30 || mm >= 0.5) return 'maybe';
  return 'dry';
}

export const RAIN_ICON: Record<RainLevel, string> = { dry: '☀️', maybe: '🌦️', rain: '🌧️' };
export const RAIN_LABEL: Record<RainLevel, string> = { dry: 'Khô ráo', maybe: 'Có thể mưa', rain: 'Mưa' };

/** Chữ ngắn cạnh biểu tượng. Khô thì không ghi %: "☀️ 0%" dễ hiểu nhầm là 0% nắng. */
export function rainText(w: PartOfDayWeather): string {
  const level = rainLevel(w);
  return level === 'dry' ? RAIN_LABEL.dry : `${RAIN_LABEL[level]} ${Math.round(Number(w.rain_probability_percent) || 0)}%`;
}

const RAIN_ORDER: Record<RainLevel, number> = { dry: 0, maybe: 1, rain: 2 };

/** Dự báo của một ngày: đúng buổi đã hẹn, hoặc buổi dễ mưa hơn khi không hẹn buổi. Kèm câu đầy đủ cho cả ngày. */
export function dayRain(
  data: PlanWeatherSlots | null | undefined,
  date: string,
  slot?: string | null
): { part: PartOfDayWeather; detail: string } | null {
  const morning = weatherFor(data, date, 'SANG_SOM');
  const afternoon = weatherFor(data, date, 'CHIEU_MAT');
  if (slot === 'SANG_SOM') return morning && { part: morning, detail: describeWeather(date, 'Sáng', morning) };
  if (slot === 'CHIEU_MAT') return afternoon && { part: afternoon, detail: describeWeather(date, 'Chiều', afternoon) };
  const worse = [morning, afternoon]
    .filter((w): w is PartOfDayWeather => Boolean(w))
    .sort((a, b) => RAIN_ORDER[rainLevel(b)] - RAIN_ORDER[rainLevel(a)] || b.rain_probability_percent - a.rain_probability_percent)[0];
  if (!worse) return null;
  const detail = [morning && describeWeather(date, 'Sáng', morning), afternoon && describeWeather(date, 'Chiều', afternoon)].filter(Boolean).join(' ');
  return { part: worse, detail };
}

/** Chỉ giữ dự báo của nơi còn kế hoạch đang hiện: ẩn hết vườn ở một nơi thì thôi báo thời tiết nơi đó. */
export function weatherOfPlans<W extends { location: string }>(weather: W[], plans: Array<{ location: string | null }>): W[] {
  const keys = new Set(plans.map((p) => weatherKey(p.location ?? '')));
  return weather.filter((w) => keys.has(weatherKey(w.location)));
}

/** Câu giải thích cho một buổi, ví dụ "Sáng 15/12: Mưa, khả năng 70%, khoảng 3,5 mm." */
export function describeWeather(date: string, partLabel: string, w: PartOfDayWeather): string {
  const level = rainLevel(w);
  const [, m, d] = date.split('-');
  const mm = Number(w.rain_mm) || 0;
  const amount = mm > 0 ? `, khoảng ${mm.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} mm` : '';
  return `${partLabel} ${d}/${m}: ${RAIN_LABEL[level]}, khả năng mưa ${Math.round(Number(w.rain_probability_percent) || 0)}%${amount}.`;
}

/** Tra buổi của một ngày; ngày ngoài dự báo thì null. */
export function weatherFor(
  data: PlanWeatherSlots | null | undefined,
  date: string,
  slot: 'SANG_SOM' | 'CHIEU_MAT'
): PartOfDayWeather | null {
  if (!data || !data.available) return null;
  const day = data.days.find((d) => d.date === date);
  if (!day) return null;
  return slot === 'SANG_SOM' ? day.morning : day.afternoon;
}

/** Các địa điểm khác nhau của kế hoạch (bỏ trống), kèm kế hoạch đầu tiên của mỗi nơi để lấy dự báo. */
export function weatherLocations(plans: Array<{ id: string; location: string | null }>): Array<{ location: string; planId: string }> {
  const seen = new Map<string, string>();
  for (const p of plans) {
    const loc = (p.location || '').trim();
    if (loc && !seen.has(loc)) seen.set(loc, p.id);
  }
  return Array.from(seen, ([location, planId]) => ({ location, planId }));
}

/** Mưa của một việc phun ở chế độ 'chip': chỉ trả khi buổi đó có thể mưa / mưa (khô thì không gắn gì). */
export function chipRain(
  weather: PlanWeatherSlots | null | undefined,
  stepType: string,
  date: string | null,
  slot: string
): { level: Exclude<RainLevel, 'dry'>; weather: PartOfDayWeather } | null {
  if (stepType !== 'SPRAY' || !date || (slot !== 'SANG_SOM' && slot !== 'CHIEU_MAT')) return null;
  const w = weatherFor(weather, date, slot);
  if (!w) return null;
  const level = rainLevel(w);
  return level === 'dry' ? null : { level, weather: w };
}
