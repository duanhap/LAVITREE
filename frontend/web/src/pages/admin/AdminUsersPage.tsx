import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  Search,
  RefreshCw,
  Shield,
  Lock,
  Unlock,
  KeyRound,
  Eye,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  Wallet,
  ShoppingBag,
  Stethoscope,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { useAuth } from '@/context/AuthContext';
import { ALL_ROLES, ROLE_LABELS, normalizeRole, type UserRole } from '@/lib/roles';
import { CreateExpertDialog } from '@/features/admin/users/CreateExpertDialog';
import { AdminActionLogCard } from '@/features/admin/users/AdminActionLogCard';

/** Một câu cho quản trị viên biết mỗi vai trò làm được gì trước khi đổi. */
const ROLE_HELP: Record<UserRole, string> = {
  FARMER: 'Khám lá, hỏi Lavi, lập kế hoạch và mua hàng.',
  EXPERT: 'Trả lời ca của nông dân, duyệt tri thức, sổ tay và liều thuốc. Thấy tên và số điện thoại người gửi ca.',
  ADMIN: 'Toàn quyền: tài khoản, đơn hàng, kho thuốc và đổi vai trò người khác. Chỉ chọn khi chắc chắn đây là người trong nhóm.',
};

const ROLE_BADGE: Record<UserRole, string> = {
  FARMER: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300',
  EXPERT: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300',
  ADMIN: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300',
};

interface AdminUserItem {
  id: string;
  full_name: string;
  email: string;
  phone?: string | null;
  role: string;
  is_active: boolean;
  created_at: string;
  diagnosis_count: number;
  order_count: number;
}

interface UserActivityResponse {
  user: {
    id: string;
    full_name: string;
    email: string;
    phone?: string | null;
    role: string;
    is_active: boolean;
    created_at: string;
  };
  diagnoses: Array<{
    id: number;
    predicted_class: string;
    confidence: number;
    requires_expert: boolean;
    created_at: string;
  }>;
  orders: Array<{
    id: number;
    total_amount: number;
    status: string;
    created_at: string;
  }>;
}

export const AdminUsersPage: React.FC = () => {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [loading, setLoading] = useState(false);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Chi tiết hoạt động
  const [activityModalOpen, setActivityModalOpen] = useState(false);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityData, setActivityData] = useState<UserActivityResponse | null>(null);

  // Đặt lại mật khẩu
  const [resetTarget, setResetTarget] = useState<AdminUserItem | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetting, setResetting] = useState(false);

  const fetchUsers = async () => {
    try {
      setLoading(true);
      const res = await apiClient.get<AdminUserItem[]>('/admin/users');
      setUsers(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, []);

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (statusFilter === 'ACTIVE' && !u.is_active) return false;
      if (statusFilter === 'LOCKED' && u.is_active) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hit =
          u.full_name?.toLowerCase().includes(q) ||
          u.email?.toLowerCase().includes(q) ||
          (u.phone && u.phone.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [users, roleFilter, statusFilter, search]);

  useEffect(() => {
    setPage(1);
  }, [search, roleFilter, statusFilter]);

  const totalItems = filteredUsers.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedUsers = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredUsers.slice(start, start + pageSize);
  }, [filteredUsers, safePage, pageSize]);

  const kpi = useMemo(() => {
    const total = users.length;
    const farmers = users.filter((u) => u.role === 'FARMER').length;
    const experts = users.filter((u) => u.role === 'EXPERT').length;
    const admins = users.filter((u) => u.role === 'ADMIN').length;
    const locked = users.filter((u) => !u.is_active).length;
    return { total, farmers, experts, admins, locked };
  }, [users]);

  // Đổi quyền / khóa tài khoản luôn hỏi lại: bấm nhầm có thể trao toàn quyền cho người lạ
  const [pendingAction, setPendingAction] = useState<{ kind: 'role'; user: AdminUserItem; role: UserRole } | { kind: 'status'; user: AdminUserItem } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const queryClient = useQueryClient();
  const confirmPendingAction = async () => {
    if (!pendingAction) return;
    setActionBusy(true);
    try {
      if (pendingAction.kind === 'role') await handleChangeRole(pendingAction.user, pendingAction.role);
      else await handleToggleStatus(pendingAction.user);
    } finally {
      setActionBusy(false);
      setPendingAction(null);
      void queryClient.invalidateQueries({ queryKey: ['admin-action-logs'] });
    }
  };

  const handleToggleStatus = async (u: AdminUserItem) => {
    try {
      const nextActive = !u.is_active;
      await apiClient.patch(`/admin/users/${u.id}/status`, { is_active: nextActive });
      setUsers((prev) => prev.map((it) => (it.id === u.id ? { ...it, is_active: nextActive } : it)));
      toast.success(nextActive ? `Đã mở khóa tài khoản ${u.email}.` : `Đã khóa tài khoản ${u.email}.`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleChangeRole = async (u: AdminUserItem, nextRole: UserRole) => {
    try {
      await apiClient.patch(`/admin/users/${u.id}/role`, { role: nextRole });
      setUsers((prev) => prev.map((it) => (it.id === u.id ? { ...it, role: nextRole } : it)));
      toast.success(`Đã chuyển ${u.email} sang ${ROLE_LABELS[nextRole].toLowerCase()}. Người này cần đăng nhập lại.`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  const handleOpenActivity = async (u: AdminUserItem) => {
    setActivityModalOpen(true);
    setActivityLoading(true);
    setActivityData(null);
    try {
      const res = await apiClient.get<UserActivityResponse>(`/admin/users/${u.id}/activity`);
      setActivityData(res.data);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setActivityLoading(false);
    }
  };

  const handleResetPassword = async () => {
    if (!resetTarget) return;
    if (newPassword.trim().length < 6) {
      toast.error('Mật khẩu mới phải có ít nhất 6 ký tự.');
      return;
    }
    try {
      setResetting(true);
      await apiClient.post(`/admin/users/${resetTarget.id}/reset-password`, {
        new_password: newPassword.trim(),
      });
      toast.success(`Đã đặt lại mật khẩu cho ${resetTarget.email}.`);
      void queryClient.invalidateQueries({ queryKey: ['admin-action-logs'] });
      setResetTarget(null);
      setNewPassword('');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-border">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl flex items-center gap-2">
            <Users className="w-6 h-6 text-primary" />
            <span>Quản lý tài khoản người dùng</span>
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Tạo tài khoản chuyên gia, đổi vai trò, khóa hoặc mở khóa tài khoản và xem lịch sử hoạt động.
          </p>
        </div>
        <CreateExpertDialog
          onCreated={() => {
            void fetchUsers();
            void queryClient.invalidateQueries({ queryKey: ['admin-action-logs'] });
          }}
        />
      </div>

      {/* KPI */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Card className="p-4 border-border bg-card">
          <div className="text-xs text-muted-foreground">Tổng tài khoản</div>
          <div className="text-2xl font-bold text-foreground mt-1">{kpi.total}</div>
        </Card>
        <Card className="p-4 border-border bg-card">
          <div className="text-xs text-muted-foreground">Nông dân</div>
          <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1">{kpi.farmers}</div>
        </Card>
        <Card className="p-4 border-border bg-card">
          <div className="text-xs text-muted-foreground">Chuyên gia</div>
          <div className="text-2xl font-bold text-amber-700 dark:text-amber-400 mt-1">{kpi.experts}</div>
        </Card>
        <Card className="p-4 border-border bg-card">
          <div className="text-xs text-muted-foreground">Quản trị viên</div>
          <div className="text-2xl font-bold text-blue-700 dark:text-blue-400 mt-1">{kpi.admins}</div>
        </Card>
        <Card className="p-4 border-border bg-card">
          <div className="text-xs text-muted-foreground">Đang bị khóa</div>
          <div className="text-2xl font-bold text-rose-700 dark:text-rose-400 mt-1">{kpi.locked}</div>
        </Card>
      </div>

      {/* Bộ lọc */}
      <div className="bg-card p-4 rounded-xl border border-border shadow-xs flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between text-xs">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative min-w-[240px] flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Tìm theo tên, email, số điện thoại..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 h-9 text-xs bg-background"
            />
          </div>
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="h-9 px-2.5 bg-background border border-border rounded-lg text-xs"
          >
            <option value="ALL">Tất cả vai trò</option>
            {ALL_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 px-2.5 bg-background border border-border rounded-lg text-xs"
          >
            <option value="ALL">Tất cả trạng thái</option>
            <option value="ACTIVE">Đang hoạt động</option>
            <option value="LOCKED">Đã khóa</option>
          </select>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={fetchUsers}
          disabled={loading}
          className="h-9 text-xs gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Làm mới</span>
        </Button>
      </div>

      {/* Bảng danh sách */}
      <Card className="border-border bg-card shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-muted/50 border-b border-border text-muted-foreground font-semibold">
              <tr>
                <th className="p-3">Người dùng</th>
                <th className="p-3">Vai trò</th>
                <th className="p-3">Trạng thái</th>
                <th className="p-3 text-center">Lượt khám</th>
                <th className="p-3 text-center">Đơn hàng</th>
                <th className="p-3">Ngày tạo</th>
                <th className="p-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {loading ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-muted-foreground">
                    Đang tải danh sách tài khoản...
                  </td>
                </tr>
              ) : pagedUsers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-muted-foreground">
                    Không tìm thấy tài khoản nào.
                  </td>
                </tr>
              ) : (
                pagedUsers.map((u) => {
                  const isSelf = currentUser?.id === u.id;
                  return (
                    <tr key={u.id} className="hover:bg-muted/30 transition-colors">
                      <td className="p-3">
                        <div className="font-bold text-foreground flex items-center gap-1.5">
                          <span>{u.full_name || 'Chưa đặt tên'}</span>
                          {isSelf && (
                            <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                              Bạn
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground">{u.email}</div>
                        {u.phone && <div className="text-[11px] text-muted-foreground">{u.phone}</div>}
                      </td>
                      <td className="p-3">
                        <Badge variant="outline" className={ROLE_BADGE[normalizeRole(u.role)]}>
                          {ROLE_LABELS[normalizeRole(u.role)]}
                        </Badge>
                      </td>
                      <td className="p-3">
                        <Badge
                          variant="outline"
                          className={
                            u.is_active
                              ? 'bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:text-emerald-400'
                              : 'bg-rose-500/10 text-rose-700 border-rose-500/30 dark:text-rose-400'
                          }
                        >
                          {u.is_active ? 'Hoạt động' : 'Đã khóa'}
                        </Badge>
                      </td>
                      <td className="p-3 text-center font-medium">{u.diagnosis_count}</td>
                      <td className="p-3 text-center font-medium">{u.order_count}</td>
                      <td className="p-3 text-muted-foreground whitespace-nowrap">
                        {new Date(u.created_at).toLocaleDateString('vi-VN')}
                      </td>
                      <td className="p-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs gap-1"
                            onClick={() => handleOpenActivity(u)}
                            title="Xem hoạt động"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Chi tiết</span>
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={isSelf}
                            className="h-7 px-2 text-xs gap-1"
                            onClick={() => setPendingAction({ kind: 'role', user: u, role: normalizeRole(u.role) })}
                            title="Đổi vai trò"
                            aria-label={`Đổi vai trò: ${u.email}`}
                          >
                            <Shield className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs gap-1"
                            onClick={() => {
                              setResetTarget(u);
                              setNewPassword('');
                            }}
                            title="Đặt lại mật khẩu"
                            aria-label={`Đặt lại mật khẩu: ${u.email}`}
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={isSelf}
                            className={`h-7 px-2 text-xs ${
                              u.is_active
                                ? 'text-rose-600 hover:bg-rose-500/10'
                                : 'text-emerald-600 hover:bg-emerald-500/10'
                            }`}
                            onClick={() => setPendingAction({ kind: 'status', user: u })}
                            title={u.is_active ? 'Khóa tài khoản' : 'Mở khóa tài khoản'}
                            aria-label={`${u.is_active ? 'Khóa tài khoản' : 'Mở khóa tài khoản'}: ${u.email}`}
                          >
                            {u.is_active ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 border-t border-border bg-card/60 text-xs">
          <div className="flex items-center gap-2 text-muted-foreground">
            <span>
              Hiển thị {totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1}–
              {Math.min(safePage * pageSize, totalItems)} trong tổng số{' '}
              <strong className="text-foreground">{totalItems}</strong> tài khoản
            </span>
            <span className="text-border">|</span>
            <div className="flex items-center gap-1.5">
              <span>Mỗi trang:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="h-7 px-2 bg-background border border-border rounded text-xs"
              >
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="h-7 px-2.5 text-xs gap-1"
            >
              <ChevronLeft className="w-3 h-3" />
              <span>Trước</span>
            </Button>
            <span className="px-2 text-xs font-medium text-foreground">
              Trang {safePage} / {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="h-7 px-2.5 text-xs gap-1"
            >
              <span>Sau</span>
              <ChevronRight className="w-3 h-3" />
            </Button>
          </div>
        </div>
      </Card>

      <AdminActionLogCard />

      <Dialog open={pendingAction !== null} onOpenChange={(open) => !open && !actionBusy && setPendingAction(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold">
              {pendingAction?.kind === 'role'
                ? 'Đổi vai trò'
                : pendingAction?.user.is_active
                  ? 'Khóa tài khoản này?'
                  : 'Mở khóa tài khoản này?'}
            </DialogTitle>
            <DialogDescription className="text-sm">
              <span className="block font-medium text-foreground">
                {pendingAction?.user.full_name || pendingAction?.user.email} ({pendingAction?.user.email})
              </span>
              {pendingAction?.kind === 'role'
                ? 'Đổi xong, người này phải đăng nhập lại.'
                : pendingAction?.user.is_active
                  ? 'Người này sẽ không đăng nhập và dùng web được nữa cho tới khi mở khóa.'
                  : 'Người này sẽ đăng nhập và dùng web lại được.'}
            </DialogDescription>
          </DialogHeader>
          {pendingAction?.kind === 'role' && (
            <fieldset className="space-y-2" disabled={actionBusy}>
              <legend className="sr-only">Chọn vai trò</legend>
              {ALL_ROLES.map((r) => (
                <label
                  key={r}
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm ${
                    pendingAction.role === r ? 'border-primary bg-primary/5' : 'border-border'
                  }`}
                >
                  <input
                    type="radio"
                    name="role"
                    value={r}
                    checked={pendingAction.role === r}
                    onChange={() => setPendingAction({ ...pendingAction, role: r })}
                    className="mt-1"
                  />
                  <span>
                    <span className="block font-semibold text-foreground">{ROLE_LABELS[r]}</span>
                    <span className="block text-xs text-muted-foreground">{ROLE_HELP[r]}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" onClick={() => setPendingAction(null)} disabled={actionBusy} className="text-xs">
              Hủy
            </Button>
            <Button
              size="sm"
              onClick={() => void confirmPendingAction()}
              disabled={actionBusy || (pendingAction?.kind === 'role' && pendingAction.role === pendingAction.user.role)}
              className={
                pendingAction?.kind === 'role' && pendingAction.role === 'ADMIN'
                  ? 'text-xs bg-rose-600 hover:bg-rose-700 text-white'
                  : 'text-xs'
              }
            >
              {pendingAction?.kind === 'role'
                ? 'Đổi vai trò'
                : pendingAction?.user.is_active
                  ? 'Khóa tài khoản'
                  : 'Mở khóa'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Thống kê mua hàng gọn nhẹ */}
      <Dialog open={activityModalOpen} onOpenChange={setActivityModalOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base font-bold">
              Thống kê hoạt động: {activityData?.user.full_name || '...'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {activityData?.user.email} {activityData?.user.phone ? `• ${activityData.user.phone}` : ''}
            </DialogDescription>
          </DialogHeader>

          {activityLoading ? (
            <div className="py-8 text-center text-xs text-muted-foreground">Đang tải dữ liệu...</div>
          ) : activityData ? (
            (() => {
              const validOrders = activityData.orders.filter((o) => o.status !== 'CANCELLED');
              const totalSpent = validOrders.reduce((sum, o) => sum + (o.total_amount || 0), 0);
              const byDate = new Map<string, number>();
              activityData.orders.forEach((o) => {
                const d = new Date(o.created_at).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
                byDate.set(d, (byDate.get(d) || 0) + (o.status === 'CANCELLED' ? 0 : o.total_amount || 0));
              });
              const chartData = Array.from(byDate.entries())
                .map(([date, amount]) => ({ date, amount }))
                .reverse();

              return (
                <div className="space-y-4 text-xs py-1">
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="p-3 rounded-xl border border-border bg-muted/30">
                      <div className="text-[11px] text-muted-foreground flex items-center gap-1">
                        <Wallet className="w-3 h-3 text-emerald-600" />
                        <span>Tổng chi tiêu</span>
                      </div>
                      <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400 mt-1">
                        {totalSpent.toLocaleString('vi-VN')} đ
                      </div>
                    </div>
                    <div className="p-3 rounded-xl border border-border bg-muted/30">
                      <div className="text-[11px] text-muted-foreground flex items-center gap-1">
                        <ShoppingBag className="w-3 h-3 text-blue-600" />
                        <span>Đơn hàng</span>
                      </div>
                      <div className="text-sm font-bold mt-1">{activityData.orders.length} đơn</div>
                    </div>
                    <div className="p-3 rounded-xl border border-border bg-muted/30">
                      <div className="text-[11px] text-muted-foreground flex items-center gap-1">
                        <Stethoscope className="w-3 h-3 text-amber-600" />
                        <span>Lượt khám</span>
                      </div>
                      <div className="text-sm font-bold mt-1">{activityData.diagnoses.length} lượt</div>
                    </div>
                  </div>

                  {chartData.length > 0 ? (
                    <div className="p-3 rounded-xl border border-border bg-card space-y-2">
                      <div className="font-semibold text-xs text-foreground">Biểu đồ giá trị mua hàng</div>
                      <div className="h-44 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={chartData}>
                            <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                            <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                            <YAxis tick={{ fontSize: 10 }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
                            <Tooltip formatter={(v: number) => [`${v.toLocaleString('vi-VN')} đ`, 'Giá trị mua']} />
                            <Bar dataKey="amount" fill="#059669" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  ) : (
                    <div className="p-6 text-center text-muted-foreground border border-dashed rounded-xl">
                      Người dùng chưa có đơn hàng nào để vẽ biểu đồ.
                    </div>
                  )}
                </div>
              );
            })()
          ) : null}

          <DialogFooter className="gap-2 sm:justify-between">
            <Button variant="outline" size="sm" onClick={() => setActivityModalOpen(false)} className="text-xs">
              Đóng
            </Button>
            {activityData && (
              <Button asChild size="sm" className="text-xs bg-emerald-700 hover:bg-emerald-800 text-white gap-1.5">
                <Link to={`/admin/users/${activityData.user.id}`} onClick={() => setActivityModalOpen(false)}>
                  <span>Xem chi tiết đầy đủ</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Đặt lại mật khẩu */}
      <Dialog open={!!resetTarget} onOpenChange={(open) => !open && !resetting && setResetTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold">Đặt lại mật khẩu</DialogTitle>
            <DialogDescription className="text-xs">
              Cấp mật khẩu mới cho tài khoản <strong>{resetTarget?.email}</strong>.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2 space-y-2 text-xs">
            <label className="font-semibold">Mật khẩu mới (tối thiểu 6 ký tự) *</label>
            <Input
              type="text"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Nhập mật khẩu mới..."
              className="h-9 text-xs"
            />
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" onClick={() => setResetTarget(null)} disabled={resetting} className="text-xs">
              Hủy
            </Button>
            <Button size="sm" onClick={handleResetPassword} disabled={resetting} className="text-xs bg-emerald-700 hover:bg-emerald-800 text-white">
              {resetting ? 'Đang lưu...' : 'Xác nhận đổi'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AdminUsersPage;
