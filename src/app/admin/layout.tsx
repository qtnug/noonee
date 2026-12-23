/**
 * Layout dành riêng cho phân hệ Quản trị (/admin/*) của NooNee Food.
 * Chịu trách nhiệm kiểm tra phân quyền truy cập (AdminGuard), cung cấp ngữ cảnh chọn chi nhánh
 * làm việc (AdminBranchProvider) và hiển thị khung điều hướng quản trị (AdminLayoutShell).
 */

import React from 'react';
import AdminGuard from '@/components/AdminGuard';
import AdminLayoutShell from '@/components/AdminLayoutShell';
import { AdminBranchProvider } from '@/context/AdminBranchContext';

// Tiêu đề trang cho khu vực quản trị
export const metadata = {
  title: 'Quản trị hệ thống NooNee - Workspace',
};

/**
 * Component AdminLayout bọc toàn bộ các trang quản trị con.
 * @param children Nội dung từng trang quản trị (Tổng quan, Đơn hàng, Sản phẩm, v.v.).
 */
export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    /* Kiểm tra quyền Admin/Manager trước khi cho phép hiển thị giao diện quản trị */
    <AdminGuard>
      {/* Quản lý chi nhánh đang được lọc trong bảng điều khiển quản trị */}
      <AdminBranchProvider>
        <AdminLayoutShell>{children}</AdminLayoutShell>
      </AdminBranchProvider>
    </AdminGuard>
  );
}
