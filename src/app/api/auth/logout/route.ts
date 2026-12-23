/**
 * @fileoverview API Route xử lý đăng xuất (`POST /api/auth/logout`) cho hệ thống NooNee Food.
 * Thực hiện tăng `tokenVersion` trong cơ sở dữ liệu (vô hiệu hóa các JWT cũ) và xóa cookie xác thực.
 */
import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { incrementUserTokenVersion } from '@/lib/db';

/**
 * Đăng xuất tài khoản hiện tại: thu hồi hiệu lực token cũ trên máy chủ và xóa cookie phiên đăng nhập.
 */
export async function POST(request: NextRequest) {
  // Nếu request vẫn còn token hợp lệ, tăng tokenVersion để vô hiệu hóa toàn bộ phiên cũ
  const authUser = authenticateRequest(request);
  if (authUser?.userId) {
    try {
      await incrementUserTokenVersion(authUser.userId);
    } catch {
      // Bỏ qua lỗi cơ sở dữ liệu khi đăng xuất để người dùng vẫn xóa được cookie phía trình duyệt
    }
  }

  // Cấu hình ghi đè cookie với maxAge = 0 để trình duyệt xóa ngay lập tức
  const cookieOptions = {
    path: '/',
    maxAge: 0,
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
  };

  // Xóa cả cookie chuẩn `auth_token` và cookie cũ `token` (nếu còn tồn tại)
  const response = NextResponse.json({ success: true });
  response.cookies.set('auth_token', '', cookieOptions);
  response.cookies.set('token', '', cookieOptions);
  return response;
}
