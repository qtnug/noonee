/**
 * API Route quản lý đánh giá (rating & bình luận) cho từng món ăn.
 * Thuộc tính năng Chi tiết món ăn & Đánh giá khách hàng của NooNee Food.
 * - GET: Lấy danh sách đánh giá, điểm trung bình và kiểm tra xem người dùng hiện tại đã từng mua/đánh giá chưa.
 * - POST: Gửi mới hoặc cập nhật đánh giá (yêu cầu người dùng đã hoàn tất đơn hàng chứa món này).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getReviewsByProduct, upsertReview, hasUserOrderedProduct, getUserReview, isDatabaseError } from '@/lib/db';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { authenticateRequest, resolveLiveUser, AuthError } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * GET /api/reviews
 * Trả về toàn bộ đánh giá của một sản phẩm theo `productId`, kèm trạng thái đã mua hàng của user (nếu đã đăng nhập).
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const productId = searchParams.get('productId');

    const authUser = authenticateRequest(request);
    const userId = authUser?.userId;

    const prodId = productId ? parseInt(productId, 10) : NaN;
    if (!Number.isFinite(prodId) || prodId <= 0) {
      return NextResponse.json({ success: false, message: 'Thiếu hoặc sai productId' }, { status: 400 });
    }

    // Tính điểm trung bình của món ăn (mặc định 5.0 nếu chưa có đánh giá)
    const reviews = await getReviewsByProduct(prodId);
    const total = reviews.length;
    const avgRating = total > 0
      ? (reviews.reduce((acc, r) => acc + r.rating, 0) / total).toFixed(1)
      : '5.0';

    // Nếu người dùng đã đăng nhập, kiểm tra điều kiện từng mua món và đánh giá trước đó
    let userReview = null;
    let hasOrdered = false;

    if (userId) {
      hasOrdered = await hasUserOrderedProduct(prodId, userId);
      userReview = await getUserReview(prodId, userId);
    }

    return NextResponse.json({
      success: true,
      data: {
        reviews,
        total,
        averageRating: parseFloat(avgRating),
        userReview,
        hasOrdered,
      },
    });
  } catch (error: any) {
    console.error('Error fetching reviews:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi khi lấy đánh giá món ăn' }, { status: 500 });
  }
}

/**
 * POST /api/reviews
 * Tạo mới hoặc cập nhật đánh giá món ăn cho khách hàng đã từng hoàn tất đơn hàng chứa món đó.
 */
export async function POST(request: NextRequest) {
  try {
    // Giới hạn tần suất gửi đánh giá theo IP (tối đa 10 lần/phút)
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`review:${ip}`, 10, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Bạn đang gửi đánh giá quá nhanh. Vui lòng thử lại sau.' },
        { status: 429 }
      );
    }

    let authUser;
    try {
      authUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    const body = await request.json();
    const { productId, customerName, rating, comment, orderCode } = body;

    if (!productId || !customerName || !rating || !comment) {
      return NextResponse.json(
        { success: false, message: 'Vui lòng điền đầy đủ số sao đánh giá và lời nhận xét' },
        { status: 400 }
      );
    }

    const prodId = parseInt(String(productId));
    const userIdNum = authUser.id;

    // Quy tắc nghiệp vụ: Người dùng BẮT BUỘC phải từng mua món ăn này (đơn đã hoàn tất) mới được đánh giá
    const hasOrdered = await hasUserOrderedProduct(prodId, userIdNum, orderCode);
    if (!hasOrdered) {
      return NextResponse.json(
        {
          success: false,
          message: 'Bạn chỉ có thể đánh giá món ăn sau khi đơn hàng chứa món này đã hoàn tất.',
        },
        { status: 403 }
      );
    }

    // Kiểm tra số sao (1-5) và độ dài tối thiểu của nhận xét
    const numRating = parseInt(String(rating));
    if (numRating < 1 || numRating > 5) {
      return NextResponse.json(
        { success: false, message: 'Số sao đánh giá phải từ 1 đến 5 sao' },
        { status: 400 }
      );
    }

    if (String(comment).trim().length < 5) {
      return NextResponse.json(
        { success: false, message: 'Lời nhận xét phải có tối thiểu 5 ký tự' },
        { status: 400 }
      );
    }

    const { review, isUpdate } = await upsertReview({
      productId: prodId,
      userId: userIdNum,
      customerName: String(customerName).trim(),
      rating: numRating,
      comment: String(comment).trim(),
      orderCode: orderCode ? String(orderCode).trim() : null,
    });

    return NextResponse.json(
      {
        success: true,
        isUpdate,
        message: isUpdate
          ? 'Đã cập nhật đánh giá món ăn của bạn!'
          : 'Cảm ơn bạn đã gửi đánh giá món ăn!',
        data: review,
      },
      { status: isUpdate ? 200 : 201 }
    );
  } catch (error: any) {
    console.error('Error submitting review:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi khi gửi đánh giá' }, { status: 500 });
  }
}
