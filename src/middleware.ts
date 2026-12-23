/**
 * Middleware bảo mật toàn cục của hệ thống NooNee Food (chạy tại Edge/Node trước mọi route).
 * Thuộc lớp bảo vệ an ninh ứng dụng, thực hiện các nhiệm vụ:
 * 1. Chặn truy cập trái phép các file mã nguồn (.map, .ts, .tsx) ở môi trường production.
 * 2. Bỏ qua các tài nguyên tĩnh (ảnh, font, _next).
 * 3. Chặn các địa chỉ IP nằm trong danh sách đen (IP Blacklist từ Honeypot hoặc vi phạm trước đó).
 * 4. Kiểm tra mối đe dọa trên URL/Query (SQL Injection, Path Traversal, XSS) thông qua WAF.
 * 5. Phát hiện và tự động khóa IP nếu phát hiện công cụ rà quét/tấn công (User-Agent độc hại).
 * 6. Giới hạn tần suất gọi API (Global Rate Limit: 120 request/phút mỗi IP).
 */

import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, getClientIp, isIpBlacklisted, blacklistIp, getRateLimitHeaders } from '@/lib/rateLimit';
import { inspectThreat, isMaliciousTool } from '@/lib/security';

/**
 * Hàm middleware chính xử lý mọi request khớp với cấu hình matcher.
 * @param request Đối tượng NextRequest chứa thông tin URL, header và IP của người gửi.
 */
export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Giải mã pathname để phát hiện các payload mã hóa URL; trả 404 nếu chuỗi mã hóa không hợp lệ
  let decodedPathname = pathname;
  try {
    decodedPathname = decodeURIComponent(pathname);
  } catch {
    return new NextResponse(null, { status: 404 });
  }

  // Chặn yêu cầu truy cập file source map hoặc file mã nguồn TypeScript/JSX trên môi trường production
  if (/\.(map|ts|tsx)$/i.test(pathname) || /\.(map|ts|tsx)$/i.test(decodedPathname)) {
    return new NextResponse(null, { status: 404 });
  }

  // Bỏ qua các tài nguyên tĩnh và tệp media của Next.js để tránh tốn tài nguyên kiểm tra WAF/RateLimit
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/fonts') ||
    pathname.startsWith('/favicon.ico') ||
    pathname.match(/\.(png|jpg|jpeg|gif|webp|svg|ico)$/)
  ) {
    return NextResponse.next();
  }

  // Trích xuất địa chỉ IP thực của client và User-Agent từ request headers
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent') || '';

  // 1. Kiểm tra danh sách đen IP (Chặn các bot từng sập bẫy Honeypot hoặc đối tượng tấn công lặp lại)
  const blacklistStatus = isIpBlacklisted(ip);
  if (blacklistStatus.blacklisted) {
    // Nếu request gọi vào API thì trả về JSON mã lỗi 403
    if (pathname.startsWith('/api')) {
      return NextResponse.json(
        {
          success: false,
          message: 'Địa chỉ IP của bạn tạm thời bị khóa do phát hiện hành vi quét tự động hoặc vi phạm bảo mật.',
          reason: blacklistStatus.reason,
          code: 'IP_BLOCKED',
        },
        { status: 403 }
      );
    }

    // Nếu là truy cập trang web thông thường thì trả về trang HTML thông báo 403
    return new NextResponse(
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>403 - Truy cập bị hạn chế</title></head><body style="font-family:sans-serif;text-align:center;padding:50px;"><h2>403 - Quyền truy cập bị tạm khóa</h2><p>Hệ thống phát hiện hoạt động bất thường từ địa chỉ mạng của bạn. Vui lòng liên hệ quản trị viên NooNee nếu bạn cho rằng đây là sự nhầm lẫn.</p></body></html>`,
      {
        status: 403,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }
    );
  }

  // 2. Tường lửa ứng dụng web (WAF): kiểm tra URL & Query để chặn SQLi, Path Traversal, XSS
  const threatCheck = inspectThreat(request.url);
  if (threatCheck.dangerous) {
    console.warn(`[WAF BLOCKED] Malicious pattern (${threatCheck.type}) detected from IP: ${ip} | URL: ${request.url}`);
    return NextResponse.json(
      {
        success: false,
        message: 'Yêu cầu bị từ chối do chứa ký tự hoặc cú pháp không an toàn.',
        code: 'MALICIOUS_REQUEST',
      },
      { status: 400 }
    );
  }

  // 3. Chặn các công cụ rà quét lỗ hổng & khai thác tự động qua User-Agent (tự động khóa IP trong 24 giờ)
  if (isMaliciousTool(userAgent)) {
    console.warn(`[WAF AGENT BLOCK] Known exploit tool detected: ${userAgent} from IP: ${ip}`);
    blacklistIp(ip, `Sử dụng công cụ tấn công hoặc rà quét lỗ hổng (${userAgent.slice(0, 50)})`, 24 * 60 * 60 * 1000);
    return NextResponse.json(
      {
        success: false,
        message: 'Truy cập bị từ chối do User-Agent không được phép.',
        code: 'BAD_USER_AGENT',
      },
      { status: 403 }
    );
  }

  // 4. Bảo mật API & Giới hạn tần suất truy cập (Rate Limiting)
  if (pathname.startsWith('/api')) {
    // Miễn trừ Rate Limit cho bẫy Honeypot để bot luôn có thể kích hoạt và bị khóa IP ngay lập tức
    if (pathname === '/api/honeypot-trap') {
      return NextResponse.next();
    }

    // Giới hạn tần suất toàn cục cho các route API: tối đa 120 yêu cầu/phút cho mỗi IP
    const rateCheck = checkRateLimit(`global_api:${ip}`, 120, 60000);
    const rateHeaders = getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs);

    if (!rateCheck.allowed) {
      console.warn(`[API RATE LIMIT] IP exceeded global threshold: ${ip} on ${pathname}`);
      return NextResponse.json(
        {
          success: false,
          message: 'Bạn đang gửi quá nhiều yêu cầu đến máy chủ. Vui lòng thử lại sau ít giây.',
          code: 'RATE_LIMIT_EXCEEDED',
        },
        {
          status: 429,
          headers: rateHeaders,
        }
      );
    }

    // Cho phép đi tiếp và đính kèm các header rate-limit (các security header tĩnh đã được cấu hình sẵn trong next.config.mjs)
    const response = NextResponse.next();
    Object.entries(rateHeaders).forEach(([k, v]) => response.headers.set(k, v));
    return response;
  }

  return NextResponse.next();
}

/**
 * Cấu hình đường dẫn áp dụng Middleware.
 */
export const config = {
  matcher: [
    /*
     * Khớp tất cả đường dẫn ngoại trừ các tệp tĩnh của hệ thống:
     * - _next/static (tệp tĩnh build)
     * - _next/image (tệp tối ưu hình ảnh)
     * - favicon.ico (biểu tượng trang)
     */
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};
