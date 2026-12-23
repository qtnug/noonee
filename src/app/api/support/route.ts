/**
 * API Route quản lý tin nhắn hỗ trợ và khiếu nại gắn với đơn hàng.
 * Thuộc tính năng Trung tâm hỗ trợ khách hàng / Chat CSKH của NooNee Food.
 * - GET: Lấy lịch sử tin nhắn hỗ trợ theo `orderCode` hoặc `userId` (kiểm tra quyền sở hữu đơn hàng).
 * - POST: Gửi tin nhắn hỗ trợ/khiếu nại mới, chống giả mạo vai trò `admin` từ phía client.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSupportMessages, createSupportMessage, getOrderByCode, isDatabaseError } from '@/lib/db';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { resolveLiveUser, AuthError } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * GET /api/support
 * Lấy danh sách tin nhắn hỗ trợ. Admin có thể tra cứu theo `userId` bất kỳ; khách hàng chỉ xem được hội thoại của đơn mình sở hữu.
 */
export async function GET(request: NextRequest) {
  try {
    let authUser;
    try {
      authUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }
    const { searchParams } = new URL(request.url);
    const orderCode = searchParams.get('orderCode') || undefined;
    const userIdParam = searchParams.get('userId');
    const userId = authUser.role === 'admin' ? (userIdParam ? parseInt(userIdParam) : undefined) : authUser.id;
    if (authUser.role !== 'admin' && orderCode) {
      const order = await getOrderByCode(orderCode);
      if (!order || order.userId !== authUser.id) return NextResponse.json({ success: false, message: 'Không có quyền xem hội thoại này' }, { status: 403 });
    }

    const messages = await getSupportMessages({ orderCode, userId });
    return NextResponse.json({ success: true, data: messages });
  } catch (error: any) {
    console.error('Error fetching support messages:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi khi tải tin nhắn hỗ trợ' }, { status: 500 });
  }
}

/**
 * POST /api/support
 * Gửi tin nhắn hỗ trợ hoặc phản hồi từ CSKH/Admin cho một đơn hàng cụ thể.
 */
export async function POST(request: NextRequest) {
  try {
    // Giới hạn tần suất gửi tin nhắn hỗ trợ theo IP (tối đa 20 tin/phút)
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`support:${ip}`, 20, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Bạn đang gửi tin nhắn quá nhanh. Vui lòng chờ giây lát.' },
        { status: 429 }
      );
    }

    const body = await request.json();
    const { orderCode, senderRole, senderName, message, isComplaint } = body;

    if (!senderName || !message || !String(message).trim()) {
      return NextResponse.json(
        { success: false, message: 'Vui lòng nhập nội dung tin nhắn hoặc khiếu nại' },
        { status: 400 }
      );
    }

    // Ngăn chặn giả mạo vai trò người gửi:
    // Chỉ tài khoản đã xác thực role === 'admin' mới được phép gửi tin nhắn với senderRole === 'admin'
    let authUser;
    try {
      authUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }
    let resolvedRole: 'admin' | 'customer' = 'customer';
    if (senderRole === 'admin' && authUser.role === 'admin') {
      resolvedRole = 'admin';
    }

    // Bắt buộc phải có mã đơn hàng hợp lệ và thuộc quyền sở hữu khi khách hàng gửi yêu cầu hỗ trợ
    const cleanOrderCode = orderCode ? String(orderCode).trim().replace(/^#+/, '') : '';
    if (resolvedRole === 'customer' && !cleanOrderCode) {
      return NextResponse.json(
        { success: false, message: 'Vui lòng chọn hoặc nhập mã đơn hàng trước khi gửi yêu cầu hỗ trợ' },
        { status: 400 }
      );
    }
    if (resolvedRole === 'customer') {
      const order = await getOrderByCode(cleanOrderCode);
      if (!order || order.userId !== authUser.id) return NextResponse.json({ success: false, message: 'Không có quyền gửi tin nhắn cho đơn này' }, { status: 403 });
    }

    // Nếu Admin trả lời theo mã đơn hàng, gắn userId đích theo chủ đơn hàng đó để khách hàng nhận được phản hồi
    let resolvedUserId = authUser.id;
    if (resolvedRole === 'admin' && cleanOrderCode) {
      const order = await getOrderByCode(cleanOrderCode);
      if (!order) return NextResponse.json({ success: false, message: 'Không tìm thấy đơn hàng' }, { status: 404 });
      resolvedUserId = order.userId || authUser.id;
    }

    const newMsg = await createSupportMessage({
      orderCode: cleanOrderCode || null,
      userId: resolvedUserId,
      senderRole: resolvedRole,
      senderName: String(senderName).trim(),
      message: String(message).trim(),
      isComplaint: Boolean(isComplaint),
    });

    return NextResponse.json({ success: true, data: newMsg }, { status: 201 });
  } catch (error: any) {
    console.error('Error creating support message:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi khi gửi tin nhắn hỗ trợ' }, { status: 500 });
  }
}
