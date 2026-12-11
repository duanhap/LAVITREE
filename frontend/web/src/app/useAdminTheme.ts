import { useCallback, useEffect, useState } from 'react';

export type AdminTheme = 'light' | 'dark';

const STORAGE_KEY = 'lavitree_admin_theme';

function readStoredTheme(): AdminTheme {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

/**
 * Giao diện sáng/tối cho khu Admin (TASK-42). Chỉ bật class `.dark` khi đang trong AdminShell,
 * rời khu Admin thì gỡ ra để trang nông dân (chưa thiết kế giao diện tối) vẫn sáng.
 */
export function useAdminTheme() {
  const [theme, setTheme] = useState<AdminTheme>(readStoredTheme);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    return () => root.classList.remove('dark');
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: AdminTheme = prev === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // trình duyệt chặn storage: vẫn đổi giao diện trong phiên này
      }
      return next;
    });
  }, []);

  return { theme, toggleTheme };
}
