import React from 'react';
import { cn } from '@/lib/utils';
import { useAgentAlertsLight } from './hooks';
import { highestSeverity } from './alertUtils';

/**
 * Chấm báo ở mục "Quan sát AI (Traces)" của sidebar admin (TASK-43): đỏ khi có cảnh báo critical,
 * vàng khi có warning. Không có cảnh báo hoặc không gọi được API thì không hiện gì.
 */
export const AgentAlertDot: React.FC<{ mini?: boolean }> = ({ mini = false }) => {
  const { data, isError } = useAgentAlertsLight();
  const alerts = data?.alerts ?? [];
  const severity = isError ? null : highestSeverity(alerts);
  if (severity !== 'critical' && severity !== 'warning') return null;
  const label = `${alerts.length} cảnh báo Agent đang bật${severity === 'critical' ? ', có mức nghiêm trọng' : ''}`;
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

export default AgentAlertDot;
