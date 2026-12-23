/**
 * API Route: Xem và cập nhật hồ sơ cá nhân người dùng (GET & PATCH /api/user/profile)
 * Thuộc tính năng Quản lý Tài khoản & Hạng Thành Viên của NooNee Food.
 * - GET: Trả về thông tin người dùng (đã ẩn mật khẩu), thống kê chi tiêu và hạng thành viên hiện tại.
 * - PATCH: Cho phép cập nhật họ tên, số điện thoại (định dạng Việt Nam) và địa chỉ giao hàng.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getUserById, getUserSpendingStats, updateUserProfile, isDatabaseError } from '@/lib/db';
import { getMembershipTier } from '@/lib/membership';
import { resolveLiveUser, AuthError, shouldClearAuthCookieOnStatus } from '@/lib/auth';

// Bắt buộc render động để dữ liệu hồ sơ và phiên đăng nhập luôn được lấy mới nhất
export const dynamic = 'force-dynamic';

/**
 * Xử lý yêu cầu GET lấy thông tin hồ sơ, thống kê chi tiêu và hạng thành viên.
 * Tham số query tùy chọn: userId (chỉ admin mới có quyền xem hồ sơ của tài khoản khác).
 */
export async function GET(request: NextRequest) {
  try {
    // Xác thực người dùng hiện tại; xóa cookie auth_token nếu phiên không còn hợp lệ
    let authUser;
    try {
      authUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        const errRes = NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
        if (shouldClearAuthCookieOnStatus(authErr.status)) {
          errRes.cookies.delete('auth_token');
        }
        return errRes;
      }
      throw authErr;
    }

    const { searchParams } = new URL(request.url);
    const userIdParam = searchParams.get('userId');

    // Mặc định sử dụng ID của chính người dùng đang đăng nhập nếu không truyền userId
    const targetUserId = userIdParam ? parseInt(userIdParam) : authUser.id;

    // Kiểm tra quyền sở hữu: khách hàng chỉ được phép xem hồ sơ của chính mình (trừ admin)
    if (authUser.role !== 'admin' && authUser.id !== targetUserId) {
      return NextResponse.json(
        { success: false, message: 'Bạn không có quyền truy cập thông tin tài khoản này' },
        { status: 403 }
      );
    }

    // Truy vấn song song thông tin tài khoản (tái sử dụng authUser nếu xem chính mình) và thống kê chi tiêu
    const [user, stats] = await Promise.all([
      targetUserId === authUser.id ? Promise.resolve(authUser) : getUserById(targetUserId),
      getUserSpendingStats(targetUserId),
    ]);

    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Người dùng không tồn tại' },
        { status: 404 }
      );
    }

    // Nếu tài khoản đang đăng nhập bị khóa (isActive === false), từ chối truy cập và xóa cookie đăng nhập
    if (user.isActive === false && authUser.id === targetUserId) {
      const lockedRes = NextResponse.json(
        { success: false, message: 'Tài khoản của bạn đã bị tạm khóa' },
        { status: 403 }
      );
      lockedRes.cookies.delete('auth_token');
      return lockedRes;
    }

    // Loại bỏ trường password trước khi trả dữ liệu người dùng về client và tính hạng thành viên
    const { password, ...safeUser } = user as any;
    const tier = getMembershipTier(stats.totalSpent);

    return NextResponse.json({
      success: true,
      data: {
        user: safeUser,
        stats,
        tier,
      },
    });
  } catch (error: any) {
    console.error('Profile GET error:', error);
    // Trả về 503 khi cơ sở dữ liệu gặp sự cố
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, message: 'Đã xảy ra lỗi khi lấy thông tin tài khoản' },
      { status: 500 }
    );
  }
}

/**
 * Xử lý yêu cầu PATCH cập nhật thông tin cá nhân người dùng.
 * Đầu vào JSON: { userId?, fullName?, phone?, address? }.
 */
export async function PATCH(request: NextRequest) {
  try {
    // Xác thực người dùng hiện tại; xóa cookie nếu token lỗi hoặc hết hạn
    let authUser;
    try {
      authUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        const errRes = NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
        if (shouldClearAuthCookieOnStatus(authErr.status)) {
          errRes.cookies.delete('auth_token');
        }
        return errRes;
      }
      throw authErr;
    }

    const body = await request.json();
    const { userId, fullName, phone, address } = body;

    const targetUserId = userId ? parseInt(userId) : authUser.id;

    // Kiểm tra quyền sở hữu: khách hàng chỉ được chỉnh sửa thông tin tài khoản của chính mình
    if (authUser.role !== 'admin' && authUser.id !== targetUserId) {
      return NextResponse.json(
        { success: false, message: 'Bạn không có quyền chỉnh sửa tài khoản này' },
        { status: 403 }
      );
    }

    // Kiểm tra định dạng số điện thoại di động Việt Nam (10 số, đầu 03/05/07/08/09) nếu có cung cấp
    if (phone && phone.trim()) {
      const phoneRegex = /^(0)(3|5|7|8|9)[0-9]{8}$/;
      if (!phoneRegex.test(String(phone).trim())) {
        return NextResponse.json(
          { success: false, message: 'Số điện thoại không đúng định dạng di động Việt Nam' },
          { status: 400 }
        );
      }
    }

    // Chuẩn hóa khoảng trắng và cập nhật hồ sơ vào SQL Server
    const updated = await updateUserProfile(targetUserId, {
      fullName: fullName?.trim(),
      phone: phone?.trim(),
      address: address?.trim(),
    });

    if (!updated) {
      return NextResponse.json(
        { success: false, message: 'Cập nhật thông tin thất bại' },
        { status: 400 }
      );
    }

    // Loại bỏ trường password trước khi phản hồi cho client
    const { password, ...safeUser } = updated as any;

    return NextResponse.json({
      success: true,
      user: safeUser,
      message: 'Cập nhật thông tin cá nhân thành công!',
    });
  } catch (error: any) {
    console.error('Profile PATCH error:', error);
    // Trả về 503 khi cơ sở dữ liệu gặp sự cố
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, message: 'Đã xảy ra lỗi khi cập nhật thông tin cá nhân' },
      { status: 500 }
    );
  }
}
