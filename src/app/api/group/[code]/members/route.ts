/**
 * Route handler cho API xóa thành viên khỏi phòng đặt đơn nhóm (Group Order).
 * Hỗ trợ trưởng nhóm xóa thành viên hoặc thành viên tự rời khỏi nhóm (tùy quy tắc trong `removeGroupMember`).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getGroupOrderByCode, removeGroupMember, isDatabaseError } from '@/lib/db';
import { resolveLiveUser, AuthError } from '@/lib/auth';

// Luôn chạy động để kiểm tra phiên đăng nhập và trạng thái thành viên hiện tại
export const dynamic = 'force-dynamic';

/**
 * Xử lý yêu cầu POST `/api/group/[code]/members`:
 * - Xác thực người dùng (`resolveLiveUser`).
 * - Kiểm tra người gửi thuộc phòng nhóm và khớp `requesterMemberId` (nếu có).
 * - Gọi `removeGroupMember` để xóa thành viên `memberIdToRemove` khỏi nhóm.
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

    // Parse dữ liệu JSON đầu vào
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Dữ liệu JSON không hợp lệ' }, { status: 400 });
    }
    const { memberIdToRemove, requesterMemberId } = body || {};

    const group = await getGroupOrderByCode(code);
    if (!group) {
      return NextResponse.json({ success: false, message: 'Không tìm thấy nhóm đặt đơn này' }, { status: 404 });
    }

    // Xác minh người gửi là thành viên trong nhóm và không giả mạo ID thành viên yêu cầu
    const requester = group.members.find(m => m.userId === authUser.id);
    if (!requester || (requesterMemberId && requesterMemberId !== requester.id)) {
      return NextResponse.json({ success: false, message: 'Không có quyền xóa thành viên' }, { status: 403 });
    }

    if (!memberIdToRemove) {
      return NextResponse.json(
        { success: false, message: 'Thiếu thông tin thành viên cần xóa' },
        { status: 400 }
      );
    }

    // Thực hiện xóa thành viên và món của thành viên đó trong DB
    const res = await removeGroupMember(code, String(memberIdToRemove), requester.id);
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
      message: 'Đã xóa thành viên khỏi nhóm thành công.',
    });
  } catch (error: any) {
    console.error('Error removing group member:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, message: 'Đã xảy ra lỗi khi xóa thành viên' },
      { status: 500 }
    );
  }
}
