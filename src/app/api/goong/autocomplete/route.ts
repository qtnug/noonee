/**
 * Route handler cho API gợi ý địa chỉ tự động (Goong Maps Autocomplete).
 * Phục vụ tính năng tìm kiếm và chọn địa chỉ giao hàng của NooNee Food.
 */
import { NextRequest, NextResponse } from 'next/server';
import { searchGoongPlaces } from '@/lib/goong';
import { checkRateLimit, getClientIp, getRateLimitHeaders } from '@/lib/rateLimit';

// Bắt buộc render động cho mỗi yêu cầu tìm kiếm địa chỉ
export const dynamic = 'force-dynamic';

/**
 * Xử lý yêu cầu GET `/api/goong/autocomplete`:
 * - Giới hạn tần suất tối đa 30 yêu cầu/phút theo IP để tránh lạm dụng Goong API key.
 * - Nhận từ khóa `input` từ query string, trả về mảng gợi ý địa điểm (`predictions`).
 */
export async function GET(request: NextRequest) {
  try {
    // Kiểm tra rate limit theo địa chỉ IP của client
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`goong_ac:${ip}`, 30, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Thao tác quá nhanh, vui lòng thử lại sau.', predictions: [] },
        { status: 429, headers: getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs) }
      );
    }

    const { searchParams } = new URL(request.url);
    const input = searchParams.get('input') || '';

    // Nếu từ khóa rỗng sau khi cắt khoảng trắng thì trả về danh sách rỗng ngay, không gọi API ngoài
    if (!input.trim()) {
      return NextResponse.json({ success: true, predictions: [] });
    }

    // Gọi dịch vụ Goong Places để lấy danh sách địa chỉ gợi ý
    const predictions = await searchGoongPlaces(input.trim());
    return NextResponse.json({
      success: true,
      predictions,
    });
  } catch (error: any) {
    console.error('Error in GET /api/goong/autocomplete:', error);
    return NextResponse.json(
      {
        success: false,
        message: 'Lỗi khi tìm kiếm địa chỉ',
        predictions: [],
      },
      { status: 500 }
    );
  }
}
