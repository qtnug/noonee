/**
 * API Route quản lý danh sách sản phẩm (món ăn) trong thực đơn NooNee Food.
 * Thuộc tính năng Thực đơn (Menu) cho khách hàng và Quản lý sản phẩm cho Admin/Manager.
 * - GET: Lấy danh sách món ăn theo danh mục, từ khóa tìm kiếm, món nổi bật, chi nhánh và phân trang.
 * - POST: Thêm món ăn mới vào thực đơn (chỉ dành cho Admin hoặc Manager).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getProducts, createProduct, logAdminAction, isDatabaseError } from '@/lib/db';
import { resolveLiveUser, AuthError } from '@/lib/auth';
import { generateSlug } from '@/lib/utils';
import { checkRateLimit, getClientIp, getRateLimitHeaders } from '@/lib/rateLimit';
import { sanitizeText } from '@/lib/security';

export const dynamic = 'force-dynamic';

/**
 * Ánh xạ mã lỗi SQL Server (trùng lặp, khóa ngoại, thiếu trường bắt buộc, mất kết nối)
 * sang HTTP status code và thông báo tiếng Việt thân thiện.
 */
function mapCatalogSqlError(error: any, fallbackMsg: string) {
  const num = Number(error?.number ?? error?.originalError?.info?.number);
  if (num === 547 || num === 2627 || num === 2601) {
    return NextResponse.json(
      { success: false, message: 'Dữ liệu món ăn bị trùng lặp hoặc tham chiếu danh mục không hợp lệ' },
      { status: 409 }
    );
  }
  if (num === 515) {
    return NextResponse.json(
      { success: false, message: 'Thiếu trường dữ liệu bắt buộc cho món ăn' },
      { status: 400 }
    );
  }
  if (isDatabaseError(error)) {
    return NextResponse.json(
      { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
      { status: 503 }
    );
  }
  return NextResponse.json({ success: false, message: fallbackMsg }, { status: 500 });
}

/**
 * GET /api/products
 * Trả về danh sách món ăn đang phục vụ theo bộ lọc và áp dụng cache HTTP phù hợp.
 */
export async function GET(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    
    // Giới hạn tần suất chống thu thập dữ liệu tự động: tối đa 80 lượt/phút mỗi IP
    const rateCheck = checkRateLimit(`products_get:${ip}`, 80, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Tần suất tải thực đơn vượt quá ngưỡng cho phép.' },
        { status: 429, headers: getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs) }
      );
    }

    // Đọc và chuẩn hóa các tham số lọc từ query string
    const { searchParams } = new URL(request.url);
    const categoryId = searchParams.get('categoryId') ? parseInt(searchParams.get('categoryId')!, 10) : undefined;
    const rawSearch = searchParams.get('search') || undefined;
    const search = rawSearch ? sanitizeText(rawSearch, 100) : undefined;
    const isFeatured =
      searchParams.get('featured') === 'true' ||
      searchParams.get('isFeatured') === 'true';
    const branchParam = searchParams.get('branchId') || searchParams.get('branch');
    const branchId = branchParam === 'all' ? 'all' : branchParam ? parseInt(branchParam, 10) : undefined;
    const rawPage = searchParams.get('page') ? parseInt(searchParams.get('page')!, 10) : NaN;
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : undefined;
    const rawLimit = searchParams.get('limit') ? parseInt(searchParams.get('limit')!, 10) : NaN;
    const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(200, rawLimit) : 200;

    const products = await getProducts({ categoryId, search, isFeatured, branchId, page, limit });
    return NextResponse.json(
      { success: true, data: products },
      {
        headers: {
          'Cache-Control': isFeatured
            ? 'no-store, max-age=0'
            : 'public, s-maxage=15, stale-while-revalidate=30',
        },
      }
    );
  } catch (error: any) {
    console.error('Error fetching products:', error);
    return mapCatalogSqlError(error, 'Đã xảy ra lỗi khi lấy danh sách món ăn');
  }
}

/**
 * POST /api/products
 * Tạo món ăn mới (yêu cầu quyền Admin hoặc Manager), tự động gán chi nhánh nếu người tạo là Manager.
 */
export async function POST(request: NextRequest) {
  try {
    // Giới hạn tần suất tạo món mới theo IP (tối đa 20 lần/phút)
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`products_post:${ip}`, 20, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Thao tác quá nhanh. Vui lòng chờ giây lát.' },
        { status: 429, headers: getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs) }
      );
    }

    let liveUser;
    try {
      liveUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    // Chỉ Admin hoặc Manager mới được phép thêm món ăn
    if (liveUser.role !== 'admin' && liveUser.role !== 'manager') {
      return NextResponse.json(
        { success: false, message: 'Bạn không có quyền thêm món ăn mới' },
        { status: 403 }
      );
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Dữ liệu JSON không hợp lệ' }, { status: 400 });
    }

    const cleanName = sanitizeText(body?.name, 150);
    const parsedPrice = Number(body?.price);
    const parsedCategoryId = Number(body?.categoryId);

    if (!cleanName || !Number.isFinite(parsedPrice) || parsedPrice < 0 || !Number.isInteger(parsedCategoryId) || parsedCategoryId < 1) {
      return NextResponse.json(
        { success: false, message: 'Vui lòng cung cấp tên món, giá (>= 0) và danh mục hợp lệ' },
        { status: 400 }
      );
    }

    const parsedPrepTime = body?.prepTime !== undefined ? Number(body.prepTime) : 15;
    if (!Number.isInteger(parsedPrepTime) || parsedPrepTime < 1) {
      return NextResponse.json({ success: false, message: 'Thời gian chuẩn bị phải là số nguyên >= 1' }, { status: 400 });
    }

    // Manager chỉ được tạo món thuộc chi nhánh mình quản lý; Admin có thể tạo món dùng chung (null) hoặc theo chi nhánh 1/2
    let resolvedBranchId: number | null;
    if (liveUser.role === 'manager') {
      resolvedBranchId = liveUser.branchId || 1;
    } else if (body.branchId === null || body.branchId === undefined || body.branchId === '') {
      resolvedBranchId = null;
    } else {
      const bNum = Number(body.branchId);
      if (bNum !== 1 && bNum !== 2) {
        return NextResponse.json({ success: false, message: 'Cơ sở không hợp lệ (chỉ nhận null, 1 hoặc 2)' }, { status: 400 });
      }
      resolvedBranchId = bNum;
    }

    if (body.toppings !== undefined && !Array.isArray(body.toppings)) {
      return NextResponse.json({ success: false, message: 'Danh sách topping không hợp lệ' }, { status: 400 });
    }

    const cleanDesc = sanitizeText(body.description || '', 1000);
    const slug = body.slug ? generateSlug(sanitizeText(body.slug, 150)) : generateSlug(cleanName);

    const newProduct = await createProduct({
      categoryId: parsedCategoryId,
      name: cleanName,
      slug,
      description: cleanDesc,
      price: Math.round(parsedPrice),
      image: body.image ? String(body.image).trim().slice(0, 500) : 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80',
      isAvailable: body.isAvailable !== undefined ? Boolean(body.isAvailable) : true,
      isFeatured: body.isFeatured !== undefined ? Boolean(body.isFeatured) : false,
      rating: 5.0,
      prepTime: parsedPrepTime,
      branchId: resolvedBranchId,
      toppings: body.toppings || [],
    });

    // Ghi log thao tác quản trị khi tạo món thành công
    await logAdminAction({
      adminId: liveUser.id,
      adminName: liveUser.fullName || liveUser.username,
      adminRole: liveUser.role,
      branchId: resolvedBranchId,
      action: 'CREATE_PRODUCT',
      targetType: 'Product',
      targetId: String(newProduct.id),
      details: `Thêm món "${cleanName}" (${Math.round(parsedPrice).toLocaleString('vi-VN')}đ)`,
    });

    return NextResponse.json({ success: true, data: newProduct }, { status: 201 });
  } catch (error: any) {
    console.error('Error creating product:', error);
    return mapCatalogSqlError(error, 'Đã xảy ra lỗi khi tạo món ăn mới');
  }
}
