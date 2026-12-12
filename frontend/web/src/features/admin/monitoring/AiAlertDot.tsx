import React from 'react';
import { cn } from '@/lib/utils';
import { useVisionAlertsLight } from '@/features/admin/vision/hooks';
import { useAgentAlertsLight } from './hooks';
import { highestSeverity, mergeAlerts, mergedAlertLabel } from './alertUtils';

/**
 * Chấm báo ở mục "Quan sát AI" của sidebar admin (TASK-43, TASK-44): gộp cảnh báo Trợ lý AI và
 * Nhận diện ảnh. Đỏ khi có critical, vàng khi có warning. Nguồn nào lỗi thì bỏ qua nguồn đó;
 * không có cảnh báo nào thì không hiện gì.
 */
export const AiAlertDot: React.FC<{ mini?: boolean }> = ({ mini = false }) => {
  const agent = useAgentAlertsLight();
  const vision = useVisionAlertsLight();
  const alerts = mergeAlerts(agent.isError ? undefined : agent.data?.alerts, vision.isError ? undefined : vision.data?.alerts) ?? [];
  const severity = highestSeverity(alerts);
  if (severity !== 'critical' && severity !== 'warning') return null;
  const label = mergedAlertLabel(alerts);
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        'h-2 w-2 shrink-0 rounded-full ring-2 ring-card',
        severity === 'critical' ? 'bg-destructive' : 'bg-status-confusion',
        mini ? '-ml-1.5 -mt-3' : 'ml-auto',
      )}
    />
  );
};

export default AiAlertDot;
