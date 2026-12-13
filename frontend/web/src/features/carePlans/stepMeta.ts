import type { CarePlanStepType } from './types';

export const STEP_TYPE_META: Record<CarePlanStepType, { label: string; short: string; icon: string; className: string }> = {
  SPRAY: {
    label: 'Phun thuốc',
    short: 'Phun',
    icon: '💧',
    className:
      'border-amber-300/80 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200',
  },
  FERTILIZE: {
    label: 'Bón phân',
    short: 'Bón',
    icon: '🌱',
    className:
      'border-lime-300/80 dark:border-lime-800 bg-lime-50 dark:bg-lime-950/40 text-lime-800 dark:text-lime-200',
  },
  CULTURAL: {
    label: 'Canh tác',
    short: 'Chăm',
    icon: '✂️',
    className:
      'border-emerald-300/80 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200',
  },
  RECHECK: {
    label: 'Kiểm tra',
    short: 'Xem',
    icon: '🔍',
    className: 'border-sky-300/80 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-200',
  },
  HARVEST: {
    label: 'Thu hoạch',
    short: 'Thu',
    icon: '🧺',
    className:
      'border-orange-300/80 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/40 text-orange-800 dark:text-orange-200',
  },
  NOTE: {
    label: 'Ghi chú',
    short: 'Nhớ',
    icon: '📝',
    className: 'border-border bg-muted text-muted-foreground',
  },
};
