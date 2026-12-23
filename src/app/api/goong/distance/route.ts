/**
 * Route handler cho API tính khoảng cách và phí vận chuyển từ chi nhánh NooNee Food
 * đến địa chỉ giao hàng của khách thông qua Goong Maps.
 */
import { NextRequest, NextResponse } from 'next/server';
import { calculateDistanceFromStore } from '@/lib/goong';
import { checkRateLimit, getClientIp, getRateLimitHeaders } from '@/lib/rateLimit';

// Luôn xử lý động trên server theo dữ liệu vị trí gửi lên
export const dynamic = 'force-dynamic';

/**
 * Xử lý yêu cầu GET `/api/goong/distance`:
 * - Giới hạn 20 yêu cầu/phút theo IP.
 * - Nhận `placeId`, `address` hoặc cặp tọa độ `lat`/`lng` cùng `branchId` tùy chọn qua query string.
 * - Trả về khoảng cách, thời gian dự kiến và phí ship tương ứng.
 */
export async function GET(request: NextRequest) {
  try {
    // Áp dụng rate limit theo IP để bảo vệ hạn mức Goong Distance/Geocoding API
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`goong_dist:${ip}`, 20, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Thao tác quá nhanh, vui lòng thử lại sau.' },
        { status: 429, headers: getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs) }
      );
    }

    // Trích xuất và ép kiểu các tham số vị trí từ query string
    const { searchParams } = new URL(request.url);
    const placeId = searchParams.get('placeId') || undefined;
    const address = searchParams.get('address') || undefined;
    const branchIdParam = searchParams.get('branchId');
    const branchId = branchIdParam ? parseInt(branchIdParam) : undefined;
    const latParam = searchParams.get('lat');
    const lngParam = searchParams.get('lng');

    const lat = latParam ? parseFloat(latParam) : undefined;
    const lng = lngParam ? parseFloat(lngParam) : undefined;

    // Bắt buộc có ít nhất placeId, chuỗi địa chỉ hoặc đầy đủ tọa độ lat/lng
    if (!placeId && !address && (!lat || !lng)) {
      return NextResponse.json(
        {
          success: false,
          message: 'Vui lòng cung cấp placeId, address hoặc tọa độ lat/lng',
        },
        { status: 400 }
      );
    }

    // Tính khoảng cách và phí giao hàng từ cửa hàng
    const result = await calculateDistanceFromStore({
      placeId,
      address,
      lat,
      lng,
      branchId,
    });

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('Error in GET /api/goong/distance:', error);
    return NextResponse.json(
      {
        success: false,
        message: 'Lỗi tính khoảng cách và phí vận chuyển',
      },
      { status: 500 }
    );
  }
}

/**
 * Xử lý yêu cầu POST `/api/goong/distance`:
 * - Dùng chung hạn mức rate limit 20 yêu cầu/phút theo IP như GET.
 * - Nhận dữ liệu vị trí (`placeId`, `address`, `lat`, `lng`, `branchId`) trong JSON body.
 */
export async function POST(request: NextRequest) {
  try {
    // Kiểm tra rate limit theo IP cho endpoint tính khoảng cách
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`goong_dist:${ip}`, 20, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Thao tác quá nhanh, vui lòng thử lại sau.' },
        { status: 429, headers: getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs) }
      );
    }

    // Đọc JSON body an toàn (fallback về object rỗng nếu body lỗi)
    const body = await request.json().catch(() => ({}));
    const { placeId, address, lat, lng, branchId } = body;

    // Kiểm tra đầu vào tối thiểu trước khi gọi dịch vụ tính khoảng cách
    if (!placeId && !address && (!lat || !lng)) {
      return NextResponse.json(
        {
          success: false,
          message: 'Vui lòng cung cấp placeId, address hoặc tọa độ lat/lng',
        },
        { status: 400 }
      );
    }

    // Chuẩn hóa kiểu số cho tọa độ và branchId trước khi tính khoảng cách
    const result = await calculateDistanceFromStore({
      placeId,
      address,
      lat: typeof lat === 'number' ? lat : lat ? parseFloat(lat) : undefined,
      lng: typeof lng === 'number' ? lng : lng ? parseFloat(lng) : undefined,
      branchId: branchId ? Number(branchId) : undefined,
    });

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('Error in POST /api/goong/distance:', error);
    return NextResponse.json(
      {
        success: false,
        message: 'Lỗi tính khoảng cách và phí vận chuyển',
      },
      { status: 500 }
    );
  }
}
