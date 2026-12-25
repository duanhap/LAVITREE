import React from 'react';
import { DoseApprovalTab } from '@/features/products/components/DoseApprovalTab';

/** Trang duyệt liều của chuyên gia: cùng danh sách với tab "Duyệt liều" ở Kho thuốc, không có giá và tồn kho. */
export const AdminDosesPage: React.FC = () => (
  <div className="space-y-4">
    <h1 className="text-2xl font-bold tracking-tight text-foreground">Duyệt liều thuốc</h1>
    <DoseApprovalTab productPath="/admin/doses/products" />
  </div>
);

export default AdminDosesPage;
