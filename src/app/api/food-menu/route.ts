/**
 * Route handler cho API lấy danh sách thực đơn (Food Menu) của NooNee Food.
 * Hỗ trợ lọc theo chi nhánh (`branchId` hoặc `branch`) và tùy chọn hiển thị cả món tạm ngưng phục vụ.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getFoodMenuItems } from '@/lib/foodMenu';
import { normalizeBranchId } from '@/lib/cartUtils';

// Luôn chạy động trên server để phản ánh kịp thời trạng thái còn/hết món theo thời gian thực
export const dynamic = 'force-dynamic';

/**
 * Xử lý yêu cầu GET `/api/food-menu`:
 * - Đọc tham số truy vấn `branchId`/`branch` và `includeUnavailable`.
 * - Chuẩn hóa mã chi nhánh (hỗ trợ `'all'` hoặc ID chi nhánh hợp lệ).
 * - Trả về danh sách món ăn kèm header cache ngắn (15s, stale-while-revalidate 30s).
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const branchParam = searchParams.get('branchId') || searchParams.get('branch');
    const includeUnavailable = searchParams.get('includeUnavailable') === 'true';

    // Chuẩn hóa tham số chi nhánh: giữ nguyên 'all' nếu lấy toàn hệ thống, hoặc ép kiểu ID chi nhánh hợp lệ
    const branchId: number | 'all' | undefined =
      branchParam === 'all'
        ? 'all'
        : branchParam
          ? normalizeBranchId(branchParam)
          : undefined;

    // Truy vấn danh sách món từ tầng dữ liệu thực đơn
    const products = await getFoodMenuItems({
      branchId,
      availableOnly: !includeUnavailable,
    });

    return NextResponse.json(
      {
        success: true,
        branchId: branchId ?? 'all',
        data: products,
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=30',
        },
      }
    );
  } catch (error: any) {
    console.error('Error in food-menu route:', error);
    return NextResponse.json(
      { success: false, message: 'Không thể tải thực đơn' },
      { status: 500 }
    );
  }
}
