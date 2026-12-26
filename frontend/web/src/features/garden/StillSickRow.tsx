import React from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { stillSickUrl } from '@/features/carePlans/stillSick';
import type { CarePlan } from '@/features/carePlans/types';
import { cn } from '@/lib/utils';

/** Một dòng, một nút: cây đỡ rồi thì không phải bấm gì. */
export const StillSickRow: React.FC<{ plan: CarePlan; className?: string }> = ({ plan, className }) => (
  <div className={cn('flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm text-foreground dark:border-amber-800 dark:bg-amber-950/30', className)}>
    <span>Cây đỡ chưa? Nếu chưa, Lavi xem lại kế hoạch giúp bạn.</span>
    <Button asChild size="sm">
      <Link to={stillSickUrl(plan)}>Cây vẫn bệnh</Link>
    </Button>
  </div>
);
