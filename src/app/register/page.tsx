'use client';

/**
 * Trang đăng ký tài khoản (RegisterPage).
 * Thuộc tính năng: Xác thực & Điều hướng người dùng của NooNee Food.
 * Đóng vai trò trang chuyển hướng: nếu đã đăng nhập thì đưa về trang phù hợp theo vai trò,
 * nếu chưa đăng nhập thì chuyển sang `/login?mode=register` kèm đường dẫn redirect an toàn.
 */

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { sanitizeRedirectPath } from '@/lib/authHelpers';
import {
  CiRedo as Loader2,
} from 'react-icons/ci';

/**
 * Component con đọc tham số `redirect` / `returnUrl` trên URL và thực hiện điều hướng tự động.
 */
function RegisterRedirectContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();

  // Làm sạch đường dẫn chuyển hướng để tránh lỗ hổng Open Redirect
  const rawRedirect = searchParams.get('redirect') || searchParams.get('returnUrl') || '';
  const safeRedirect = sanitizeRedirectPath(rawRedirect);

  // Kiểm tra trạng thái đăng nhập và phân quyền điều hướng theo vai trò tài khoản
  useEffect(() => {
    if (user) {
      if (user.role === 'staff') {
        router.replace(safeRedirect || '/admin/orders');
      } else if (user.role === 'admin' || user.role === 'manager') {
        router.replace(safeRedirect || '/admin');
      } else {
        router.replace(safeRedirect || '/');
      }
    } else {
      // Chưa đăng nhập: chuyển sang trang đăng nhập ở chế độ đăng ký (mode=register)
      const target = safeRedirect
        ? `/login?mode=register&redirect=${encodeURIComponent(safeRedirect)}`
        : '/login?mode=register';
      router.replace(target);
    }
  }, [user, router, safeRedirect]);

  return (
    <div className="min-h-[70vh] flex flex-col items-center justify-center space-y-3">
      <Loader2 className="w-8 h-8 animate-spin text-[#A30029]" />
      <p className="text-[14px] text-gray-600 font-medium">Đang chuyển hướng...</p>
    </div>
  );
}

/**
 * Component trang `/register` bọc `RegisterRedirectContent` trong `Suspense`
 * theo yêu cầu của Next.js App Router khi dùng `useSearchParams`.
 */
export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[70vh] flex flex-col items-center justify-center space-y-3">
          <Loader2 className="w-8 h-8 animate-spin text-[#A30029]" />
          <p className="text-[14px] text-gray-600 font-medium">Đang chuyển hướng...</p>
        </div>
      }
    >
      <RegisterRedirectContent />
    </Suspense>
  );
}
