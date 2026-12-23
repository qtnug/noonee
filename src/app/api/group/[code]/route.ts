/**
 * Route handler cho API lấy thông tin phòng đặt đơn nhóm (Group Order) theo mã phòng `code`.
 * Phục vụ màn hình phòng đặt đơn nhóm và đồng bộ giỏ hàng giữa các thành viên.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getGroupOrderByCode, isDatabaseError } from '@/lib/db';
import { authenticateRequest } from '@/lib/auth';
import { checkRateLimit, getClientIp, getRateLimitHeaders } from '@/lib/rateLimit';

// Luôn truy vấn dữ liệu mới nhất vì trạng thái đơn nhóm thay đổi liên tục (polling/realtime)
export const dynamic = 'force-dynamic';

/**
 * Xử lý yêu cầu GET `/api/group/[code]`:
 * - Rate limit 60 yêu cầu/phút theo IP.
 * - Truy vấn phòng nhóm theo `code` trong SQL Server.
 * - Nếu người gọi chưa đăng nhập, ẩn `hostUserId` và `userId` của các thành viên để bảo vệ quyền riêng tư.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  try {
    // Giới hạn tần suất truy vấn thông tin phòng nhóm theo IP
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`group_get:${ip}`, 60, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Thao tác quá nhanh, vui lòng thử lại sau.' },
        { status: 429, headers: getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs) }
      );
    }

    const { code } = await params;
    if (!code) {
      return NextResponse.json(
        { success: false, message: 'Mã nhóm không hợp lệ' },
        { status: 400 }
      );
    }

    // Truy vấn thông tin phòng đặt đơn nhóm từ cơ sở dữ liệu
    const group = await getGroupOrderByCode(code);
    if (!group) {
      return NextResponse.json(
        { success: false, message: 'Không tìm thấy nhóm đặt đơn này' },
        { status: 404 }
      );
    }

    // Kiểm tra phiên đăng nhập: chỉ trả về userId nội bộ khi yêu cầu đã được xác thực
    const authUser = authenticateRequest(request);
    const safeGroup = authUser
      ? group
      : {
          ...group,
          hostUserId: null,
          members: (group.members || []).map((m) => ({ ...m, userId: null })),
        };

    return NextResponse.json({
      success: true,
      data: safeGroup,
    });
  } catch (error: any) {
    console.error('Error getting group order:', error);
    // Phân tách lỗi kết nối SQL Server (503) với các lỗi không mong muốn khác (500)
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, message: 'Đã xảy ra lỗi khi tải thông tin nhóm' },
      { status: 500 }
    );
  }
}
