import { NextRequest, NextResponse } from 'next/server';
import { calculateDistanceFromStore } from '@/lib/goong';
import { checkRateLimit, getClientIp, getRateLimitHeaders } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`goong_dist:${ip}`, 20, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Thao tác quá nhanh, vui lòng thử lại sau.' },
        { status: 429, headers: getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs) }
      );
    }

    const { searchParams } = new URL(request.url);
    const placeId = searchParams.get('placeId') || undefined;
    const address = searchParams.get('address') || undefined;
    const branchIdParam = searchParams.get('branchId');
    const branchId = branchIdParam ? parseInt(branchIdParam) : undefined;
    const latParam = searchParams.get('lat');
    const lngParam = searchParams.get('lng');

    const lat = latParam ? parseFloat(latParam) : undefined;
    const lng = lngParam ? parseFloat(lngParam) : undefined;

    if (!placeId && !address && (!lat || !lng)) {
      return NextResponse.json(
        {
          success: false,
          message: 'Vui lòng cung cấp placeId, address hoặc tọa độ lat/lng',
        },
        { status: 400 }
      );
    }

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

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`goong_dist:${ip}`, 20, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Thao tác quá nhanh, vui lòng thử lại sau.' },
        { status: 429, headers: getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs) }
      );
    }

    const body = await request.json().catch(() => ({}));
    const { placeId, address, lat, lng, branchId } = body;

    if (!placeId && !address && (!lat || !lng)) {
      return NextResponse.json(
        {
          success: false,
          message: 'Vui lòng cung cấp placeId, address hoặc tọa độ lat/lng',
        },
        { status: 400 }
      );
    }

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
