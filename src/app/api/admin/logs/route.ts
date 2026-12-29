/**
 * API Route xem và lọc nhật ký thao tác hệ thống quản trị (`GET /api/admin/logs`).
 * Chỉ cho phép Admin (xem tất cả hoặc lọc theo cơ sở) và Manager (chỉ xem cơ sở của mình).
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAdminLogs } from '@/lib/db';
import { resolveLiveUser, AuthError } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    let liveUser;
    try {
      liveUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    if (liveUser.role !== 'admin' && liveUser.role !== 'manager') {
      return NextResponse.json({ success: false, message: 'Không có quyền xem nhật ký hệ thống' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const branchParam = searchParams.get('branchId');
    const branchId =
      liveUser.role === 'manager'
        ? liveUser.branchId || 1
        : branchParam && branchParam !== 'all'
          ? parseInt(branchParam, 10)
          : null;

    const limitParam = parseInt(searchParams.get('limit') || '500', 10);
    const limit = Number.isFinite(limitParam) ? Math.min(Math.max(1, limitParam), 2000) : 500;

    const logs = await getAdminLogs({
      branchId,
      targetType: searchParams.get('targetType'),
      action: searchParams.get('action'),
      role: searchParams.get('role'),
      search: searchParams.get('q') || searchParams.get('search'),
      from: searchParams.get('from'),
      to: searchParams.get('to'),
      limit,
    });

    return NextResponse.json({ success: true, data: logs });
  } catch (error) {
    console.error('GET /api/admin/logs error:', error);
    return NextResponse.json({ success: false, message: 'Lỗi tải nhật ký hệ thống' }, { status: 500 });
  }
}
