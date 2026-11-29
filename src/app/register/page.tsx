'use client';

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { sanitizeRedirectPath } from '@/lib/authHelpers';
import {
  CiRedo as Loader2,
} from 'react-icons/ci';

function RegisterRedirectContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();

  const rawRedirect = searchParams.get('redirect') || searchParams.get('returnUrl') || '';
  const safeRedirect = sanitizeRedirectPath(rawRedirect);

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
