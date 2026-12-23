/**
 * @fileoverview API Route quản lý mã giảm giá và mã miễn phí vận chuyển (`/api/coupons`) cho NooNee Food.
 * Hỗ trợ lấy danh sách mã khuyến mãi (`GET`), tạo mã mới (`POST` - quản trị viên) và xóa mã (`DELETE` - quản trị viên).
 */
import { NextRequest, NextResponse } from 'next/server';
import { generateRandomCouponCode } from '@/lib/coupons';
import { getCoupons, createCoupon, deleteCoupon, isDatabaseError } from '@/lib/db';
import { resolveLiveAdmin, AuthError } from '@/lib/auth';
import { Coupon } from '@/types';

// Tắt cache tĩnh để luôn đọc danh sách mã ưu đãi và lượt sử dụng mới nhất
export const dynamic = 'force-dynamic';

/**
 * Lấy danh sách mã giảm giá từ SQL Server.
 * Hỗ trợ query params: `active=true` (chỉ lấy mã đang kích hoạt) và `type` (`food_discount` | `freeship`).
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const activeOnly = searchParams.get('active') === 'true';
    const type = searchParams.get('type') || undefined;

    const coupons = await getCoupons({ activeOnly, type });
    return NextResponse.json({
      success: true,
      data: coupons,
    });
  } catch (error: any) {
    console.error('Error fetching coupons:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, message: 'Lỗi khi tải danh sách mã giảm giá từ cơ sở dữ liệu' },
      { status: 500 }
    );
  }
}

/**
 * Tạo mã giảm giá mới và lưu vào SQL Server (chỉ dành cho quản trị viên).
 * Tự động sinh mã ngẫu nhiên nếu không nhập, hỗ trợ mã giảm phần trăm, giảm tiền cố định hoặc freeship 100%.
 */
export async function POST(request: NextRequest) {
  try {
    // Kiểm tra quyền quản trị viên trước khi tạo mã khuyến mãi
    try {
      await resolveLiveAdmin(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    const body = await request.json();
    let {
      code,
      name,
      description,
      discountType,
      discountValue,
      minOrderAmount,
      maxDiscountAmount,
      expiryDate,
      usageLimit,
      categoryExclusive,
      minTier,
      isOneTimeUse,
      couponType,
    } = body;

    // Tự động sinh mã ngẫu nhiên nếu bỏ trống, hoặc chuẩn hóa chữ in hoa
    if (!code || code.trim() === '') {
      code = generateRandomCouponCode();
    } else {
      code = code.trim().toUpperCase();
    }

    // Cho phép giá trị giảm = 0 riêng cho loại mã miễn phí giao hàng 100% (freeship)
    const numericDiscount = Number(discountValue) || 0;
    const isFullFreeship = couponType === 'freeship' && numericDiscount === 0;

    // Kiểm tra tên mã và giá trị giảm hợp lệ
    if (!name || numericDiscount < 0 || (!isFullFreeship && numericDiscount <= 0)) {
      return NextResponse.json(
        { success: false, message: 'Vui lòng nhập đầy đủ tên mã và giá trị giảm hợp lệ' },
        { status: 400 }
      );
    }

    // Khởi tạo đối tượng Coupon hoàn chỉnh kèm mô tả và nhãn hiển thị (badge) mặc định
    const newCoupon: Coupon = {
      code,
      name: name.trim(),
      description: description
        ? description.trim()
        : isFullFreeship
          ? 'Miễn phí giao hàng 100% từ NooNee'
          : `Ưu đãi ${discountType === 'percentage' ? numericDiscount + '%' : numericDiscount + 'đ'} từ NooNee`,
      discountType: discountType === 'percentage' ? 'percentage' : 'fixed',
      discountValue: numericDiscount,
      minOrderAmount: Number(minOrderAmount) || 0,
      maxDiscountAmount: maxDiscountAmount ? Number(maxDiscountAmount) : undefined,
      expiryDate: expiryDate || '2026-12-31',
      usageLimit: usageLimit ? Number(usageLimit) : 100,
      usedCount: 0,
      categoryExclusive: categoryExclusive || 'all',
      minTier: minTier || undefined,
      isOneTimeUse: Boolean(isOneTimeUse),
      isActive: true,
      couponType: couponType || 'food_discount',
      createdAt: new Date().toISOString(),
      badge: isFullFreeship
        ? 'Freeship'
        : discountType === 'percentage'
          ? `Giảm ${numericDiscount}%`
          : `Giảm ${Math.round(numericDiscount / 1000)}k`,
    };

    const savedCoupon = await createCoupon(newCoupon);

    return NextResponse.json({
      success: true,
      data: savedCoupon,
      message: `Đã tạo và lưu mã giảm giá "${savedCoupon.code}" vào cơ sở dữ liệu thành công`,
    });
  } catch (error: any) {
    console.error('Error creating coupon:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, message: 'Lỗi máy chủ khi tạo mã giảm giá' },
      { status: 500 }
    );
  }
}

/**
 * Xóa một mã giảm giá theo query param `code` (chỉ dành cho quản trị viên).
 */
export async function DELETE(request: NextRequest) {
  try {
    // Kiểm tra quyền quản trị viên trước khi xóa mã
    try {
      await resolveLiveAdmin(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');

    // Bắt buộc phải truyền mã ưu đãi cần xóa
    if (!code) {
      return NextResponse.json(
        { success: false, message: 'Mã ưu đãi không hợp lệ' },
        { status: 400 }
      );
    }

    await deleteCoupon(code);

    return NextResponse.json({
      success: true,
      message: `Đã xóa mã giảm giá "${code}" khỏi cơ sở dữ liệu`,
    });
  } catch (error: any) {
    console.error('Error deleting coupon:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, message: 'Lỗi máy chủ khi xóa mã giảm giá' },
      { status: 500 }
    );
  }
}
