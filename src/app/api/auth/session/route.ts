/**
 * @fileoverview API Route kiểm tra và đồng bộ phiên đăng nhập hiện tại (`GET /api/auth/session`).
 * Đối chiếu JWT trong cookie với dữ liệu người dùng thực tế trong SQL Server (trạng thái khóa,
 * phiên bản token, vai trò, số dư ví) và tự dọn cookie nếu phiên không còn hợp lệ.
 */
import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { resolveSessionState } from '@/lib/authHelpers';
import { getUserById, isDatabaseError } from '@/lib/db';

// Luôn chạy động ở mỗi request để đảm bảo trạng thái phiên luôn mới nhất
export const dynamic = 'force-dynamic';

/**
 * Kiểm tra phiên đăng nhập của người dùng hiện tại và trả về thông tin tài khoản mới nhất.
 * Nếu cookie bị thu hồi, hết hạn hoặc tài khoản bị khóa, phản hồi sẽ yêu cầu xóa cookie xác thực.
 */
export async function GET(request: NextRequest) {
  try {
    // Giải mã JWT từ cookie và ghi nhận xem trình duyệt có gửi cookie xác thực hay không
    const payload = authenticateRequest(request);
    const hasAuthCookie = Boolean(request.cookies.get('auth_token')?.value);
    const hasLegacyCookie = Boolean(request.cookies.get('token')?.value);

    // Đối chiếu payload JWT với bản ghi người dùng trong SQL Server
    const resolution = await resolveSessionState({
      payload,
      hasAnyAuthCookie: hasAuthCookie || hasLegacyCookie,
      fetchUserById: getUserById,
    });

    const res = NextResponse.json(resolution.body, { status: resolution.status });
    // Xóa cookie xác thực nếu phiên không hợp lệ, hết hạn hoặc tokenVersion không khớp
    if (resolution.clearAuthCookies) {
      if (hasAuthCookie || !hasLegacyCookie) {
        res.cookies.delete('auth_token');
      }
      if (hasLegacyCookie) {
        res.cookies.delete('token');
      }
    }
    return res;
  } catch (error: any) {
    console.error('Session GET error:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, message: 'Không thể kiểm tra phiên đăng nhập' },
      { status: 500 }
    );
  }
}
