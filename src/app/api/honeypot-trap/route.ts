/**
 * Route handler cho API bẫy bảo mật (Honeypot Trap) của NooNee Food.
 * Dùng để phát hiện các bot tự động hoặc trình cào dữ liệu truy cập vào đường dẫn ẩn và khóa IP tạm thời.
 */
import { NextRequest, NextResponse } from 'next/server';
import { blacklistIp, getClientIp } from '@/lib/rateLimit';

// Luôn chạy động để ghi nhận chính xác IP và User-Agent của từng yêu cầu nghi vấn
export const dynamic = 'force-dynamic';

/**
 * Hàm xử lý chung khi bẫy Honeypot bị kích hoạt:
 * - Ghi log cảnh báo kèm IP và User-Agent.
 * - Đưa IP vào danh sách đen (`blacklistIp`) trong 24 giờ.
 * - Trả về mã HTTP 403 Forbidden và không cho phép lưu cache.
 */
async function handleHoneypotTrigger(request: NextRequest) {
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent') || 'Unknown';

  console.warn(
    `🚨 [SECURITY HONEYPOT TRAP TRIGGERED] Suspicious bot or crawler fell into the trap! IP: ${ip} | User-Agent: ${userAgent}`
  );

  // Đưa địa chỉ IP này vào danh sách đen trong 24 giờ
  blacklistIp(
    ip,
    `Đã truy cập liên kết bẫy chống cào dữ liệu (Honeypot Trap). User-Agent: ${userAgent.slice(0, 100)}`,
    24 * 60 * 60 * 1000
  );

  return NextResponse.json(
    {
      success: false,
      message: 'Hệ thống bảo mật NooNee đã ghi nhận hoạt động bất thường từ địa chỉ IP của bạn.',
      botTrapDetected: true,
    },
    {
      status: 403,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    }
  );
}

/** Xử lý yêu cầu GET vào đường dẫn bẫy Honeypot. */
export async function GET(request: NextRequest) {
  return handleHoneypotTrigger(request);
}

/** Xử lý yêu cầu POST vào đường dẫn bẫy Honeypot. */
export async function POST(request: NextRequest) {
  return handleHoneypotTrigger(request);
}

/** Xử lý yêu cầu HEAD vào đường dẫn bẫy Honeypot. */
export async function HEAD(request: NextRequest) {
  return handleHoneypotTrigger(request);
}
