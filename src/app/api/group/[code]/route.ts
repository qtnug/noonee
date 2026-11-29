import { NextRequest, NextResponse } from 'next/server';
import { getGroupOrderByCode, isDatabaseError } from '@/lib/db';
import { authenticateRequest } from '@/lib/auth';
import { checkRateLimit, getClientIp, getRateLimitHeaders } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  try {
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

    const group = await getGroupOrderByCode(code);
    if (!group) {
      return NextResponse.json(
        { success: false, message: 'Không tìm thấy nhóm đặt đơn này' },
        { status: 404 }
      );
    }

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
