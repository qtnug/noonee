import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { resolveSessionState } from '@/lib/authHelpers';
import { getUserById, isDatabaseError } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const payload = authenticateRequest(request);
    const hasAuthCookie = Boolean(request.cookies.get('auth_token')?.value);
    const hasLegacyCookie = Boolean(request.cookies.get('token')?.value);

    const resolution = await resolveSessionState({
      payload,
      hasAnyAuthCookie: hasAuthCookie || hasLegacyCookie,
      fetchUserById: getUserById,
    });

    const res = NextResponse.json(resolution.body, { status: resolution.status });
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
