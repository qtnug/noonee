/**
 * @fileoverview API Route xử lý đơn hàng ăn tại bàn (`/api/dine-in/orders`) của NooNee Food.
 * Hỗ trợ tra cứu trạng thái đơn tại bàn theo mã đơn (`GET`) và tạo đơn tại bàn từ mã QR hoặc
 * giao diện nhân viên/quản lý (`POST`), có tính lại giá phía máy chủ, kiểm tra token bàn và chống spam đơn COD.
 */
import { NextRequest, NextResponse } from 'next/server';
import {
  countPendingUnpaidDineInOrdersForTable,
  createOrder,
  getOrderByCode,
  getProducts,
  getTableByParams,
  logAdminAction,
} from '@/lib/db';
import { generateOrderCode } from '@/lib/utils';
import { checkRateLimit, getClientIp, getRateLimitHeaders } from '@/lib/rateLimit';
import { resolveLiveUser, isPortalRole } from '@/lib/auth';
import { sanitizeText } from '@/lib/security';
import { computeDineInLinePrice } from '@/lib/orderRules';

// Tắt cache tĩnh để luôn cập nhật đúng trạng thái bếp và thanh toán của đơn tại bàn
export const dynamic = 'force-dynamic';

/**
 * Tra cứu thông tin tóm tắt của đơn hàng tại bàn theo mã đơn (`?code=...`).
 * Giới hạn 40 lượt/phút trên mỗi IP để tránh quét mã đơn hàng loạt.
 */
export async function GET(request: NextRequest) {
  // Giới hạn tần suất tra cứu đơn theo IP
  const ip = getClientIp(request);
  const rateCheck = checkRateLimit(`dinein_get:${ip}`, 40, 60000);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { success: false, message: 'Thao tác quá nhanh, vui lòng thử lại sau.' },
      { status: 429, headers: getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs) }
    );
  }
  const { searchParams } = new URL(request.url);
  const code = (searchParams.get('code') || '').trim();
  if (!code) {
    return NextResponse.json({ success: false, message: 'Thiếu mã đơn' }, { status: 400 });
  }
  // Chỉ trả về nếu đơn tồn tại và thuộc loại đơn ăn tại bàn (`dinein`)
  const order = await getOrderByCode(code);
  if (!order || order.orderType !== 'dinein') {
    return NextResponse.json({ success: false, message: 'Không tìm thấy đơn tại bàn' }, { status: 404 });
  }
  return NextResponse.json({
    success: true,
    data: {
      orderCode: order.orderCode,
      status: order.status,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      totalAmount: order.totalAmount,
      tableName: order.tableName,
      branchId: order.branchId,
      branchName: order.branchName,
      items: order.items || [],
      createdAt: order.createdAt,
    },
  });
}

/**
 * Tạo mới một đơn hàng tại bàn (`orderType = 'dinein'`).
 * Xác thực bàn qua `branchId`, `tableNumber` và `token` trên QR; tự tính lại đơn giá món + topping
 * từ SQL Server và ghi nhật ký thao tác nếu đơn được nhân viên/quản lý tạo hộ trên portal.
 */
export async function POST(request: NextRequest) {
  try {
    // Giới hạn tối đa 10 lượt đặt món tại bàn mỗi phút trên mỗi IP
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`dinein:${ip}`, 10, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Thao tác quá nhanh, vui lòng thử lại sau.' },
        { status: 429, headers: getRateLimitHeaders(rateCheck.limit, rateCheck.remaining, rateCheck.resetMs) }
      );
    }

    // Cho phép khách vãng lai đặt món không cần đăng nhập; nếu có phiên đăng nhập thì lấy user thực tế
    let liveUser = null;
    try {
      liveUser = await resolveLiveUser(request);
    } catch {
      liveUser = null;
    }

    const body = await request.json();
    const { branchId = 1, tableNumber, token, customerName, notes, items, paymentMethod = 'COD' } = body;

    // Kiểm tra thông tin xác thực bàn và danh sách món bắt buộc
    if (!tableNumber || !token || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ success: false, message: 'Thiếu xác thực bàn hoặc danh sách món' }, { status: 400 });
    }

    // Chuẩn hóa cơ sở (1 hoặc 2) và đối chiếu mã bàn + token QR trong cơ sở dữ liệu
    const cleanBranch = Number(branchId) === 2 ? 2 : 1;
    const table = await getTableByParams(cleanBranch, String(tableNumber), String(token));
    if (!table) {
      return NextResponse.json({ success: false, message: 'Bàn không hợp lệ, đang tạm khóa hoặc mã QR đã đổi mới' }, { status: 404 });
    }

    // Phân quyền theo cơ sở: quản lý và nhân viên chỉ được tạo đơn tại bàn thuộc cơ sở mình phụ trách
    if (liveUser && (liveUser.role === 'manager' || liveUser.role === 'staff') && (liveUser.branchId || 1) !== table.branchId) {
      return NextResponse.json({ success: false, message: 'Nhân viên chỉ được tạo đơn tại bàn thuộc cơ sở của mình' }, { status: 403 });
    }

    // Tải thực đơn hiện hành của cơ sở để kiểm tra trạng thái phục vụ và tính giá phía máy chủ
    const dbProducts = await getProducts({ branchId: table.branchId });
    const productMap = new Map(dbProducts.map((p) => [p.id, p]));

    let totalAmount = 0;
    const normalizedItems: {
      productId: number;
      productName: string;
      price: number;
      quantity: number;
      toppings?: string | null;
      note?: string | null;
    }[] = [];

    // Chuẩn hóa từng dòng món, giới hạn số lượng 1–50 và tính lại đơn giá (món + topping) từ DB
    for (const item of items) {
      const p = productMap.get(Number(item.productId));
      if (!p || !p.isAvailable || (p.branchId !== null && p.branchId !== undefined && Number(p.branchId) !== table.branchId)) {
        return NextResponse.json(
          { success: false, message: `Món "${item.productName || item.productId}" hiện không phục vụ tại cơ sở này` },
          { status: 400 }
        );
      }
      const qty = Math.max(1, Math.min(50, Math.floor(Number(item.quantity || 1))));
      const { unitPrice, toppingNames } = computeDineInLinePrice(p, item.selectedToppings);
      totalAmount += unitPrice * qty;
      normalizedItems.push({
        productId: p.id,
        productName: p.name,
        price: unitPrice,
        quantity: qty,
        toppings: toppingNames.length > 0 ? toppingNames.join(', ') : null,
        note: item.note ? sanitizeText(String(item.note), 120) : null,
      });
    }

    // Chống spam đơn COD tại bàn đối với khách tự đặt: tối đa 3 đơn chưa thanh toán đang chờ cùng lúc
    const method: 'COD' | 'Sepay' = paymentMethod === 'Sepay' ? 'Sepay' : 'COD';
    if (method === 'COD' && !(liveUser && isPortalRole(liveUser.role))) {
      const pendingCount = await countPendingUnpaidDineInOrdersForTable(table.id);
      if (pendingCount >= 3) {
        return NextResponse.json(
          {
            success: false,
            message: 'Bàn hiện có nhiều đơn COD đang chờ bếp xác nhận. Vui lòng đợi nhân viên phục vụ hoặc thanh toán bằng VietQR.',
          },
          { status: 429 }
        );
      }
    }
    const orderCode = generateOrderCode();
    const cleanGuestName = sanitizeText(String(customerName || ''), 80) || `Khách · ${table.tableName}`;

    // Lưu đơn hàng tại bàn vào SQL Server
    const order = await createOrder({
      orderCode,
      userId: liveUser?.id || null,
      customerName: cleanGuestName,
      customerPhone: 'Tại bàn',
      deliveryAddress: `Tại bàn: ${table.tableName} (${table.tableNumber})`,
      notes: notes ? sanitizeText(String(notes), 300) : '',
      totalAmount,
      shippingFee: 0,
      discountAmount: 0,
      paymentMethod: method,
      paymentStatus: 'Unpaid',
      branchId: table.branchId,
      orderType: 'dinein',
      tableId: table.id,
      tableName: `${table.tableNumber} · ${table.tableName}`,
      items: normalizedItems,
    });

    // Ghi nhật ký kiểm toán nếu đơn tại bàn được nhân viên/quản lý/admin tạo từ portal
    if (liveUser && isPortalRole(liveUser.role)) {
      await logAdminAction({
        adminId: liveUser.id,
        adminName: liveUser.fullName || liveUser.username,
        adminRole: liveUser.role,
        branchId: table.branchId,
        action: 'CREATE_DINEIN_ORDER',
        targetType: 'Order',
        targetId: order.orderCode,
        details: `Lên đơn tại bàn ${table.tableNumber} (#${order.orderCode}, ${totalAmount.toLocaleString('vi-VN')}đ, ${method === 'Sepay' ? 'VietQR' : 'COD'})`,
      });
    }

    return NextResponse.json({ success: true, data: order });
  } catch (error) {
    console.error('POST /api/dine-in/orders error:', error);
    return NextResponse.json({ success: false, message: 'Không thể tạo đơn tại bàn' }, { status: 500 });
  }
}
