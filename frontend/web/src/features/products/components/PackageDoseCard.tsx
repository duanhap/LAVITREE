import { DOSE_UNSAVED, useUnsavedGuard } from '@/lib/unsavedGuard';
import React, { useState } from 'react';
import { Pencil, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { UsageProfileEditor } from '@/features/admin/components/UsageProfileEditor';
import {
  emptyUsageProfile,
  formatUsageProfileSummary,
  formatUsageText,
  hasDose,
  isUsageEmpty,
  validateUsageProfile,
  MISSING_DOSE_MESSAGE,
  SAVE_DOSE_REMINDER,
  type UsageProfile,
} from '@/features/admin/lib/usage-profile';

interface Props {
  /** Phiếu phẳng của sản phẩm (không kèm liều theo cây, theo bệnh). */
  profile: UsageProfile;
  dosage: string;
  isSupply: boolean;
  phiDays: number | null;
  /** Không truyền = chỉ xem. */
  onSave?: (dosage: string, profile: UsageProfile | null) => Promise<void>;
}

/** Liều chung của sản phẩm theo nhãn, bao bì: dùng khi cây chưa có liều riêng. Chuyên gia sửa, quản trị viên chỉ xem. */
export const PackageDoseCard: React.FC<Props> = ({ profile, dosage, isSupply, phiDays, onSave }) => {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<UsageProfile>(emptyUsageProfile());
  const [text, setText] = useState('');

  useUnsavedGuard(editing && (text !== dosage || JSON.stringify(draft) !== JSON.stringify(profile)), DOSE_UNSAVED);

  const copiedFromCrop = /^Trên cây\s/i.test(dosage.trim());

  const start = () => {
    setDraft({ ...profile });
    setText(dosage);
    setEditing(true);
  };

  const save = async () => {
    if (!onSave) return;
    const clearing = isUsageEmpty(draft) && !text.trim();
    const error = clearing ? null : hasDose(draft) ? validateUsageProfile(draft, isSupply) : MISSING_DOSE_MESSAGE;
    if (error) {
      toast.error(error);
      return;
    }
    if (clearing && !confirm('Xóa liều chung của sản phẩm này?')) return;
    setSaving(true);
    try {
      await onSave(text.trim(), clearing ? null : draft);
      setEditing(false);
    } catch {
      // Trang cha đã báo lỗi; giữ form mở để sửa tiếp
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-sm font-bold text-foreground">Liều chung của sản phẩm (theo nhãn, bao bì)</h4>
          <p className="text-xs text-muted-foreground">Lavi dùng liều này khi cây chưa có liều riêng.</p>
        </div>
        {onSave && !editing && (
          <Button type="button" size="sm" variant="outline" onClick={start} className="h-8 gap-1 px-3 text-xs">
            <Pencil className="h-3 w-3" /> {dosage.trim() || !isUsageEmpty(profile) ? 'Sửa' : 'Nhập liều'}
          </Button>
        )}
      </div>

      {!editing ? (
        <div className="space-y-1.5 text-xs">
          {!isUsageEmpty(profile) && <p className="font-semibold text-foreground">{formatUsageProfileSummary(profile)}</p>}
          <p className="whitespace-pre-line break-words leading-relaxed text-foreground/90">{dosage.trim() || 'Chưa có.'}</p>
          {copiedFromCrop && (
            <p className="text-status-confusion">
              Câu trên là liều của một cây nên Lavi không dùng làm liều chung.
              {onSave && ' Bấm "Sửa" để nhập liều theo nhãn.'}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <UsageProfileEditor
            value={draft}
            onChange={setDraft}
            isSupply={isSupply}
            onCompose={() => {
              const composed = formatUsageText(draft, phiDays, isSupply);
              if (composed) setText(composed);
            }}
          />
          <div>
            <label htmlFor="package-dose-text" className="mb-1 block text-xs font-semibold">Hướng dẫn sử dụng, liều lượng</label>
            <Textarea
              id="package-dose-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={Math.min(9, Math.max(3, text.split('\n').length + 1))}
              className="text-xs"
            />
            <p className="mt-0.5 text-[11px] text-muted-foreground">Lavi đọc nguyên văn ô này cho nông dân.</p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <p className="mr-auto text-xs text-status-confusion">{SAVE_DOSE_REMINDER}</p>
            <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => setEditing(false)} className="h-8 text-xs">
              Hủy
            </Button>
            <Button type="button" size="sm" disabled={saving} onClick={() => void save()} className="h-8 gap-1.5 text-xs font-bold">
              <Save className="h-3.5 w-3.5" /> {saving ? 'Đang lưu...' : 'Lưu liều chung'}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
};
