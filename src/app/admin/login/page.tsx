'use client';

/**
 * Trang chuyển hướng đăng nhập khu vực Quản trị (Admin Login Redirect) của NooNee Food.
 * Chức năng: Kiểm tra tài khoản hiện tại trong `AuthContext` và tự động điều hướng
 * về đúng trang làm việc theo vai trò (`staff` -> Quản lý đơn hàng, `admin`/`manager` -> Dashboard `/admin`).
 */

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';

/**
 * Component không render giao diện (trả về `null`), chỉ xử lý điều hướng theo phân quyền sau khi đăng nhập.
 */
export default function AdminLoginPage() {
  const router = useRouter();
  const { user } = useAuth();

  // Theo dõi trạng thái người dùng để điều hướng về đúng trang mặc định theo vai trò
  useEffect(() => {
    if (!user) return;
    if (user.role === 'staff') {
      router.replace('/admin/orders');
    } else if (user.role === 'admin' || user.role === 'manager') {
      router.replace('/admin');
    }
  }, [user, router]);

  return null;
}
