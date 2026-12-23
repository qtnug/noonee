/**
 * API Route quản lý danh sách đơn hàng và tạo đơn hàng giao tận nơi (Online / Đặt nhóm).
 * Thuộc tính năng Đặt hàng, Thanh toán (SePay / COD / Ví NooNee) và Quản lý đơn hàng của NooNee Food.
 * - GET: Lấy danh sách đơn hàng theo phân quyền (Admin xem tất cả, Manager/Staff xem theo chi nhánh, Khách chỉ xem đơn của mình).
 * - POST: Tạo đơn hàng mới với đầy đủ kiểm tra bảo mật, giá gốc từ CSDL, mã giảm giá, phí ship theo khoảng cách và trừ ví.
 */
import { NextRequest, NextResponse } from 'next/server';
import {
  getOrders,
  createOrder,
  getProducts,
  hasUserPaidFirstVietqr,
  hasUserUsedCoupon,
  getUserSpendingStats,
  getGroupOrderByCode,
  getCouponByCode,
  getUserWalletBalance,
  OrderConflictError,
  OrderValidationError,
  isDatabaseError,
} from '@/lib/db';
import { formatVND, generateOrderCode, maskPhoneNumber } from '@/lib/utils';
import { normalizeBranchId } from '@/lib/cartUtils';
import { getBranchById } from '@/lib/branches';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { resolveLiveUser, AuthError } from '@/lib/auth';
import { validateCoupon } from '@/lib/coupons';
import { getMembershipTier } from '@/lib/membership';
import { calculateGroupDiscount } from '@/lib/groupOrder';
import { calculateOrderPricing, computeDineInLinePrice } from '@/lib/orderRules';
import { sanitizeText } from '@/lib/security';
import { calculateDistanceFromStore } from '@/lib/goong';
import type { Coupon } from '@/types';

export const dynamic = 'force-dynamic';

/**
 * GET /api/orders
 * Lấy danh sách đơn hàng có hỗ trợ lọc, tìm kiếm, phân trang và phân quyền chặt chẽ theo vai trò người dùng.
 */
export async function GET(request: NextRequest) {
  try {
    // Xác thực phiên người dùng hiện tại từ cookie/token
    let liveUser;
    try {
      liveUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    // Trích xuất các tham số lọc và phân trang từ query string
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const search = searchParams.get('search') || undefined;
    const branchParam = searchParams.get('branchId') || searchParams.get('branch');
    let branchId = branchParam && branchParam !== 'all' ? parseInt(branchParam, 10) : undefined;
    const userIdParam = searchParams.get('userId');
    const orderTypeParam = searchParams.get('orderType');
    const orderType = orderTypeParam === 'online' || orderTypeParam === 'dinein' ? orderTypeParam : undefined;
    const includeItems = searchParams.get('includeItems') === '1';
    const rawPage = searchParams.get('page') ? parseInt(searchParams.get('page')!, 10) : NaN;
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : undefined;
    const rawLimit = searchParams.get('limit') ? parseInt(searchParams.get('limit')!, 10) : NaN;
    const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(200, rawLimit) : undefined;

    // Xác định phạm vi userId/branchId được phép truy vấn dựa trên vai trò
    let targetUserId: number | undefined;
    const isPersonalLookup = userIdParam && parseInt(userIdParam, 10) === liveUser.id;

    if (liveUser.role === 'admin') {
      targetUserId = userIdParam ? parseInt(userIdParam, 10) : undefined;
    } else if ((liveUser.role === 'manager' || liveUser.role === 'staff') && !isPersonalLookup) {
      targetUserId = undefined;
      branchId = liveUser.branchId || 1;
    } else {
      // Khách hàng thông thường (hoặc nhân viên đang tra cứu đơn cá nhân) chỉ được xem đơn của chính mình
      targetUserId = liveUser.id;
    }

    let orders = await getOrders({ status, search, userId: targetUserId, branchId, orderType, includeItems, page, limit });

    // Nhân viên chỉ được xem tên, địa chỉ giao hàng và số điện thoại đã che bớt ký tự
    if (liveUser.role === 'staff' && !isPersonalLookup) {
      orders = orders.map((o) => ({
        ...o,
        customerPhone: maskPhoneNumber(o.customerPhone),
      }));
    }

    return NextResponse.json({ success: true, data: orders });
  } catch (error: any) {
    console.error('Error fetching orders:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi khi tải danh sách đơn hàng' }, { status: 500 });
  }
}

/**
 * POST /api/orders
 * Tạo đơn hàng mới (đơn cá nhân hoặc thanh toán đơn đặt nhóm).
 * Toàn bộ đơn giá, topping, giảm giá, phí vận chuyển và số dư ví đều được tính toán/xác thực lại phía server.
 */
export async function POST(request: NextRequest) {
  try {
    // Giới hạn tần suất tạo đơn theo IP (tối đa 15 đơn/phút) để chống spam
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`order:${ip}`, 15, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Bạn đang tạo đơn quá nhanh. Vui lòng chờ 1 phút trước khi thử lại.' },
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

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Dữ liệu JSON không hợp lệ' }, { status: 400 });
    }

    const {
      customerName,
      customerPhone,
      deliveryAddress,
      notes,
      items,
      paymentMethod,
      couponCode,
      freeshipCouponCode,
      useWallet,
      groupCode,
      hp_bot_trap,
      branchId,
      placeId,
    } = body || {};

    // Kiểm tra bẫy chống bot tự động (honeypot)
    if (hp_bot_trap) {
      return NextResponse.json(
        { success: false, message: 'Yêu cầu bị từ chối do phát hiện bot tự động' },
        { status: 400 }
      );
    }

    const rawPaymentMethod =
      paymentMethod !== undefined && paymentMethod !== null && paymentMethod !== ''
        ? String(paymentMethod).trim()
        : 'Sepay';
    if (!['Sepay', 'COD', 'Wallet'].includes(rawPaymentMethod)) {
      return NextResponse.json(
        { success: false, message: 'Phương thức thanh toán không hợp lệ (chỉ hỗ trợ Sepay, COD, Wallet)' },
        { status: 400 }
      );
    }
    const requestedPaymentMethod = rawPaymentMethod as 'Sepay' | 'COD' | 'Wallet';

    // Sử dụng trực tiếp ID người dùng đã xác thực từ phiên đăng nhập
    const userId = authUser.id;
    const cleanCustomerName = sanitizeText(customerName, 100);
    const cleanDeliveryAddress = sanitizeText(deliveryAddress, 255);
    const cleanNotes = sanitizeText(notes || '', 400);

    // Xác thực đơn nhóm từ CSDL trước khi kiểm tra món ăn để đảm bảo danh sách món lấy từ dữ liệu chuẩn
    let groupDiscountAmount = 0;
    let validatedGroupCode: string | null = null;
    let verifiedGroupMemberCount = 0;
    let groupBranchId: number | null = null;
    let sourceItems: any[] = Array.isArray(items) ? items : [];

    if (groupCode) {
      const group = await getGroupOrderByCode(String(groupCode).trim());
      if (!group) {
        return NextResponse.json({ success: false, message: 'Nhóm đặt món không tồn tại trong hệ thống.' }, { status: 404 });
      }
      if (group.status === 'active') {
        return NextResponse.json(
          { success: false, message: 'Trưởng nhóm cần chốt món (khóa phòng) trước khi thanh toán.' },
          { status: 400 }
        );
      }
      if (group.status === 'completed') {
        return NextResponse.json(
          { success: false, message: 'Đơn nhóm này đã được hoàn tất thanh toán trước đó!' },
          { status: 409 }
        );
      }
      if (group.status !== 'locked') {
        return NextResponse.json(
          { success: false, message: 'Đơn nhóm này hiện không ở trạng thái sẵn sàng thanh toán.' },
          { status: 400 }
        );
      }
      if (group.hostUserId !== userId) {
        return NextResponse.json({ success: false, message: 'Chỉ trưởng nhóm mới có quyền tiến hành thanh toán đơn nhóm này.' }, { status: 403 });
      }
      if ((group.members?.length || 0) < 2) {
        return NextResponse.json({ success: false, message: 'Đơn nhóm cần tối thiểu 2 người để đặt hàng.' }, { status: 400 });
      }

      groupBranchId = normalizeBranchId(group.branchId);
      if (branchId !== undefined && branchId !== null && branchId !== '' && normalizeBranchId(branchId) !== groupBranchId) {
        return NextResponse.json(
          { success: false, message: 'Cơ sở giao hàng không khớp với cơ sở của phòng nhóm.' },
          { status: 400 }
        );
      }

      validatedGroupCode = group.code;
      verifiedGroupMemberCount = group.members?.length || 0;
      sourceItems = group.members.flatMap((m) =>
        (m.items || []).map((it) => {
          let parsedToppings: any[] = [];
          if (Array.isArray(it.selectedToppings)) {
            parsedToppings = it.selectedToppings;
          } else if (Array.isArray(it.toppings)) {
            parsedToppings = it.toppings;
          } else if (typeof it.toppings === 'string' && it.toppings.startsWith('[')) {
            try {
              const p = JSON.parse(it.toppings);
              if (Array.isArray(p)) parsedToppings = p;
            } catch {}
          }
          return {
            productId: it.productId,
            quantity: it.quantity,
            selectedToppings: parsedToppings,
            note: it.note ? `[Phần của ${m.name}] ${it.note}` : `[Phần của ${m.name}]`,
          };
        })
      );
      if (sourceItems.length === 0) {
        return NextResponse.json({ success: false, message: 'Đơn nhóm chưa có món ăn nào hợp lệ.' }, { status: 400 });
      }
    }

    if (!cleanCustomerName || !customerPhone || !cleanDeliveryAddress || sourceItems.length === 0) {
      return NextResponse.json(
        { success: false, message: 'Vui lòng cung cấp đầy đủ thông tin nhận hàng và món ăn' },
        { status: 400 }
      );
    }

    // Kiểm tra định dạng số điện thoại di động Việt Nam (10 chữ số)
    const phoneRegex = /^(0)(3|5|7|8|9)[0-9]{8}$/;
    if (!phoneRegex.test(String(customerPhone).trim())) {
      return NextResponse.json(
        { success: false, message: 'Số điện thoại nhận hàng không đúng định dạng (10 chữ số, bắt đầu bằng 03, 05, 07, 08, 09)' },
        { status: 400 }
      );
    }

    // KIỂM TRA GIÁ VÀ CHI NHÁNH PHÍA SERVER (chống giả mạo giá/chi nhánh từ client)
    const targetBranchId = groupBranchId ?? normalizeBranchId(branchId);
    const chosenBranch = getBranchById(targetBranchId);
    const chosenBranchId = chosenBranch.id;
    const chosenBranchName = chosenBranch.name;

    const dbProducts = await getProducts();
    const validatedItems: {
      productId: number;
      productName: string;
      price: number;
      quantity: number;
      toppings?: string | null;
      note?: string | null;
    }[] = [];
    const validatedCouponItems: { categoryId: number; isFeatured: boolean; name: string }[] = [];

    let subtotal = 0;

    for (const it of sourceItems) {
      const pId = Number(it.productId);
      const qty = parseInt(it.quantity, 10);

      if (!pId || isNaN(pId) || !qty || isNaN(qty) || qty <= 0 || qty > 99) {
        return NextResponse.json(
          { success: false, message: 'Thông tin món ăn hoặc số lượng không hợp lệ (tối đa 99 phần/món)' },
          { status: 400 }
        );
      }

      const dbProduct = dbProducts.find((p) => p.id === pId);
      if (!dbProduct) {
        return NextResponse.json(
          { success: false, message: `Món ăn có ID ${pId} không tồn tại trong hệ thống` },
          { status: 400 }
        );
      }

      if (!dbProduct.isAvailable) {
        return NextResponse.json(
          { success: false, message: `Món "${dbProduct.name}" hiện tạm thời ngưng phục vụ` },
          { status: 400 }
        );
      }

      if (
        dbProduct.branchId !== null &&
        dbProduct.branchId !== undefined &&
        Number(dbProduct.branchId) !== chosenBranchId
      ) {
        return NextResponse.json(
          {
            success: false,
            message: `Món "${dbProduct.name}" không phục vụ tại ${chosenBranch.name}. Vui lòng xóa món này khỏi giỏ hàng hoặc chuyển đúng cơ sở.`,
          },
          { status: 400 }
        );
      }

      // Tính đơn giá chuẩn và chuỗi topping từ định nghĩa gốc trong CSDL
      const requestedToppings = Array.isArray(it.selectedToppings)
        ? it.selectedToppings
        : typeof it.toppings === 'string' && it.toppings.trim() && Array.isArray(dbProduct.toppings)
        ? dbProduct.toppings.filter((top) => it.toppings.includes(top.name))
        : [];
      const { unitPrice: finalItemUnitPrice, matchedToppings } = computeDineInLinePrice(dbProduct, requestedToppings);
      const toppingsStr =
        matchedToppings.length > 0
          ? matchedToppings.map((t) => `${t.name} (+${formatVND(t.price)})`).join(', ')
          : null;

      const lineTotal = finalItemUnitPrice * qty;
      subtotal += lineTotal;

      validatedItems.push({
        productId: dbProduct.id,
        productName: dbProduct.name,
        price: finalItemUnitPrice,
        quantity: qty,
        toppings: toppingsStr,
        note: it.note ? sanitizeText(String(it.note), 150) : null,
      });
      validatedCouponItems.push({
        categoryId: dbProduct.categoryId,
        isFeatured: dbProduct.isFeatured,
        name: dbProduct.name,
      });
    }

    // Luôn lấy thống kê chi tiêu của người dùng để áp dụng ưu đãi phí giao hàng theo hạng thành viên
    let spendingStats = { totalSpent: 0, orderCount: 0, completedCount: 0 };
    let isFirstPaid = false;
    let dbCoupon: Coupon | null = null;
    let dbFreeship: Coupon | null = null;
    let currentWallet = 0;

    try {
      const [statsRes, firstPaidRes, foodCouponRes, freeshipCouponRes, walletRes] = await Promise.all([
        getUserSpendingStats(userId),
        couponCode || freeshipCouponCode ? hasUserPaidFirstVietqr(userId) : Promise.resolve(false),
        couponCode ? getCouponByCode(String(couponCode)) : Promise.resolve(null),
        freeshipCouponCode ? getCouponByCode(String(freeshipCouponCode)) : Promise.resolve(null),
        useWallet ? getUserWalletBalance(userId) : Promise.resolve(0),
      ]);
      spendingStats = statsRes;
      isFirstPaid = firstPaidRes;
      dbCoupon = foodCouponRes;
      dbFreeship = freeshipCouponRes;
      currentWallet = walletRes;
    } catch (err: any) {
      console.error('Error fetching user stats or coupons for order creation:', err);
      return NextResponse.json(
        {
          success: false,
          message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn khi kiểm tra ưu đãi. Vui lòng thử lại sau.',
        },
        { status: isDatabaseError(err) ? 503 : 500 }
      );
    }

    const tierInfo = getMembershipTier(spendingStats.totalSpent);
    const userTier = tierInfo.tier;
    const isNewUser = !isFirstPaid;

    let foodCouponDiscount = 0;
    let validCouponCode: string | null = null;
    let validFreeshipCode: string | null = null;
    let freeshipCouponInput: { code: string; discountValue?: number; discountAmount?: number } | null = null;

    // Kiểm tra và tính toán mức giảm từ mã giảm giá món ăn (nếu có)
    if (couponCode) {
      const validation = validateCoupon(
        couponCode,
        subtotal,
        requestedPaymentMethod,
        isNewUser,
        userTier,
        validatedCouponItems,
        dbCoupon ? [dbCoupon] : []
      );
      if (!validation.valid) {
        return NextResponse.json(
          { success: false, message: `Mã giảm giá "${couponCode}" không hợp lệ: ${validation.message || 'Không đủ điều kiện'}` },
          { status: 400 }
        );
      }
      if (validation.coupon?.isOneTimeUse && (await hasUserUsedCoupon(userId, validation.coupon.code))) {
        return NextResponse.json(
          { success: false, message: `Mã "${validation.coupon.code}" chỉ được sử dụng 1 lần cho mỗi tài khoản` },
          { status: 409 }
        );
      }
      foodCouponDiscount = validation.discountAmount;
      validCouponCode = validation.coupon ? validation.coupon.code : String(couponCode).toUpperCase();
    }

    // Kiểm tra và tính toán mức giảm từ mã miễn phí vận chuyển (nếu có)
    if (freeshipCouponCode) {
      const freeshipValidation = validateCoupon(
        freeshipCouponCode,
        subtotal,
        requestedPaymentMethod,
        isNewUser,
        userTier,
        validatedCouponItems,
        dbFreeship ? [dbFreeship] : []
      );
      if (!freeshipValidation.valid || freeshipValidation.coupon?.couponType !== 'freeship') {
        return NextResponse.json(
          { success: false, message: `Mã freeship "${freeshipCouponCode}" không hợp lệ: ${freeshipValidation.message || 'Không đủ điều kiện'}` },
          { status: 400 }
        );
      }
      if (freeshipValidation.coupon?.isOneTimeUse && (await hasUserUsedCoupon(userId, freeshipValidation.coupon.code))) {
        return NextResponse.json(
          { success: false, message: `Mã "${freeshipValidation.coupon.code}" chỉ được sử dụng 1 lần cho mỗi tài khoản` },
          { status: 409 }
        );
      }
      validFreeshipCode = freeshipValidation.coupon.code;
      freeshipCouponInput = {
        code: freeshipValidation.coupon.code,
        discountValue: freeshipValidation.coupon.discountValue,
        discountAmount: freeshipValidation.discountAmount,
      };
    }

    // Tính giảm giá theo số lượng thành viên nếu là đơn đặt nhóm
    if (validatedGroupCode) {
      const groupDisc = calculateGroupDiscount(verifiedGroupMemberCount);
      if (groupDisc.percentage > 0) {
        groupDiscountAmount = Math.round(subtotal * (groupDisc.percentage / 100));
      }
    }

    // Tính khoảng cách giao hàng và phí ship từ cơ sở đã chọn thông qua Goong/tọa độ
    const distanceResult = await calculateDistanceFromStore({
      placeId: typeof placeId === 'string' && placeId.trim() ? placeId.trim() : undefined,
      address: cleanDeliveryAddress,
      branchId: chosenBranchId,
    });
    if (distanceResult.isSimulated) {
      console.warn('[POST /api/orders] Using coordinate fallback for shipping calculation:', cleanDeliveryAddress);
    }
    if (distanceResult.isOutOfRange) {
      return NextResponse.json({ success: false, message: 'Địa chỉ ngoài phạm vi giao hàng' }, { status: 400 });
    }

    // Tổng hợp giá cuối cùng, khấu trừ ưu đãi thành viên, mã giảm giá và số dư ví
    const pricing = calculateOrderPricing({
      subtotal,
      baseShippingFee: distanceResult.shippingFee,
      memberShippingDiscount: tierInfo.shippingDiscount,
      foodCouponDiscount,
      groupDiscountAmount,
      freeshipCoupon: freeshipCouponInput,
      walletBalance: currentWallet,
      useWallet: Boolean(useWallet),
    });

    if (requestedPaymentMethod === 'Wallet' && !(Boolean(useWallet) && pricing.isFullyPaidByWallet)) {
      return NextResponse.json(
        { success: false, message: 'Số dư ví không đủ hoặc chưa chọn sử dụng ví để thanh toán toàn bộ bằng Ví NooNee' },
        { status: 400 }
      );
    }

    // Nếu phương thức hiệu lực đổi thành 'Wallet' (do ví trả đủ 100%), kiểm tra lại điều kiện phương thức thanh toán của coupon
    const effectivePaymentMethodForCoupon =
      Boolean(useWallet) && pricing.isFullyPaidByWallet ? 'Wallet' : requestedPaymentMethod;

    if (effectivePaymentMethodForCoupon !== requestedPaymentMethod) {
      if (validCouponCode && dbCoupon) {
        const recheck = validateCoupon(
          validCouponCode,
          subtotal,
          effectivePaymentMethodForCoupon,
          isNewUser,
          userTier,
          validatedCouponItems,
          [dbCoupon]
        );
        if (!recheck.valid) {
          return NextResponse.json(
            { success: false, message: `Mã giảm giá "${validCouponCode}" không hợp lệ: ${recheck.message || 'Không đủ điều kiện'}` },
            { status: 400 }
          );
        }
      }
      if (validFreeshipCode && dbFreeship) {
        const recheckShip = validateCoupon(
          validFreeshipCode,
          subtotal,
          effectivePaymentMethodForCoupon,
          isNewUser,
          userTier,
          validatedCouponItems,
          [dbFreeship]
        );
        if (!recheckShip.valid) {
          return NextResponse.json(
            { success: false, message: `Mã freeship "${validFreeshipCode}" không hợp lệ: ${recheckShip.message || 'Không đủ điều kiện'}` },
            { status: 400 }
          );
        }
      }
    }

    // Sinh mã đơn hàng duy nhất và lưu đơn vào cơ sở dữ liệu
    const orderCode = generateOrderCode();

    const order = await createOrder({
      orderCode,
      userId,
      customerName: cleanCustomerName,
      customerPhone: String(customerPhone).trim(),
      deliveryAddress: cleanDeliveryAddress,
      notes: cleanNotes,
      totalAmount: pricing.finalTotal,
      shippingFee: pricing.finalShippingFee,
      discountAmount: pricing.totalFoodDiscount,
      couponCode: validCouponCode,
      freeshipCouponCode: validFreeshipCode,
      groupCode: validatedGroupCode,
      paymentMethod: pricing.isFullyPaidByWallet ? 'Wallet' : requestedPaymentMethod,
      paymentStatus: pricing.isFullyPaidByWallet ? 'Paid' : 'Unpaid',
      walletAmountUsed: pricing.walletDeduction,
      branchId: chosenBranchId,
      branchName: chosenBranchName,
      items: validatedItems,
    });

    return NextResponse.json(
      {
        success: true,
        data: order,
        groupDiscountAmount,
        memberShippingDiscount: pricing.memberShippingDiscount,
        fullyPaidByWallet: pricing.isFullyPaidByWallet,
        walletAmountUsed: pricing.walletDeduction,
      },
      { status: 201 }
    );
  } catch (error: any) {
    console.error('Error in POST /api/orders:', error);
    if (error instanceof OrderConflictError) {
      return NextResponse.json({ success: false, message: error.message }, { status: 409 });
    }
    if (error instanceof OrderValidationError) {
      return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    }
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi hệ thống khi tạo đơn hàng' }, { status: 500 });
  }
}
