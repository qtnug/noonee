/**
 * Route handler cho API kiểm tra tình trạng hoạt động (Health Check) của hệ thống NooNee Food.
 * Trả về trạng thái sống tối thiểu cho công cụ giám sát công khai, và thông tin chi tiết DB + SePay cho quản trị viên.
 */
import { NextRequest, NextResponse } from 'next/server';
import { checkDatabaseHealth } from '@/lib/db';
import { getPublicPaymentConfig } from '@/lib/sepay';
import { resolveLiveAdmin } from '@/lib/auth';

// Luôn kiểm tra trực tiếp trạng thái hệ thống, không dùng cache tĩnh
export const dynamic = 'force-dynamic';

/**
 * Xử lý yêu cầu GET `/api/health`:
 * - Nếu chưa đăng nhập hoặc không phải admin: chỉ trả `{ status: 'ok', timestamp }` để tránh lộ thông tin nội bộ.
 * - Nếu là admin: kiểm tra thêm kết nối SQL Server (`checkDatabaseHealth`) và cấu hình thanh toán SePay.
 */
export async function GET(request: NextRequest) {
  try {
    try {
      await resolveLiveAdmin(request);
    } catch {
      // Các yêu cầu chưa đăng nhập hoặc không phải admin chỉ nhận trạng thái sống tối thiểu để giữ bí mật thông tin DB và ngân hàng nội bộ
      return NextResponse.json({
        status: 'ok',
        timestamp: new Date().toISOString(),
      });
    }

    // Kiểm tra sức khỏe kết nối cơ sở dữ liệu và cấu hình thanh toán SePay dành cho admin
    const dbHealth = await checkDatabaseHealth();
    const paymentConfig = getPublicPaymentConfig();
    return NextResponse.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      database: dbHealth,
      sepay: {
        configured: paymentConfig.configured && paymentConfig.webhookConfigured,
        qrConfigured: paymentConfig.configured,
        webhookConfigured: paymentConfig.webhookConfigured,
        bank: paymentConfig.bankName || '',
        account: paymentConfig.accountNo || '',
        accountName: paymentConfig.accountName || '',
        simulationEnabled: paymentConfig.simulationEnabled,
        mode: paymentConfig.mode,
      },
    });
  } catch (error: any) {
    console.error('Health check error:', error);
    return NextResponse.json({ status: 'error', message: 'Hệ thống đang gặp sự cố' }, { status: 500 });
  }
}
