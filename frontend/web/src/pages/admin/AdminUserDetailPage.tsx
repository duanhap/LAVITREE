import { formatConfidence } from '@/features/diagnose/confidence';
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Stethoscope,
  ShoppingBag,
  Calendar,
  Mail,
  Phone,
  Shield,
  Wallet,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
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
import { ROLE_LABELS, normalizeRole } from '@/lib/roles';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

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
    id: string | number;
    total_amount: number;
    status: string;
    created_at: string;
  }>;
}

export const AdminUserDetailPage: React.FC = () => {
  const { userId } = useParams<{ userId: string }>();
  const [data, setData] = useState<UserActivityResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [diagPage, setDiagPage] = useState(1);
  const [orderPage, setOrderPage] = useState(1);
  const pageSize = 10;

  useEffect(() => {
    if (!userId) return;
    const load = async () => {
      try {
        setLoading(true);
        const res = await apiClient.get<UserActivityResponse>(`/admin/users/${userId}/activity`);
        setData(res.data);
      } catch (err) {
        toast.error(getErrorMessage(err));
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [userId]);

  const stats = useMemo(() => {
    if (!data) return { totalSpent: 0, expertCount: 0, chartData: [] as Array<{ date: string; amount: number }> };
    const validOrders = data.orders.filter((o) => o.status !== 'CANCELLED');
    const totalSpent = validOrders.reduce((sum, o) => sum + (o.total_amount || 0), 0);
    const expertCount = data.diagnoses.filter((d) => d.requires_expert).length;

    const byDate = new Map<string, number>();
    data.orders.forEach((o) => {
      const d = new Date(o.created_at).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
      byDate.set(d, (byDate.get(d) || 0) + (o.status === 'CANCELLED' ? 0 : o.total_amount || 0));
    });
    const chartData = Array.from(byDate.entries())
      .map(([date, amount]) => ({ date, amount }))
      .reverse();

    return { totalSpent, expertCount, chartData };
  }, [data]);

  const diagTotalPages = Math.max(1, Math.ceil((data?.diagnoses.length || 0) / pageSize));
  const pagedDiagnoses = useMemo(() => {
    if (!data) return [];
    const start = (diagPage - 1) * pageSize;
    return data.diagnoses.slice(start, start + pageSize);
  }, [data, diagPage]);

  const orderTotalPages = Math.max(1, Math.ceil((data?.orders.length || 0) / pageSize));
  const pagedOrders = useMemo(() => {
    if (!data) return [];
    const start = (orderPage - 1) * pageSize;
    return data.orders.slice(start, start + pageSize);
  }, [data, orderPage]);

  if (loading) {
    return <div className="p-8 text-center text-sm text-muted-foreground">Đang tải hồ sơ người dùng...</div>;
  }

  if (!data) {
    return (
      <div className="p-8 text-center space-y-3">
        <p className="text-sm text-muted-foreground">Không tìm thấy thông tin tài khoản.</p>
        <Button asChild variant="outline" size="sm">
          <Link to="/admin/users">Quay lại danh sách</Link>
        </Button>
      </div>
    );
  }

  const { user, diagnoses, orders } = data;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-border">
        <div className="space-y-1">
          <Link
            to="/admin/users"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-primary transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Quay lại Quản lý tài khoản</span>
          </Link>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-bold text-foreground">{user.full_name || 'Chưa đặt tên'}</h1>
            <Badge variant="outline" className="text-xs">
              <Shield className="w-3 h-3 mr-1" />
              {ROLE_LABELS[normalizeRole(user.role)]}
            </Badge>
            <Badge
              variant="outline"
              className={
                user.is_active
                  ? 'bg-emerald-500/10 text-emerald-700 border-emerald-500/30'
                  : 'bg-rose-500/10 text-rose-700 border-rose-500/30'
              }
            >
              {user.is_active ? 'Đang hoạt động' : 'Đã khóa'}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground pt-1">
            <span className="inline-flex items-center gap-1">
              <Mail className="w-3.5 h-3.5" />
              {user.email}
            </span>
            {user.phone && (
              <span className="inline-flex items-center gap-1">
                <Phone className="w-3.5 h-3.5" />
                {user.phone}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5" />
              Tham gia: {new Date(user.created_at).toLocaleDateString('vi-VN')}
            </span>
          </div>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4 border-border bg-card">
          <div className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Stethoscope className="w-3.5 h-3.5 text-emerald-600" />
            <span>Tổng lượt khám AI</span>
          </div>
          <div className="text-2xl font-bold mt-1">{diagnoses.length}</div>
        </Card>
        <Card className="p-4 border-border bg-card">
          <div className="text-xs text-muted-foreground flex items-center gap-1.5">
            <ShoppingBag className="w-3.5 h-3.5 text-blue-600" />
            <span>Tổng đơn hàng</span>
          </div>
          <div className="text-2xl font-bold mt-1">{orders.length}</div>
        </Card>
        <Card className="p-4 border-border bg-card">
          <div className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-amber-600" />
            <span>Tổng chi tiêu (hợp lệ)</span>
          </div>
          <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1">
            {stats.totalSpent.toLocaleString('vi-VN')} đ
          </div>
        </Card>
        <Card className="p-4 border-border bg-card">
          <div className="text-xs text-muted-foreground flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
            <span>Ca cần chuyên gia</span>
          </div>
          <div className="text-2xl font-bold mt-1">{stats.expertCount}</div>
        </Card>
      </div>

      {/* Biểu đồ chi tiêu */}
      {stats.chartData.length > 0 && (
        <Card className="p-5 border-border bg-card space-y-3">
          <div className="font-bold text-sm text-foreground">Biểu đồ giá trị mua hàng theo ngày</div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.chartData}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
                <Tooltip formatter={(v: number) => [`${v.toLocaleString('vi-VN')} đ`, 'Giá trị mua']} />
                <Bar dataKey="amount" fill="#059669" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {/* Bảng lịch sử chi tiết */}
      <Tabs defaultValue="orders" className="space-y-4">
        <TabsList>
          <TabsTrigger value="orders" className="text-xs gap-1.5">
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>Lịch sử đơn hàng ({orders.length})</span>
          </TabsTrigger>
          <TabsTrigger value="diagnoses" className="text-xs gap-1.5">
            <Stethoscope className="w-3.5 h-3.5" />
            <span>Lịch sử khám lá AI ({diagnoses.length})</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="orders">
          <Card className="border-border bg-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-muted/50 border-b border-border text-muted-foreground font-semibold">
                  <tr>
                    <th className="p-3">Mã đơn</th>
                    <th className="p-3">Tổng tiền</th>
                    <th className="p-3">Trạng thái</th>
                    <th className="p-3 text-right">Ngày đặt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {pagedOrders.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-muted-foreground">
                        Chưa có đơn hàng nào.
                      </td>
                    </tr>
                  ) : (
                    pagedOrders.map((o) => (
                      <tr key={o.id} className="hover:bg-muted/30">
                        <td className="p-3 font-mono font-semibold">#{String(o.id).slice(0, 8)}</td>
                        <td className="p-3 font-bold text-emerald-700 dark:text-emerald-400">
                          {o.total_amount.toLocaleString('vi-VN')} đ
                        </td>
                        <td className="p-3">
                          <Badge variant="outline" className="text-[10px]">
                            {o.status}
                          </Badge>
                        </td>
                        <td className="p-3 text-right text-muted-foreground">
                          {new Date(o.created_at).toLocaleDateString('vi-VN')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {orders.length > pageSize && (
              <div className="flex items-center justify-between p-3 border-t border-border text-xs">
                <span className="text-muted-foreground">
                  Trang {orderPage} / {orderTotalPages}
                </span>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={orderPage <= 1} onClick={() => setOrderPage((p) => p - 1)}>
                    <ChevronLeft className="w-3 h-3" /> Trước
                  </Button>
                  <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={orderPage >= orderTotalPages} onClick={() => setOrderPage((p) => p + 1)}>
                    Sau <ChevronRight className="w-3 h-3" />
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="diagnoses">
          <Card className="border-border bg-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-muted/50 border-b border-border text-muted-foreground font-semibold">
                  <tr>
                    <th className="p-3">Bệnh chẩn đoán</th>
                    <th className="p-3">Độ tin cậy</th>
                    <th className="p-3">Chuyên gia</th>
                    <th className="p-3 text-right">Ngày khám</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {pagedDiagnoses.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-muted-foreground">
                        Chưa có lượt khám nào.
                      </td>
                    </tr>
                  ) : (
                    pagedDiagnoses.map((d) => (
                      <tr key={d.id} className="hover:bg-muted/30">
                        <td className="p-3 font-semibold">{d.predicted_class}</td>
                        <td className="p-3">{formatConfidence(d.confidence)}</td>
                        <td className="p-3">
                          {d.requires_expert ? (
                            <Badge variant="outline" className="bg-amber-500/10 text-amber-700 border-amber-500/30 text-[10px]">
                              Cần chuyên gia
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="p-3 text-right text-muted-foreground">
                          {new Date(d.created_at).toLocaleDateString('vi-VN')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {diagnoses.length > pageSize && (
              <div className="flex items-center justify-between p-3 border-t border-border text-xs">
                <span className="text-muted-foreground">
                  Trang {diagPage} / {diagTotalPages}
                </span>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={diagPage <= 1} onClick={() => setDiagPage((p) => p - 1)}>
                    <ChevronLeft className="w-3 h-3" /> Trước
                  </Button>
                  <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={diagPage >= diagTotalPages} onClick={() => setDiagPage((p) => p + 1)}>
                    Sau <ChevronRight className="w-3 h-3" />
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default AdminUserDetailPage;
