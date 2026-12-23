import { useEffect, useMemo, useState } from 'react';
import { fetchPlanWeather } from './carePlanApi';
import { weatherKey, weatherLocations, type PlanWeatherSlots } from './weather';

/** Dự báo của mọi địa điểm có trong danh sách. Một nơi lỗi thì các nơi khác vẫn hiện. */
export function usePlansWeather(plans: Array<{ id: string; location: string | null }>): Record<string, PlanWeatherSlots> {
  const [map, setMap] = useState<Record<string, PlanWeatherSlots>>({});
  const locations = useMemo(() => weatherLocations(plans), [plans]);
  const signature = locations.map((l) => `${l.location}|${l.planId}`).join('\n');
  useEffect(() => {
    let cancelled = false;
    void Promise.allSettled(locations.map((l) => fetchPlanWeather(l.planId))).then((results) => {
      if (cancelled) return;
      const next: Record<string, PlanWeatherSlots> = {};
      results.forEach((r, i) => {
        if (r.status === 'fulfilled') next[weatherKey(locations[i].location)] = r.value;
      });
      setMap(next);
    });
    return () => {
      cancelled = true;
    };
    // Danh sách kế hoạch được tạo lại sau mỗi lần sửa bước: chỉ lấy lại dự báo khi địa điểm đổi
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  return map;
}
