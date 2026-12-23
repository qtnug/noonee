/**
 * Route handler cho API tạo mới phòng đặt đơn nhóm (Group Order) trên NooNee Food.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createGroupOrder, isDatabaseError } from '@/lib/db';
import { resolveLiveUser, AuthError } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { normalizeBranchId } from '@/lib/cartUtils';
import { sanitizeText } from '@/lib/security';

// Luôn tạo phòng nhóm mới động trên server
export const dynamic = 'force-dynamic';

/**
 * Xử lý yêu cầu POST `/api/group/create`:
 * - Áp dụng rate limit 10 phòng/phút theo IP để chống spam tạo phòng.
 * - Yêu cầu người dùng đăng nhập (`resolveLiveUser`).
 * - Chuẩn hóa tên trưởng nhóm và mã chi nhánh, tạo phòng mới trong DB và trả về mã phòng cùng `memberId` trưởng nhóm.
 */
export async function POST(request: NextRequest) {
  try {
    // Giới hạn tần suất tạo phòng nhóm theo IP
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`group-create:${ip}`, 10, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Bạn đang tạo phòng nhóm quá nhanh. Vui lòng thử lại sau.' },
        { status: 429 }
      );
    }

    // Xác thực tài khoản người tạo phòng
    let authUser;
    try {
      authUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    // Đọc JSON body tùy chọn (cho phép gọi POST với body rỗng)
    let body: any = {};
    const rawBody = await request.text();
    if (rawBody.trim()) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        return NextResponse.json({ success: false, message: 'Dữ liệu JSON không hợp lệ' }, { status: 400 });
      }
    }

    // Xác định tên trưởng nhóm (ưu tiên tên truyền lên, fallback về tên tài khoản) và chi nhánh
    const hostUserId = authUser.id;
    const hostName =
      sanitizeText(body?.hostName, 80) ||
      sanitizeText(authUser.fullName || authUser.username, 80) ||
      'Trưởng nhóm';
    const branchId = normalizeBranchId(body?.branchId);

    // Khởi tạo phòng đặt đơn nhóm trong SQL Server và lấy thông tin thành viên trưởng nhóm đầu tiên
    const group = await createGroupOrder({ hostName, hostUserId, branchId });
    const hostMember = group.members[0];

    return NextResponse.json({
      success: true,
      data: group,
      memberId: hostMember?.id,
      message: 'Tạo nhóm đặt món thành công!',
    });
  } catch (error: any) {
    console.error('Error creating group order:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, message: 'Đã xảy ra lỗi khi tạo nhóm đặt đơn' },
      { status: 500 }
    );
  }
}
