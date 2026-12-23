/**
 * API Route thống kê doanh thu và đơn hàng quản trị (`GET /api/admin/stats`).
 * Thuộc tính năng Báo cáo & Thống kê của NooNee Food: trả về số liệu tổng hợp theo khoảng thời gian và cơ sở.
 * Quy tắc phân quyền: Admin xem được mọi khoảng thời gian và cơ sở; Manager chỉ xem được doanh thu hôm nay của cơ sở mình.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAdminStats } from '@/lib/db';
import { resolveLiveUser, AuthError } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * Lấy dữ liệu thống kê quản trị theo tham số `period` và `branch` trên URL, áp dụng ràng buộc theo vai trò.
 */
export async function GET(request: NextRequest) {
  try {
    // Xác thực tài khoản nội bộ đang đăng nhập
    let liveUser;
    try {
      liveUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    // Chỉ Admin hoặc Quản lý mới được quyền xem thống kê doanh thu
    if (liveUser.role !== 'admin' && liveUser.role !== 'manager') {
      return NextResponse.json(
        { success: false, message: 'Bạn không có quyền xem thống kê doanh thu' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    let period = (searchParams.get('period') || 'all') as any;
    const branchParam = searchParams.get('branch');
    let branchId: number | 'all' = branchParam === 'all' || !branchParam ? 'all' : parseInt(branchParam);

    // Quản lý chi nhánh CHỈ được xem doanh thu hôm nay của đúng cơ sở được phân công
    if (liveUser.role === 'manager') {
      period = 'today';
      branchId = liveUser.branchId || 1;
    }

    const stats = await getAdminStats(period, branchId);
    return NextResponse.json({ success: true, data: stats });
  } catch (error: any) {
    console.error('Error fetching admin stats:', error);
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi khi lấy thống kê quản trị' }, { status: 500 });
  }
}
