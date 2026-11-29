import { NextRequest, NextResponse } from 'next/server';
import { createGroupOrder, isDatabaseError } from '@/lib/db';
import { resolveLiveUser, AuthError } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { normalizeBranchId } from '@/lib/cartUtils';
import { sanitizeText } from '@/lib/security';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`group-create:${ip}`, 10, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Bạn đang tạo phòng nhóm quá nhanh. Vui lòng thử lại sau.' },
        { status: 429 }
      );
    }

    let authUser;
    try {
      authUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    let body: any = {};
    const rawBody = await request.text();
    if (rawBody.trim()) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        return NextResponse.json({ success: false, message: 'Dữ liệu JSON không hợp lệ' }, { status: 400 });
      }
    }

    const hostUserId = authUser.id;
    const hostName =
      sanitizeText(body?.hostName, 80) ||
      sanitizeText(authUser.fullName || authUser.username, 80) ||
      'Trưởng nhóm';
    const branchId = normalizeBranchId(body?.branchId);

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
