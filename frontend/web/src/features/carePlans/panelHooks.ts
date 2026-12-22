import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchPlanWeather } from './carePlanApi';
import { HUB_FILTER_EVENT, hiddenPlanIds, loadHubFilter, saveHubFilter, toggleHidden, type StorageLike } from './hubFilter';
import { weatherKey, weatherLocations, type PlanWeatherSlots } from './weather';

const safeStorage = (): StorageLike | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
};

/** Kế hoạch đang ẩn (con mắt), dùng chung một chỗ lưu với trang Vườn của tôi nên ẩn ở đâu cũng ẩn cả hai. */
export function useHiddenPlans(userId: string | null) {
  const [hidden, setHidden] = useState(() => hiddenPlanIds(safeStorage(), userId));
  useEffect(() => {
    const reload = () => setHidden(hiddenPlanIds(safeStorage(), userId));
    reload();
    window.addEventListener(HUB_FILTER_EVENT, reload);
    window.addEventListener('storage', reload);
    return () => {
      window.removeEventListener(HUB_FILTER_EVENT, reload);
      window.removeEventListener('storage', reload);
    };
  }, [userId]);

  const toggle = useCallback(
    (planId: string) => {
      const next = toggleHidden(hidden, planId);
      setHidden(next);
      saveHubFilter(safeStorage(), userId, { ...loadHubFilter(safeStorage(), userId), unticked: [...next] });
    },
    [hidden, userId]
  );
  return { hidden, toggle };
}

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
