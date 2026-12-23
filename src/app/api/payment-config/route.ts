/**
 * API Route cung cấp thông tin cấu hình thanh toán VietQR công khai cho phía client.
 * Thuộc tính năng Thanh toán chuyển khoản SePay / VietQR của NooNee Food.
 */
import { NextResponse } from 'next/server';
import { getPublicPaymentConfig } from '@/lib/sepay';

export const dynamic = 'force-dynamic';

/**
 * GET /api/payment-config
 * Trả về các thông tin hiển thị công khai của tài khoản nhận VietQR lấy từ biến môi trường server.
 * Giữ tuyệt đối bí mật SEPAY_API_TOKEN ở phía server, chỉ trả về tên ngân hàng, số tài khoản,
 * tên chủ tài khoản và trạng thái bật/tắt chế độ giả lập (sandbox) cho trang thanh toán.
 */
export async function GET() {
  const config = getPublicPaymentConfig();
  return NextResponse.json({
    success: true,
    data: {
      configured: config.configured,
      bankName: config.bankName,
      accountNo: config.accountNo,
      accountName: config.accountName,
      simulationEnabled: config.simulationEnabled,
      mode: config.mode,
    },
  });
}
