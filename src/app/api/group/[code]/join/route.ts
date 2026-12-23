/**
 * Route handler cho API tham gia phòng đặt đơn nhóm (Group Order) theo mã phòng `code`.
 */
import { NextRequest, NextResponse } from 'next/server';
import { joinGroupOrder, isDatabaseError } from '@/lib/db';
import { resolveLiveUser, AuthError } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { sanitizeText } from '@/lib/security';

// Luôn xử lý động vì trạng thái thành viên nhóm thay đổi theo thời gian thực
export const dynamic = 'force-dynamic';

/**
 * Xử lý yêu cầu POST `/api/group/[code]/join`:
 * - Áp dụng rate limit 30 lượt/phút theo IP và yêu cầu đăng nhập (`resolveLiveUser`).
 * - Làm sạch tên hiển thị từ body hoặc hồ sơ tài khoản rồi thêm/cập nhật thành viên vào phòng nhóm.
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

    // Giới hạn tần suất tham gia phòng theo IP
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`group-join:${ip}`, 30, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Thao tác quá nhanh, vui lòng thử lại sau.' },
        { status: 429 }
      );
    }

    // Xác thực người dùng đang hoạt động
    let authUser;
    try {
      authUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    // Parse JSON body
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Dữ liệu JSON không hợp lệ' }, { status: 400 });
    }

    // Chuẩn hóa tên hiển thị (tối đa 80 ký tự) và memberId tùy chọn dùng khi khôi phục phiên
    const name = sanitizeText(body?.name || authUser.fullName || authUser.username || '', 80);
    const memberId = typeof body?.memberId === 'string' ? body.memberId.trim().slice(0, 80) : undefined;
    const userId = authUser.id;

    if (!name) {
      return NextResponse.json(
        { success: false, message: 'Vui lòng cập nhật họ tên tài khoản để tham gia nhóm' },
        { status: 400 }
      );
    }

    // Ghi nhận thành viên tham gia vào cơ sở dữ liệu
    const result = await joinGroupOrder(code, name, userId, memberId);
    if (!result.success) {
      const status = result.notFound ? 404 : result.status || 400;
      return NextResponse.json(
        { success: false, message: result.message },
        { status }
      );
    }

    return NextResponse.json({
      success: true,
      data: result.group,
      member: result.member,
      message: 'Tham gia nhóm thành công!',
    });
  } catch (error: any) {
    console.error('Error joining group order:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, message: 'Đã xảy ra lỗi khi tham gia nhóm' },
      { status: 500 }
    );
  }
}
