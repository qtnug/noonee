/**
 * API Route: Kiểm tra trạng thái ưu đãi khách hàng mới (GET /api/user/promo-status)
 * Thuộc tính năng Khuyến mãi & Thanh toán VietQR lần đầu của NooNee Food.
 * Trả về trạng thái người dùng đã từng thanh toán thành công đơn VietQR đầu tiên hay chưa
 * để giao diện quyết định hiển thị các mã ưu đãi dành riêng cho khách mới.
 */
import { NextRequest, NextResponse } from 'next/server';
import { hasUserPaidFirstVietqr } from '@/lib/db';
import { authenticateRequest } from '@/lib/auth';

// Bắt buộc render động để luôn kiểm tra trạng thái đăng nhập và dữ liệu DB mới nhất
export const dynamic = 'force-dynamic';

/**
 * Xử lý yêu cầu GET kiểm tra điều kiện ưu đãi VietQR đầu tiên.
 * Không chặn khách chưa đăng nhập: nếu chưa có userId hợp lệ, mặc định xem là khách mới (isNewUser: true).
 */
export async function GET(request: NextRequest) {
  try {
    // Đọc thông tin xác thực từ cookie/header (trả về null nếu là khách vãng lai)
    const authUser = authenticateRequest(request);
    const userId = authUser?.userId ?? null;

    // Khách chưa đăng nhập mặc định được tính là chưa thanh toán VietQR lần đầu
    if (!userId) {
      return NextResponse.json({
        success: true,
        hasPaidFirstVietqr: false,
        isNewUser: true,
      });
    }

    // Truy vấn SQL Server kiểm tra người dùng đã có đơn thanh toán VietQR thành công nào chưa
    const hasPaidFirstVietqr = await hasUserPaidFirstVietqr(userId);

    return NextResponse.json({
      success: true,
      hasPaidFirstVietqr,
      isNewUser: !hasPaidFirstVietqr,
    });
  } catch (error: any) {
    console.error('Promo status error:', error);
    // Trả về giá trị mặc định an toàn khi gặp lỗi để không làm gián đoạn luồng hiển thị UI
    return NextResponse.json(
      { success: false, message: 'Đã xảy ra lỗi khi kiểm tra trạng thái khuyến mãi', hasPaidFirstVietqr: false, isNewUser: true },
      { status: 500 }
    );
  }
}
