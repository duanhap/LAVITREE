import React from 'react';
import { safeHref } from '@/lib/utils';
import type { DoseConflict } from '../laviSync';

/** Các con số khác nhau giữa bài và nguồn khác, để người đăng tự so. */
export const DoseConflictList: React.FC<{ conflicts: DoseConflict[] }> = ({ conflicts }) => (
  <ul className="space-y-2">
    {conflicts.map((c, i) => {
      const href = safeHref(c.source_url ?? '');
      return (
        <li key={i} className="min-w-0 break-words rounded-lg border border-border p-3 text-sm">
          <p className="font-semibold text-foreground">
            {c.medicine} · {c.kind === 'PHI' ? 'ngày cách ly' : 'liều pha'}
          </p>
          <p>Bài này ghi: {c.in_article}</p>
          <p>
            {href ? (
              <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">
                {c.source}
              </a>
            ) : (
              c.source
            )}{' '}
            ghi: {c.elsewhere}
          </p>
        </li>
      );
    })}
  </ul>
);

export default DoseConflictList;
