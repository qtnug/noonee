import { NextRequest, NextResponse } from 'next/server';
import { searchGoongPlaces } from '@/lib/goong';
import { checkRateLimit, getClientIp, getRateLimitHeaders } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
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

    if (!input.trim()) {
      return NextResponse.json({ success: true, predictions: [] });
    }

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
