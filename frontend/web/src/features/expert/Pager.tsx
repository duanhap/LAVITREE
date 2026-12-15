import React from 'react';
import { Button } from '@/components/ui/button';

export const Pager: React.FC<{ page: number; pages: number; onChange: (page: number) => void }> = ({ page, pages, onChange }) =>
  pages <= 1 ? null : (
    <nav aria-label="Phân trang" className="flex items-center justify-center gap-3 text-xs text-muted-foreground">
      <Button type="button" size="sm" variant="outline" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        Trang trước
      </Button>
      <span>
        {page}/{pages}
      </span>
      <Button type="button" size="sm" variant="outline" disabled={page >= pages} onClick={() => onChange(page + 1)}>
        Trang sau
      </Button>
    </nav>
  );

export default Pager;
