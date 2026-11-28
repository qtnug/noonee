import { NextRequest, NextResponse } from 'next/server';
import { getUserById, getUserSpendingStats, updateUserProfile, isDatabaseError } from '@/lib/db';
import { getMembershipTier } from '@/lib/membership';
import { resolveLiveUser, AuthError, shouldClearAuthCookieOnStatus } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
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

    // Default to the authenticated user's own id if not specified
    const targetUserId = userIdParam ? parseInt(userIdParam) : authUser.id;

    // Check ownership: customer can only view their own profile
    if (authUser.role !== 'admin' && authUser.id !== targetUserId) {
      return NextResponse.json(
        { success: false, message: 'Bạn không có quyền truy cập thông tin tài khoản này' },
        { status: 403 }
      );
    }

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

    if (user.isActive === false && authUser.id === targetUserId) {
      const lockedRes = NextResponse.json(
        { success: false, message: 'Tài khoản của bạn đã bị tạm khóa' },
        { status: 403 }
      );
      lockedRes.cookies.delete('auth_token');
      return lockedRes;
    }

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

export async function PATCH(request: NextRequest) {
  try {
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

    // Check ownership: customer can only update their own profile
    if (authUser.role !== 'admin' && authUser.id !== targetUserId) {
      return NextResponse.json(
        { success: false, message: 'Bạn không có quyền chỉnh sửa tài khoản này' },
        { status: 403 }
      );
    }

    // Validate phone format if provided
    if (phone && phone.trim()) {
      const phoneRegex = /^(0)(3|5|7|8|9)[0-9]{8}$/;
      if (!phoneRegex.test(String(phone).trim())) {
        return NextResponse.json(
          { success: false, message: 'Số điện thoại không đúng định dạng di động Việt Nam' },
          { status: 400 }
        );
      }
    }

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

    const { password, ...safeUser } = updated as any;

    return NextResponse.json({
      success: true,
      user: safeUser,
      message: 'Cập nhật thông tin cá nhân thành công!',
    });
  } catch (error: any) {
    console.error('Profile PATCH error:', error);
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
