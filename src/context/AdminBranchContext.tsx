'use client';

/**
 * Context quản lý cơ sở (chi nhánh) đang xem trong khu vực quản trị (Admin Portal) của NooNee Food.
 * Cho phép admin tổng chuyển đổi giữa tất cả cơ sở hoặc từng cơ sở riêng (1, 2) và lưu vào localStorage,
 * đồng thời khóa cứng theo chi nhánh được phân công đối với tài khoản quản lý (manager) và nhân viên (staff).
 */

import React, { createContext, useContext, useState, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';

/** Kiểu định danh cơ sở lọc dữ liệu trong trang quản trị ('all' = tất cả, '1' = CS1, '2' = CS2). */
export type AdminBranch = 'all' | '1' | '2';

/** Kiểu dữ liệu cung cấp bởi AdminBranchContext. */
interface AdminBranchContextType {
  adminBranch: AdminBranch;
  setAdminBranch: (branch: AdminBranch) => void;
  canSwitchBranch: boolean;
}

const AdminBranchContext = createContext<AdminBranchContextType>({
  adminBranch: 'all',
  setAdminBranch: () => {},
  canSwitchBranch: true,
});

/**
 * Provider cung cấp trạng thái cơ sở đang lọc cho toàn bộ giao diện quản trị.
 * Áp dụng quy tắc phân quyền: manager/staff bị khóa ở đúng branchId của mình.
 */
export function AdminBranchProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [adminBranchState, setAdminBranchState] = useState<AdminBranch>('all');

  // Khóa quyền chuyển cơ sở nếu người dùng có vai trò manager hoặc staff
  const isBranchLocked = user?.role === 'manager' || user?.role === 'staff';
  const lockedBranch: AdminBranch = user?.branchId === 2 ? '2' : '1';

  // Khôi phục lựa chọn cơ sở trước đó từ localStorage đối với tài khoản admin được phép chuyển cơ sở
  useEffect(() => {
    if (isBranchLocked) return;
    try {
      const saved = localStorage.getItem('noonee_admin_branch') as AdminBranch;
      if (saved && (saved === 'all' || saved === '1' || saved === '2')) {
        setAdminBranchState(saved);
      }
    } catch {
      // Bỏ qua lỗi truy cập localStorage (ví dụ chế độ riêng tư)
    }
  }, [isBranchLocked]);

  // Cập nhật cơ sở đang chọn và lưu xuống localStorage (bỏ qua nếu tài khoản bị khóa cơ sở)
  const setAdminBranch = (branch: AdminBranch) => {
    if (isBranchLocked) return;
    setAdminBranchState(branch);
    try {
      localStorage.setItem('noonee_admin_branch', branch);
    } catch {
      // Bỏ qua lỗi truy cập localStorage
    }
  };

  // Cơ sở hiệu lực thực tế: ưu tiên cơ sở bị khóa theo phân quyền trước lựa chọn thủ công
  const effectiveBranch: AdminBranch = isBranchLocked ? lockedBranch : adminBranchState;

  return (
    <AdminBranchContext.Provider
      value={{
        adminBranch: effectiveBranch,
        setAdminBranch,
        canSwitchBranch: !isBranchLocked,
      }}
    >
      {children}
    </AdminBranchContext.Provider>
  );
}

/**
 * Hook truy cập cơ sở quản trị hiện tại và hàm chuyển đổi cơ sở.
 */
export function useAdminBranch() {
  return useContext(AdminBranchContext);
}
