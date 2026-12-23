/**
 * API Route công khai dùng để xác thực mã QR bàn ăn tại quán (Dine-in).
 * Thuộc tính năng Đặt món tại bàn qua mã QR của NooNee Food.
 * - GET: Kiểm tra bộ ba tham số `branch`, `table`, `token` để xác nhận bàn hợp lệ và chưa bị khóa/đổi mã QR.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getTableByParams, isDatabaseError } from '@/lib/db';
import { checkRateLimit, getClientIp, getRateLimitHeaders } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

/**
 * GET /api/tables/public
 * Xác thực thông tin bàn ăn từ mã QR khách quét tại chi nhánh (có giới hạn tần suất theo IP).
 */
export async function GET(request: NextRequest) {
  try {
    // Giới hạn tần suất kiểm tra QR bàn theo IP (tối đa 30 lượt/phút)
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`table_pub:${ip}`, 30, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Thao tác quá nhanh, vui lòng thử lại sau.' },
        { status: 429, headers: getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs) }
      );
    }

    // Đọc và chuẩn hóa thông tin chi nhánh (chỉ 1 hoặc 2), số bàn và token bảo mật trên QR
    const { searchParams } = new URL(request.url);
    const branchId = parseInt(searchParams.get('branch') || '1', 10) === 2 ? 2 : 1;
    const tableNumber = (searchParams.get('table') || '').trim();
    const token = (searchParams.get('token') || '').trim();

    if (!tableNumber || !token) {
      return NextResponse.json(
        { success: false, message: 'Mã QR không đầy đủ. Vui lòng quét trực tiếp mã QR đặt trên bàn.' },
        { status: 400 }
      );
    }

    // Truy vấn kiểm tra bàn đang hoạt động khớp đúng token QR
    const table = await getTableByParams(branchId, tableNumber, token);
    if (!table) {
      return NextResponse.json(
        { success: false, message: 'Bàn đang tạm khóa hoặc mã QR đã được thay mới. Vui lòng quét lại mã QR trên bàn.' },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, data: table });
  } catch (error) {
    console.error('GET /api/tables/public error:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: 'Lỗi kiểm tra thông tin bàn' }, { status: 500 });
  }
}
