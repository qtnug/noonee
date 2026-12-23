/**
 * @fileoverview API Route xử lý đăng nhập tài khoản (`POST /api/auth/login`) cho hệ thống NooNee Food.
 * Bao gồm giới hạn tần suất theo IP (rate limit), kiểm tra honeypot chống bot, xác thực thông tin
 * với SQL Server, kiểm tra trạng thái khóa tài khoản và cấp JWT qua HttpOnly cookie `auth_token`.
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyUserCredentials, isDatabaseError } from '@/lib/db';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { generateToken } from '@/lib/auth';

/**
 * Xử lý yêu cầu đăng nhập bằng tên đăng nhập và mật khẩu.
 * Đầu vào JSON: `{ username, password, hp_bot_trap? }`.
 * Trả về thông tin người dùng (không gồm mật khẩu) và thiết lập cookie `auth_token` có hạn 7 ngày.
 */
export async function POST(request: NextRequest) {
  try {
    // Giới hạn tối đa 10 lần thử đăng nhập mỗi phút trên mỗi IP để chống tấn công dò mật khẩu
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`login:${ip}`, 10, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          message: 'Bạn đã đăng nhập sai quá nhiều lần. Vui lòng chờ 1 phút trước khi thử lại.',
        },
        { status: 429 }
      );
    }

    const { username, password, hp_bot_trap } = await request.json();

    // Kiểm tra trường bẫy ẩn (honeypot) để từ chối các bot tự động điền form
    if (hp_bot_trap) {
      return NextResponse.json(
        { success: false, message: 'Yêu cầu bị từ chối do phát hiện bot tự động.' },
        { status: 400 }
      );
    }

    // Kiểm tra dữ liệu đầu vào bắt buộc
    if (!username || !password) {
      return NextResponse.json(
        { success: false, message: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu' },
        { status: 400 }
      );
    }

    // Chuẩn hóa tên đăng nhập và đối chiếu thông tin xác thực trong SQL Server
    const safeUsername = String(username).trim();
    const user = await verifyUserCredentials(safeUsername, String(password));

    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Tên đăng nhập hoặc mật khẩu không chính xác' },
        { status: 401 }
      );
    }

    // Chặn đăng nhập nếu tài khoản đã bị quản trị viên tạm khóa
    if (user.isActive === false) {
      return NextResponse.json(
        { success: false, message: 'Tài khoản này hiện đang bị tạm khóa. Vui lòng liên hệ Tổng quản lý.' },
        { status: 403 }
      );
    }

    // Khởi tạo JWT chứa thông tin định danh và phiên bản token của người dùng
    const token = generateToken(user);

    const response = NextResponse.json({
      success: true,
      message: 'Đăng nhập thành công',
      user: {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        address: user.address,
        role: user.role,
        branchId: user.branchId ?? null,
        isActive: user.isActive ?? true,
        walletBalance: user.walletBalance,
      },
    });

    // Gắn cookie `auth_token` dạng HttpOnly để bảo vệ token khỏi XSS phía client
    response.cookies.set('auth_token', token, {
      path: '/',
      maxAge: 7 * 24 * 60 * 60,
      sameSite: 'lax',
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
    });

    return response;
  } catch (error: any) {
    console.error('Login error:', error);
    // Phân biệt lỗi mất kết nối/gián đoạn SQL Server (503) với lỗi hệ thống chung (500)
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau ít phút.' },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi hệ thống trong quá trình đăng nhập' }, { status: 500 });
  }
}
