/**
 * Route handler cho API khóa (chốt đơn) hoặc mở khóa phòng đặt đơn nhóm (Group Order).
 * Chỉ trưởng nhóm (host) mới có quyền thực hiện thao tác này.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getGroupOrderByCode, lockGroupOrder, unlockGroupOrder, isDatabaseError } from '@/lib/db';
import { resolveLiveUser, AuthError } from '@/lib/auth';

// Luôn chạy động trên server để kiểm tra quyền và trạng thái khóa mới nhất
export const dynamic = 'force-dynamic';

/**
 * Xử lý yêu cầu POST `/api/group/[code]/lock`:
 * - Xác thực người dùng (`resolveLiveUser`) và đối chiếu `hostUserId` của phòng nhóm.
 * - Hỗ trợ `action: 'unlock'` để mở lại cho chọn món, mặc định là `'lock'` để chốt đơn thanh toán.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await params;
    if (!code) {
      return NextResponse.json(
        { success: false, message: 'Mã nhóm không hợp lệ' },
        { status: 400 }
      );
    }

    // Xác thực tài khoản đang hoạt động
    let authUser;
    try {
      authUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    // Kiểm tra nhóm tồn tại và xác minh người gọi chính là trưởng nhóm
    const group = await getGroupOrderByCode(code);
    if (!group) {
      return NextResponse.json(
        { success: false, message: 'Không tìm thấy nhóm đặt đơn này' },
        { status: 404 }
      );
    }
    if (group.hostUserId !== authUser.id) {
      return NextResponse.json({ success: false, message: 'Chỉ trưởng nhóm có quyền này' }, { status: 403 });
    }

    // Đọc body tùy chọn (cho phép gọi POST không có body khi mặc định là chốt đơn)
    let body: any = {};
    const rawBody = await request.text();
    if (rawBody.trim()) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        return NextResponse.json({ success: false, message: 'Dữ liệu JSON không hợp lệ' }, { status: 400 });
      }
    }

    const action = body?.action || 'lock';
    const requesterMemberId = group.members.find(m => m.userId === authUser.id && m.isHost)?.id;

    // Xử lý mở khóa phòng nhóm để các thành viên tiếp tục thêm/sửa món
    if (action === 'unlock') {
      const res = await unlockGroupOrder(code, requesterMemberId, authUser.id);
      if (!res.success) {
        const status = res.notFound ? 404 : res.status || 400;
        return NextResponse.json(
          { success: false, message: res.message },
          { status }
        );
      }
      return NextResponse.json({
        success: true,
        data: res.group,
        message: 'Đã mở khóa nhóm, mọi người có thể tiếp tục chọn món.',
      });
    }

    // Mặc định: khóa/chốt đơn nhóm để trưởng nhóm tiến hành thanh toán
    const res = await lockGroupOrder(code, requesterMemberId, authUser.id);
    if (!res.success) {
      const status = res.notFound ? 404 : res.status || 400;
      return NextResponse.json(
        { success: false, message: res.message },
        { status }
      );
    }

    return NextResponse.json({
      success: true,
      data: res.group,
      message: 'Đã chốt đơn nhóm thành công! Trưởng nhóm có thể tiến hành thanh toán.',
    });
  } catch (error: any) {
    console.error('Error locking group order:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, message: 'Đã xảy ra lỗi khi chốt đơn nhóm' },
      { status: 500 }
    );
  }
}
