import { useState } from 'react';
import { UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import apiClient, { getErrorMessage, getValidationErrors } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const EMPTY = { full_name: '', email: '', phone: '', password: '' };

/** Quản trị viên tạo sẵn tài khoản chuyên gia; người đó không phải tự đăng ký rồi chờ đổi vai trò. */
export function CreateExpertDialog({ onCreated }: { onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY);
  const set = (key: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.full_name.trim() || !form.email.trim()) return setError('Bạn điền họ tên và email nhé.');
    if (form.password.length < 8) return setError('Mật khẩu phải có tối thiểu 8 ký tự.');
    setBusy(true);
    setError(null);
    try {
      await apiClient.post('/admin/users/experts', {
        full_name: form.full_name.trim(),
        email: form.email.trim(),
        password: form.password,
        phone: form.phone.trim() || undefined,
      });
      toast.success(`Đã tạo tài khoản chuyên gia ${form.email.trim()}.`);
      setOpen(false);
      setForm(EMPTY);
      onCreated();
    } catch (err) {
      setError(Object.values(getValidationErrors(err))[0]?.[0] ?? getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button type="button" size="sm" className="h-9 gap-1.5" onClick={() => setOpen(true)}>
        <UserPlus className="h-4 w-4" /> Tạo tài khoản chuyên gia
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (busy) return;
          setOpen(next);
          // Đóng là xóa, không để mật khẩu nằm lại trong ô
          if (!next) {
            setForm(EMPTY);
            setError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-left">Tạo tài khoản chuyên gia</DialogTitle>
            <DialogDescription className="text-left text-sm">
              Người này trả lời ca của nông dân, duyệt tri thức, sổ tay và liều thuốc; thấy tên và số điện thoại người gửi ca. Bạn tự gửi email và mật khẩu cho họ.
            </DialogDescription>
          </DialogHeader>
          <form id="create-expert" onSubmit={submit} noValidate autoComplete="off" className="space-y-3 text-sm">
            <label className="block space-y-1 font-medium">
              Họ và tên *
              <Input value={form.full_name} onChange={set('full_name')} maxLength={100} />
            </label>
            <label className="block space-y-1 font-medium">
              Email đăng nhập *
              <Input type="email" value={form.email} onChange={set('email')} autoComplete="off" />
            </label>
            <label className="block space-y-1 font-medium">
              Số điện thoại
              <Input type="tel" value={form.phone} onChange={set('phone')} />
            </label>
            <label className="block space-y-1 font-medium">
              Mật khẩu ban đầu * (tối thiểu 8 ký tự)
              <PasswordInput value={form.password} onChange={set('password')} autoComplete="new-password" />
            </label>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </form>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setOpen(false)}>Hủy</Button>
            <Button type="submit" form="create-expert" size="sm" disabled={busy}>{busy ? 'Đang tạo...' : 'Tạo tài khoản'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
