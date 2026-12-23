/**
 * @fileoverview API Route xử lý đăng ký tài khoản khách hàng mới (`POST /api/auth/register`) cho NooNee Food.
 * Áp dụng giới hạn tần suất (rate limit), kiểm tra honeypot chống bot, validate chặt chẽ thông tin
 * cá nhân và độ mạnh mật khẩu, kiểm tra trùng tên đăng nhập trong SQL Server và tự động đăng nhập sau khi tạo.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getUserByUsername, createUser, isDatabaseError } from '@/lib/db';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { generateToken } from '@/lib/auth';

/**
 * Xử lý đăng ký tài khoản khách hàng mới (mặc định vai trò `customer`).
 * Kiểm tra toàn bộ ràng buộc dữ liệu đầu vào trước khi ghi vào SQL Server và cấp cookie `auth_token`.
 */
export async function POST(request: NextRequest) {
  try {
    // Giới hạn tối đa 5 lượt đăng ký mỗi phút trên mỗi IP để chống tạo tài khoản hàng loạt
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`register:${ip}`, 5, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          message: 'Bạn đang thao tác quá nhanh. Vui lòng chờ 1 phút trước khi đăng ký tài khoản mới.',
        },
        { status: 429 }
      );
    }

    const { username, password, confirmPassword, fullName, phone, address, email, hp_bot_trap } = await request.json();

    // Kiểm tra bẫy bot ẩn (honeypot) để từ chối yêu cầu tự động
    if (hp_bot_trap) {
      return NextResponse.json(
        { success: false, message: 'Yêu cầu bị từ chối do phát hiện bot tự động.' },
        { status: 400 }
      );
    }

    // 1. Kiểm tra các trường thông tin bắt buộc
    if (!username || !password || !fullName) {
      return NextResponse.json(
        { success: false, message: 'Vui lòng điền đầy đủ Họ tên, Tên đăng nhập và Mật khẩu' },
        { status: 400 }
      );
    }

    // 2. Kiểm tra độ dài hợp lệ của họ và tên (2–70 ký tự)
    const cleanFullName = String(fullName).trim();
    if (cleanFullName.length < 2 || cleanFullName.length > 70) {
      return NextResponse.json(
        { success: false, message: 'Họ và tên phải có từ 2 đến 70 ký tự' },
        { status: 400 }
      );
    }

    // 3. Kiểm tra định dạng tên đăng nhập: chỉ gồm chữ cái, số, dấu gạch dưới (_), dài 4–20 ký tự
    const cleanUsername = String(username).trim();
    const usernameRegex = /^[a-zA-Z0-9_]{4,20}$/;
    if (!usernameRegex.test(cleanUsername)) {
      return NextResponse.json(
        {
          success: false,
          message: 'Tên đăng nhập phải dài từ 4-20 ký tự, chỉ gồm chữ cái, số và dấu gạch dưới (_), không có dấu cách.',
        },
        { status: 400 }
      );
    }

    // 4. Kiểm tra khớp mật khẩu xác nhận (nếu client có gửi kèm)
    if (confirmPassword && password !== confirmPassword) {
      return NextResponse.json(
        { success: false, message: 'Mật khẩu xác nhận không khớp với mật khẩu đã nhập' },
        { status: 400 }
      );
    }

    // 5. Kiểm tra độ mạnh mật khẩu: tối thiểu 8 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt
    const cleanPassword = String(password);
    if (cleanPassword.length < 8) {
      return NextResponse.json(
        { success: false, message: 'Mật khẩu phải có độ dài tối thiểu 8 ký tự' },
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
          message:
            'Mật khẩu phải chứa ít nhất 1 chữ hoa, 1 chữ thường, 1 chữ số và 1 ký tự đặc biệt (ví dụ: !@#$%^&*)',
        },
        { status: 400 }
      );
    }

    // 6. Kiểm tra định dạng số điện thoại di động Việt Nam (nếu người dùng có nhập)
    let cleanPhone = phone ? String(phone).trim() : '';
    if (cleanPhone) {
      const phoneRegex = /^(0)(3|5|7|8|9)[0-9]{8}$/;
      if (!phoneRegex.test(cleanPhone)) {
        return NextResponse.json(
          { success: false, message: 'Số điện thoại không đúng định dạng di động Việt Nam (10 chữ số, bắt đầu bằng 03, 05, 07, 08, 09)' },
          { status: 400 }
        );
      }
    }

    // 7. Kiểm tra định dạng địa chỉ email (nếu người dùng có nhập)
    let cleanEmail = email ? String(email).trim() : undefined;
    if (cleanEmail) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(cleanEmail)) {
        return NextResponse.json(
          { success: false, message: 'Địa chỉ email không đúng định dạng hợp lệ' },
          { status: 400 }
        );
      }
    }

    // 8. Kiểm tra tên đăng nhập đã tồn tại trong SQL Server hay chưa
    const existingUser = await getUserByUsername(cleanUsername);
    if (existingUser) {
      return NextResponse.json(
        { success: false, message: `Tên đăng nhập "${cleanUsername}" đã có người sử dụng. Vui lòng chọn tên khác.` },
        { status: 409 }
      );
    }

    // 9. Tạo tài khoản khách hàng mới trong SQL Server
    const newUser = await createUser({
      username: cleanUsername,
      password: cleanPassword,
      fullName: cleanFullName,
      phone: cleanPhone,
      address: address ? String(address).trim() : '',
      email: cleanEmail,
      role: 'customer',
    });

    // Sinh JWT để đăng nhập tự động ngay sau khi đăng ký thành công
    const token = generateToken(newUser);

    const response = NextResponse.json(
      {
        success: true,
        message: 'Đăng ký tài khoản thành công',
        user: {
          id: newUser.id,
          username: newUser.username,
          fullName: newUser.fullName,
          email: newUser.email,
          phone: newUser.phone,
          address: newUser.address,
          role: newUser.role,
          walletBalance: 0,
        },
      },
      { status: 201 }
    );

    // Gắn cookie `auth_token` dạng HttpOnly có thời hạn 7 ngày
    response.cookies.set('auth_token', token, {
      path: '/',
      maxAge: 7 * 24 * 60 * 60,
      sameSite: 'lax',
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
    });

    return response;
  } catch (error: any) {
    console.error('Register error:', error);
    // Trả về 503 nếu kết nối SQL Server gặp sự cố tạm thời
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau ít phút.' },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi hệ thống trong quá trình đăng ký' }, { status: 500 });
  }
}
