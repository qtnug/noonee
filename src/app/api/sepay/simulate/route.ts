/**
 * API Route giả lập xác nhận thanh toán VietQR (chỉ dùng cho môi trường dev/sandbox).
 * Thuộc tính năng Thanh toán SePay của NooNee Food.
 * - POST: Đánh dấu một đơn hàng chưa thanh toán thành đã thanh toán (`Paid`) khi cờ giả lập được bật.
 */
import { NextRequest, NextResponse } from 'next/server';
import { markOrderPaid, getOrderByCode, isDatabaseError } from '@/lib/db';
import { isPaymentSimulationEnabled } from '@/lib/sepay';

/**
 * POST /api/sepay/simulate
 * Giả lập webhook thanh toán thành công từ SePay trong môi trường phát triển nội bộ.
 */
export async function POST(request: NextRequest) {
  try {
    // Chỉ cho phép giả lập thanh toán ở môi trường non-production khi NEXT_PUBLIC_ENABLE_PAYMENT_SIMULATION=true
    if (!isPaymentSimulationEnabled()) {
      return NextResponse.json(
        {
          success: false,
          message:
            'Chức năng giả lập thanh toán đang tắt (cần chạy môi trường local dev với NEXT_PUBLIC_ENABLE_PAYMENT_SIMULATION=true)',
        },
        { status: 403 }
      );
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Dữ liệu JSON không hợp lệ' }, { status: 400 });
    }
    const { orderCode, amount } = body || {};

    if (!orderCode) {
      return NextResponse.json({ success: false, message: 'Thiếu mã đơn hàng' }, { status: 400 });
    }

    // Kiểm tra sự tồn tại và trạng thái hiện tại của đơn hàng trước khi đánh dấu đã thanh toán
    const order = await getOrderByCode(String(orderCode));
    if (!order) {
      return NextResponse.json({ success: false, message: 'Đơn hàng không tồn tại' }, { status: 404 });
    }

    if (order.status === 'Cancelled' || order.status === 'Completed') {
      return NextResponse.json({ success: false, message: 'Không thể cập nhật thanh toán cho đơn đã hủy hoặc đã khóa' }, { status: 400 });
    }

    if (order.paymentStatus === 'Paid') {
      return NextResponse.json({
        success: true,
        message: `Đơn hàng ${order.orderCode} đã được thanh toán trước đó`,
        orderCode: order.orderCode,
        paidAmount: amount || order.totalAmount,
      });
    }

    // Cập nhật trạng thái thanh toán một cách nguyên tử (atomic) và xử lý trường hợp cạnh tranh trạng thái
    const updated = await markOrderPaid(order.orderCode);
    if (!updated) {
      const latest = await getOrderByCode(order.orderCode);
      if (latest?.status === 'Cancelled') {
        return NextResponse.json(
          { success: false, message: `Đơn hàng ${order.orderCode} đã bị hủy` },
          { status: 409 }
        );
      }
      if (latest?.paymentStatus === 'Paid') {
        return NextResponse.json({
          success: true,
          message: `Đơn hàng ${order.orderCode} đã được thanh toán trước đó`,
          orderCode: order.orderCode,
          paidAmount: amount || latest.totalAmount,
        });
      }
      return NextResponse.json({ success: false, message: 'Không cập nhật được thanh toán' }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: `Giả lập thanh toán thành công cho đơn hàng ${order.orderCode}`,
      orderCode: order.orderCode,
      paidAmount: amount || order.totalAmount,
    });
  } catch (error: any) {
    console.error('Simulate payment error:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi khi giả lập thanh toán' }, { status: 500 });
  }
}
