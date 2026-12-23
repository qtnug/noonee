/**
 * API Route: Đổi mật khẩu người dùng (POST /api/user/change-password)
 * Thuộc tính năng Quản lý Tài khoản & Bảo mật của NooNee Food.
 * Cho phép người dùng tự đổi mật khẩu của mình hoặc quản trị viên (admin) đổi mật khẩu cho tài khoản khác,
 * kèm theo kiểm tra giới hạn tần suất (rate limit), xác thực người dùng và kiểm tra độ mạnh mật khẩu.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getUserById, updateUserPassword, isDatabaseError } from '@/lib/db';
import { generateToken, resolveLiveUser, AuthError } from '@/lib/auth';
import { checkRateLimit, getClientIp, getRateLimitHeaders } from '@/lib/rateLimit';

// Bắt buộc render động để luôn đọc cookie và xác thực phiên đăng nhập mới nhất
export const dynamic = 'force-dynamic';

/**
 * Xử lý yêu cầu POST đổi mật khẩu.
 * Đầu vào JSON: { userId?, currentPassword, newPassword, confirmPassword? }.
 * Trả về JSON kết quả và cấp lại cookie auth_token mới nếu người dùng tự đổi mật khẩu của chính mình.
 */
export async function POST(request: NextRequest) {
  try {
    // Kiểm tra giới hạn tần suất theo IP (tối đa 10 lần/phút) để chống tấn công brute-force
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`change_pw:${ip}`, 10, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Bạn thao tác đổi mật khẩu quá nhanh. Vui lòng thử lại sau 1 phút.' },
        { status: 429, headers: getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs) }
      );
    }

    // Xác thực người dùng đang đăng nhập từ token và dữ liệu trực tiếp trong DB
    let authUser;
    try {
      authUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    // Phân tích dữ liệu JSON từ body yêu cầu
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Dữ liệu JSON không hợp lệ' }, { status: 400 });
    }
    const { userId, currentPassword, newPassword, confirmPassword } = body;

    // Xác định ID tài khoản mục tiêu (mặc định là tài khoản đang đăng nhập nếu không truyền userId)
    const targetUserId = userId ? parseInt(userId) : authUser.id;

    // Kiểm tra phân quyền: chỉ admin hoặc chính chủ tài khoản mới được đổi mật khẩu
    if (authUser.role !== 'admin' && authUser.id !== targetUserId) {
      return NextResponse.json(
        { success: false, message: 'Bạn không có quyền đổi mật khẩu của tài khoản khác' },
        { status: 403 }
      );
    }

    // Kiểm tra các trường bắt buộc
    if (!currentPassword || !newPassword) {
      return NextResponse.json(
        { success: false, message: 'Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới' },
        { status: 400 }
      );
    }

    // Kiểm tra độ mạnh mật khẩu theo chuẩn bảo mật (H6): tối thiểu 8 ký tự, gồm 1 chữ hoa, 1 chữ thường, 1 chữ số và 1 ký tự đặc biệt
    const cleanPassword = String(newPassword);
    if (cleanPassword.length < 8) {
      return NextResponse.json(
        { success: false, message: 'Mật khẩu mới phải có độ dài tối thiểu 8 ký tự' },
        { status: 400 }
      );
    }

    const hasUpperCase = /[A-Z]/.test(cleanPassword);
    const hasLowerCase = /[a-z]/.test(cleanPassword);
    const hasNumbers = /\d/.test(cleanPassword);
    const hasSpecial = /[!@#$%^&*(),.?":{}|<>]/.test(cleanPassword);

    if (!hasUpperCase || !hasLowerCase || !hasNumbers || !hasSpecial) {
      return NextResponse.json(
        {
          success: false,
          message: 'Mật khẩu mới phải chứa ít nhất 1 chữ hoa, 1 chữ thường, 1 chữ số và 1 ký tự đặc biệt',
        },
        { status: 400 }
      );
    }

    // Kiểm tra khớp mật khẩu xác nhận nếu client có gửi kèm confirmPassword
    if (confirmPassword && newPassword !== confirmPassword) {
      return NextResponse.json(
        { success: false, message: 'Mật khẩu xác nhận không khớp với mật khẩu mới' },
        { status: 400 }
      );
    }

    // Thực hiện kiểm tra mật khẩu cũ và cập nhật mật khẩu mới trong SQL Server
    const res = await updateUserPassword(targetUserId, currentPassword, newPassword);

    if (!res.success) {
      return NextResponse.json(
        { success: false, message: res.message },
        { status: 400 }
      );
    }

    const response = NextResponse.json({
      success: true,
      message: 'Đổi mật khẩu thành công! Vui lòng ghi nhớ mật khẩu mới.',
    });

    // Nếu người dùng tự đổi mật khẩu của mình, cấp lại JWT token mới vào cookie httpOnly (hiệu lực 7 ngày)
    if (authUser.id === targetUserId) {
      const updatedUser = await getUserById(targetUserId);
      if (updatedUser) {
        const freshToken = generateToken(updatedUser);
        response.cookies.set('auth_token', freshToken, {
          path: '/',
          maxAge: 7 * 24 * 60 * 60,
          sameSite: 'lax',
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
        });
      }
    }

    return response;
  } catch (error: any) {
    console.error('Change password error:', error);
    // Trả về mã 503 nếu lỗi xuất phát từ kết nối/truy vấn cơ sở dữ liệu
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, message: 'Đã xảy ra lỗi khi đổi mật khẩu' },
      { status: 500 }
    );
  }
}
