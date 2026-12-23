/**
 * API Route xem nhật ký thao tác hệ thống quản trị (`GET /api/admin/logs`).
 * Thuộc tính năng Giám sát & Nhật ký hoạt động của NooNee Food:
 * chỉ cho phép Admin (xem tất cả hoặc lọc theo cơ sở) và Manager (chỉ xem cơ sở của mình).
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAdminLogs } from '@/lib/db';
import { resolveLiveUser, AuthError } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * Lấy danh sách tối đa 150 bản ghi nhật ký thao tác quản trị mới nhất theo quyền và cơ sở.
 */
export async function GET(request: NextRequest) {
  try {
    // Xác thực người dùng nội bộ đang đăng nhập từ phiên/token
    let liveUser;
    try {
      liveUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    // Chỉ Admin hoặc Quản lý mới được phép xem nhật ký hệ thống
    if (liveUser.role !== 'admin' && liveUser.role !== 'manager') {
      return NextResponse.json({ success: false, message: 'Không có quyền xem nhật ký hệ thống' }, { status: 403 });
    }

    // Quản lý chỉ xem được nhật ký tại cơ sở mình phụ trách; Admin có thể chọn theo cơ sở hoặc xem toàn bộ
    const { searchParams } = new URL(request.url);
    const branchParam = searchParams.get('branchId');
    const branchId =
      liveUser.role === 'manager'
        ? liveUser.branchId || 1
        : branchParam && branchParam !== 'all'
        ? parseInt(branchParam, 10)
        : null;

    const logs = await getAdminLogs(branchId, 150);
    return NextResponse.json({ success: true, data: logs });
  } catch (error) {
    console.error('GET /api/admin/logs error:', error);
    return NextResponse.json({ success: false, message: 'Lỗi tải nhật ký hệ thống' }, { status: 500 });
  }
}
