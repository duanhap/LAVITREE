import React from 'react';
import { Check, ChevronDown, Link as LinkIcon, PackagePlus, PackageX, RotateCcw, Trash2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { SUGGESTION_STATUS_LABEL, type SuggestionAction, type SuggestionStatus } from '../lib/suggestionStatus';

const TONE: Record<SuggestionStatus, string> = {
  PENDING: 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30',
  REQUESTED: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/30',
  STOCKED: 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30',
  DECLINED: 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30',
  LINKED: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
  ADDED: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
  DISMISSED: 'bg-muted text-muted-foreground',
};

export const SuggestionStatusBadge: React.FC<{ status: string }> = ({ status }) => (
  <Badge variant="outline" className={`text-[10px] font-medium ${TONE[status as SuggestionStatus] ?? ''}`}>
    {SUGGESTION_STATUS_LABEL[status as SuggestionStatus] ?? status}
  </Badge>
);

const ACTION: Record<SuggestionAction, { label: string; icon: React.ElementType; className?: string }> = {
  link: { label: 'Gắn với thuốc trong kho', icon: LinkIcon },
  request: { label: 'Nhờ admin thêm vào kho', icon: PackagePlus },
  practice: { label: 'Là biện pháp canh tác, không cần vật tư', icon: Check },
  dismiss: { label: 'Bỏ qua', icon: X },
  unlink: { label: 'Bỏ gắn', icon: RotateCcw },
  delete: { label: 'Xóa vĩnh viễn', icon: Trash2, className: 'text-destructive focus:text-destructive focus:bg-destructive/10' },
  stock: { label: 'Thêm vào kho', icon: PackagePlus },
  decline: { label: 'Không nhập thuốc này', icon: PackageX },
};

interface MenuProps {
  actions: SuggestionAction[];
  busy?: boolean;
  onAction: (action: SuggestionAction) => void;
}

/** Nút thao tác của một gợi ý. Không có việc nào thì không hiện nút. */
export const SuggestionMenu: React.FC<MenuProps> = ({ actions, busy, onAction }) =>
  actions.length === 0 ? null : (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={busy} className="h-7 px-2.5 text-xs font-semibold gap-1.5">
          <span>Thao tác</span>
          <ChevronDown className="w-3.5 h-3.5 opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 text-xs p-1">
        {actions.map((key) => {
          const { label, icon: Icon, className } = ACTION[key];
          return (
            <DropdownMenuItem key={key} onClick={() => onAction(key)} className={`cursor-pointer gap-2 py-2 ${className ?? ''}`}>
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{label}</span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
