import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { parseOrderCodeFromMemo } from '@/lib/sepay';
import { markOrderPaid, getOrderByCode, isDatabaseError } from '@/lib/db';
import { checkRateLimit, getClientIp, getRateLimitHeaders } from '@/lib/rateLimit';

function safeTokenEquals(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`sepay_wh:${ip}`, 30, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Quá nhiều yêu cầu webhook' },
        { status: 429, headers: getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs) }
      );
    }

    // 1. Strict verification of SePay API Key / Token (C9)
    const expectedToken = process.env.SEPAY_API_TOKEN;
    if (!expectedToken || expectedToken === 'demo_sepay_token' || expectedToken.trim() === '') {
      console.error('[Sepay Webhook] SEPAY_API_TOKEN is not configured securely');
      return NextResponse.json(
        { success: false, message: 'Cổng thanh toán chưa được cấu hình khóa bảo mật' },
        { status: 500 }
      );
    }

    const authHeader = (request.headers.get('authorization') || '').trim();
    // Sepay sends authorization as "Apikey <TOKEN>" (case-insensitive prefix) or raw token
    const tokenFromHeader = /^apikey\s+/i.test(authHeader)
      ? authHeader.replace(/^apikey\s+/i, '').trim()
      : authHeader;

    if (!tokenFromHeader || !safeTokenEquals(tokenFromHeader, expectedToken.trim())) {
      console.warn('[Sepay Webhook] Unauthorized: Token mismatch');
      return NextResponse.json(
        { success: false, message: 'Sai mã xác thực SePay API Key (Unauthorized)' },
        { status: 401 }
      );
    }

    let payload: any;
    try {
      payload = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Dữ liệu JSON webhook không hợp lệ' }, { status: 400 });
    }

    if (!payload || typeof payload !== 'object') {
      return NextResponse.json({ success: false, message: 'Payload webhook không hợp lệ' }, { status: 400 });
    }

    if (payload.transferType && String(payload.transferType).toLowerCase() !== 'in') {
      return NextResponse.json({ success: true, ignored: true, message: 'Bỏ qua giao dịch không phải tiền vào' });
    }

    const configuredAcc = (process.env.SEPAY_BANK_ACCOUNT || '').replace(/[^a-zA-Z0-9]/g, '');
    if (configuredAcc && payload.accountNumber) {
      const incomingAcc = String(payload.accountNumber).replace(/[^a-zA-Z0-9]/g, '');
      if (incomingAcc && incomingAcc !== configuredAcc) {
        return NextResponse.json({ success: false, message: 'Số tài khoản thụ hưởng không khớp cấu hình' }, { status: 400 });
      }
    }
    console.log('[Sepay Webhook Received]:', {
      id: payload.id,
      gateway: payload.gateway,
      amount: payload.transferAmount || payload.amount,
      content: payload.content,
    });

    const content = String(payload.content || payload.description || payload.code || '');
    let orderCode = parseOrderCodeFromMemo(content);

    if (!orderCode) {
      return NextResponse.json({
        success: true,
        ignored: true,
        message: 'Không tìm thấy mã đơn hàng (NOONEE...) trong nội dung chuyển khoản',
      });
    }

    let order = await getOrderByCode(orderCode);
    // Fallback: if order not found, check underscore / non-underscore variations
    if (!order) {
      if (orderCode.includes('_')) {
        order = await getOrderByCode(orderCode.replace('_', ''));
        if (order) orderCode = order.orderCode;
      } else if (orderCode.startsWith('NOONEE')) {
        const withUnderscore = 'NOONEE_' + orderCode.slice(6);
        order = await getOrderByCode(withUnderscore);
        if (order) orderCode = order.orderCode;
      }
    }

    if (!order) {
      return NextResponse.json({
        success: true,
        ignored: true,
        message: `Không tìm thấy đơn hàng ${orderCode}`,
      });
    }

    // Check if order is already cancelled or already paid
    if (order.status === 'Cancelled') {
      return NextResponse.json({
        success: true,
        ignored: true,
        message: `Đơn hàng ${orderCode} đã bị hủy trước đó`,
        orderCode,
      });
    }

    if (order.paymentStatus === 'Paid') {
      return NextResponse.json({
        success: true,
        message: `Đơn hàng ${orderCode} đã được thanh toán trước đó`,
        orderCode,
      });
    }

    // Verify transfer amount strictly (H3)
    const transferAmount = Number(payload.transferAmount || payload.amount || 0);
    if (transferAmount < order.totalAmount) {
      console.warn(`[Sepay] Underpaid: Received ${transferAmount}, expected ${order.totalAmount} for order ${orderCode}`);
      return NextResponse.json({
        success: false,
        message: `Số tiền chuyển khoản (${transferAmount}đ) không đủ so với tổng tiền đơn hàng (${order.totalAmount}đ)`,
      }, { status: 400 });
    }

    // Atomically mark paymentStatus = 'Paid' without clobbering concurrent Orders.status transitions
    const updated = await markOrderPaid(orderCode);
    if (!updated) {
      const latest = await getOrderByCode(orderCode);
      if (latest?.status === 'Cancelled') {
        return NextResponse.json(
          { success: false, message: `Đơn hàng ${orderCode} đã bị hủy trước khi xác nhận thanh toán`, orderCode },
          { status: 409 }
        );
      }
      if (latest?.paymentStatus === 'Paid') {
        return NextResponse.json({
          success: true,
          message: `Đơn hàng ${orderCode} đã được thanh toán trước đó`,
          orderCode,
        });
      }
      return NextResponse.json({ success: false, message: 'Không cập nhật được trạng thái thanh toán' }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: `Đã xác nhận thanh toán thành công cho đơn hàng ${orderCode}`,
      orderCode,
    });
  } catch (error: any) {
    console.error('[Sepay Webhook Error]:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi xử lý webhook' }, { status: 500 });
  }
}
