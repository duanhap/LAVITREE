import React, { Suspense, useEffect } from 'react';
import { Routes, Route, Navigate, useParams, useLocation, useNavigationType } from 'react-router-dom';
import { AppShell } from './AppShell';
import { GardenLayout } from '@/features/garden/GardenLayout';
import type { GardenView } from '@/features/garden/gardenNav';
import { AuthLayout } from './AuthLayout';
import { RequireRole, RequireWorkPage, UserArea } from './RequireRole';
import { ALL_ROLES } from '@/lib/roles';
import { NotFoundPage } from './NotFoundPage';
import { ForbiddenPage } from './ForbiddenPage';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { EmptyState } from '@/components/common/EmptyState';

// Core Eager Pages (Khám lá, Sổ tay, Auth để phản hồi tức thì)
import { DiagnosePage } from '@/pages/DiagnosePage';

// Lazy Loaded Pages (BUG-27: Tối ưu bundle size cho mạng đồng ruộng & Admin portal)
// BUG-27: chỉ trang chủ (Khám lá) nạp ngay; Sổ tay, Đăng nhập/Đăng ký và khung Admin tải khi cần
const HandbookPage = React.lazy(() => import('@/pages/HandbookPage'));
const HandbookDiseasePage = React.lazy(() => import('@/pages/HandbookDiseasePage'));
const LoginPage = React.lazy(() => import('@/pages/LoginPage'));
const RegisterPage = React.lazy(() => import('@/pages/RegisterPage'));
const AdminShell = React.lazy(() => import('./AdminShell'));
const HistoryPage = React.lazy(() => import('@/pages/HistoryPage'));
const AdminIngestPage = React.lazy(() => import('@/pages/admin/AdminIngestPage'));
const AdminKnowledgePage = React.lazy(() => import('@/pages/admin/AdminKnowledgePage'));
const AdminHandbookHubPage = React.lazy(() => import('@/pages/admin/AdminHandbookHubPage'));
const AdminHandbookEditorPage = React.lazy(() => import('@/pages/admin/AdminHandbookEditorPage'));
const AdminEscalationsPage = React.lazy(() => import('@/pages/admin/AdminEscalationsPage'));
const AdminInventoryPage = React.lazy(() => import('@/pages/admin/AdminInventoryPage'));
const AdminProductDetailPage = React.lazy(() => import('@/pages/admin/AdminProductDetailPage'));
const AdminDosesPage = React.lazy(() => import('@/pages/admin/AdminDosesPage'));
const AdminOrdersPage = React.lazy(() => import('@/pages/admin/AdminOrdersPage'));
const AdminObservabilityPage = React.lazy(() => import('@/pages/admin/AdminObservabilityPage'));
const AdminTraceDetailPage = React.lazy(() => import('@/pages/admin/AdminTraceDetailPage'));
const AdminOverviewPage = React.lazy(() => import('@/pages/AdminOverviewPage'));
const StorePage = React.lazy(() => import('@/pages/StorePage'));
const ProductDetailPage = React.lazy(() => import('@/pages/ProductDetailPage'));
const OrderDetailPage = React.lazy(() => import('@/pages/OrderDetailPage'));
const OrdersPage = React.lazy(() => import('@/pages/OrdersPage'));
const ChatPage = React.lazy(() => import('@/pages/ChatPage'));
const GardenPage = React.lazy(() => import('@/pages/GardenPage'));
const GARDEN_VIEWS: Array<[string, GardenView | 'plan']> = [
  ['/garden', 'today'],
  ['/garden/plans', 'plans'],
  ['/garden/plans/:planId', 'plan'],
];
const ConsultationsPage = React.lazy(() => import('@/pages/ConsultationsPage'));
const AccountPage = React.lazy(() => import('@/pages/AccountPage'));

// Styleguide (Chỉ nạp và hiển thị trong môi trường DEV)
import { StyleguidePage } from '@/dev/StyleguidePage';

const ExpertHomePage = React.lazy(() => import('@/pages/admin/ExpertHomePage'));
const AdminUsersPage = React.lazy(() => import('@/pages/admin/AdminUsersPage'));
const AdminUserDetailPage = React.lazy(() => import('@/pages/admin/AdminUserDetailPage'));

// Component giữ chỗ cho các màn hình Sprint 2 (A03, A04) & Sprint 3
const ComingSoonPage: React.FC<{ title: string; description: string; actionText?: string; actionHref?: string }> = ({
  title,
  description,
  actionText = 'Về trang Khám lá',
  actionHref = '/',
}) => (
  <div className="py-12">
    <EmptyState
      title={title}
      description={description}
      actionText={actionText}
      actionHref={actionHref}
    />
  </div>
);

const LegacyProductRedirect: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={id ? `/store/${encodeURIComponent(id)}` : '/store'} replace />;
};

// Sang trang mới thì về đầu trang; bấm Quay lại / Tiến (POP) thì để trình duyệt giữ vị trí cũ (TASK-68 D).
// Chỉ xét pathname nên đổi ?conversation= trong trang chat không làm nhảy màn hình.
const ScrollToTopOnNavigate: React.FC = () => {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  useEffect(() => {
    if (navigationType !== 'POP') window.scrollTo(0, 0);
  }, [pathname, navigationType]);
  return null;
};


/** Chuyển sang đường mới, giữ query string cũ. */
const RedirectKeepQuery: React.FC<{ to: string; extra?: string }> = ({ to, extra }) => {
  const { search } = useLocation();
  const rest = search.replace(/^\?/, '');
  const query = [extra, rest].filter(Boolean).join('&');
  return <Navigate to={query ? `${to}?${query}` : to} replace />;
};

export const AppRouter: React.FC = () => {
  return (
    <>
    <ScrollToTopOnNavigate />
    <Routes>
      {/* ================= AUTH (W-05, W-06): nền video toàn màn hình ================= */}
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<Suspense fallback={<PageSkeleton variant="detail" />}><LoginPage /></Suspense>} />
        <Route path="/register" element={<Suspense fallback={<PageSkeleton variant="detail" />}><RegisterPage /></Suspense>} />
      </Route>

      {/* ================= USER ROUTES (APPSHELL) ================= */}
      <Route element={<UserArea><AppShell /></UserArea>}>
        {/* W-01: Khám lá (Trang chủ & alias /diagnose) */}
        <Route path="/" element={<DiagnosePage />} />
        <Route path="/diagnose" element={<Navigate to="/" replace />} />

        {/* W-02 & W-03: Sổ tay bệnh học & Chi tiết bệnh */}
        <Route path="/handbook" element={<Suspense fallback={<PageSkeleton variant="cards" />}><HandbookPage /></Suspense>} />
        <Route path="/handbook/:classCode" element={<Suspense fallback={<PageSkeleton variant="detail" />}><HandbookDiseasePage /></Suspense>} />

        {/* TASK-75: khung "Vườn của tôi" có menu chung. Khách thấy lời mời đăng nhập, không có dữ liệu giả */}
        <Route element={<GardenLayout />}>
          {GARDEN_VIEWS.map(([path, view]) => (
            <Route
              key={path}
              path={path}
              element={
                <Suspense fallback={<PageSkeleton variant="cards" />}>
                  <GardenPage view={view} />
                </Suspense>
              }
            />
          ))}
          {/* TASK-76: lịch tuần đã gộp vào mục Kế hoạch; Thông báo đã gộp vào Tổng quan */}
          <Route path="/garden/alerts" element={<Navigate to="/garden" replace />} />
          <Route path="/garden/calendar" element={<Navigate to="/garden/plans" replace />} />
          {/* W-07 & W-08: Lịch sử khám bệnh cá nhân & Chi tiết */}
          <Route
            path="/history"
            element={
              <RequireRole allowedRoles={ALL_ROLES}>
                <Suspense fallback={<PageSkeleton variant="cards" />}>
                  <HistoryPage />
                </Suspense>
              </RequireRole>
            }
          />
          <Route
            path="/history/:id"
            element={
              <RequireRole allowedRoles={ALL_ROLES}>
                <Suspense fallback={<PageSkeleton variant="detail" />}>
                  <HistoryPage />
                </Suspense>
              </RequireRole>
            }
          />
          {/* TASK-71: Tư vấn từ chuyên gia */}
          <Route
            path="/consultations"
            element={
              <RequireRole allowedRoles={ALL_ROLES}>
                <Suspense fallback={<PageSkeleton variant="cards" />}>
                  <ConsultationsPage />
                </Suspense>
              </RequireRole>
            }
          />
        </Route>
        {/* W-10: Tài khoản (khách thấy lời mời đăng nhập, không bị chuyển hướng) */}
        <Route
          path="/account"
          element={
            <Suspense fallback={<PageSkeleton variant="detail" />}>
              <AccountPage />
            </Suspense>
          }
        />

        {/* W-04: Trợ lý AI Lavi (Sprint 2 - TASK-A04) */}
        <Route
          path="/chat"
          element={
            <Suspense fallback={<PageSkeleton variant="cards" />}>
              <ChatPage />
            </Suspense>
          }
        />

        {/* W-09: Cửa hàng vật tư (Sprint 2 - TASK-A03) */}
        <Route
          path="/store"
          element={
            <Suspense fallback={<PageSkeleton variant="cards" />}>
              <StorePage />
            </Suspense>
          }
        />
        <Route
          path="/store/:id"
          element={
            <Suspense fallback={<PageSkeleton variant="detail" />}>
              <ProductDetailPage />
            </Suspense>
          }
        />
        <Route path="/products/:id" element={<LegacyProductRedirect />} />

        {/* W-11: Đơn hàng của tôi (Sprint 2 - TASK-A03) */}
        <Route
          path="/orders"
          element={
            <RequireRole allowedRoles={ALL_ROLES}>
              <Suspense fallback={<PageSkeleton variant="list" />}>
                <OrdersPage />
              </Suspense>
            </RequireRole>
          }
        />
        <Route
          path="/orders/:orderId"
          element={
            <RequireRole allowedRoles={ALL_ROLES}>
              <Suspense fallback={<PageSkeleton variant="detail" />}>
                <OrderDetailPage />
              </Suspense>
            </RequireRole>
          }
        />

        {/* Điều hướng đường dẫn cũ về Admin */}
        <Route path="/knowledge" element={<Navigate to="/admin/knowledge" replace />} />

        {/* Route /dev/styleguide CHỈ ĐĂNG KÝ KHI import.meta.env.DEV === true */}
        {import.meta.env.DEV && (
          <Route path="/dev/styleguide" element={<StyleguidePage />} />
        )}
      </Route>

      {/* ================= ADMIN ROUTES (ADMINSHELL) ================= */}
      <Route
        element={
          <RequireWorkPage>
            <Suspense fallback={<PageSkeleton variant="cards" />}>
              <AdminShell />
            </Suspense>
          </RequireWorkPage>
        }
      >
        <Route
          path="/admin"
          element={
            <Suspense fallback={<PageSkeleton variant="dashboard" />}>
              <AdminOverviewPage />
            </Suspense>
          }
        />
        <Route
          path="/admin/expert"
          element={
            <Suspense fallback={<PageSkeleton variant="dashboard" />}>
              <ExpertHomePage />
            </Suspense>
          }
        />
        <Route
          path="/admin/ingest"
          element={
            <Suspense fallback={<PageSkeleton variant="list" />}>
              <AdminIngestPage />
            </Suspense>
          }
        />
        <Route
          path="/admin/knowledge"
          element={
            <Suspense fallback={<PageSkeleton variant="list" />}>
              <AdminKnowledgePage />
            </Suspense>
          }
        />
        <Route
          path="/admin/handbook"
          element={
            <Suspense fallback={<PageSkeleton variant="list" />}>
              <AdminHandbookHubPage />
            </Suspense>
          }
        />
        <Route
          path="/admin/handbook/:classCode"
          element={
            <Suspense fallback={<PageSkeleton variant="detail" />}>
              <AdminHandbookEditorPage />
            </Suspense>
          }
        />
        {/* Đường cũ: gộp vào "Sổ tay bệnh", giữ nguyên tham số (vd. ?add=true&plant=... từ trang nhập bài) */}
        <Route path="/admin/diseases" element={<RedirectKeepQuery to="/admin/handbook" />} />
        <Route path="/admin/images" element={<RedirectKeepQuery to="/admin/handbook" extra="tab=images" />} />
        <Route
          path="/admin/escalations"
          element={
            <Suspense fallback={<PageSkeleton variant="list" />}>
              <AdminEscalationsPage />
            </Suspense>
          }
        />
        <Route
          path="/admin/inventory"
          element={
            <Suspense fallback={<PageSkeleton variant="list" />}>
              <AdminInventoryPage />
            </Suspense>
          }
        />
        <Route
          path="/admin/inventory/products/:id"
          element={
            <Suspense fallback={<PageSkeleton variant="detail" />}>
              <AdminProductDetailPage />
            </Suspense>
          }
        />
        <Route
          path="/admin/supplies"
          element={
            <Suspense fallback={<PageSkeleton variant="list" />}>
              <AdminInventoryPage />
            </Suspense>
          }
        />
        <Route
          path="/admin/doses"
          element={
            <Suspense fallback={<PageSkeleton variant="list" />}>
              <AdminDosesPage />
            </Suspense>
          }
        />
        <Route
          path="/admin/doses/products/:id"
          element={
            <Suspense fallback={<PageSkeleton variant="detail" />}>
              <AdminProductDetailPage />
            </Suspense>
          }
        />
        <Route
          path="/admin/orders"
          element={
            <Suspense fallback={<PageSkeleton variant="list" />}>
              <AdminOrdersPage />
            </Suspense>
          }
        />
        <Route
          path="/admin/traces"
          element={
            <Suspense fallback={<PageSkeleton variant="dashboard" />}>
              <AdminObservabilityPage />
            </Suspense>
          }
        />
        <Route
          path="/admin/traces/:traceId"
          element={
            <Suspense fallback={<PageSkeleton variant="detail" />}>
              <AdminTraceDetailPage />
            </Suspense>
          }
        />
        <Route path="/admin/observability" element={<Navigate to="/admin/traces" replace />} />
        <Route
          path="/admin/users"
          element={
            <Suspense fallback={<PageSkeleton variant="list" />}>
              <AdminUsersPage />
            </Suspense>
          }
        />
        <Route
          path="/admin/users/:userId"
          element={
            <Suspense fallback={<PageSkeleton variant="detail" />}>
              <AdminUserDetailPage />
            </Suspense>
          }
        />
      </Route>

      {/* ================= SYSTEM ERROR ROUTES ================= */}
      <Route path="/403" element={<ForbiddenPage />} />
      <Route path="/404" element={<NotFoundPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
    </>
  );
};

export default AppRouter;
