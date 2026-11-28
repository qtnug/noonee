import { NextRequest, NextResponse } from 'next/server';
import {
  getOrders,
  createOrder,
  getProducts,
  hasUserPaidFirstVietqr,
  hasUserUsedCoupon,
  getUserSpendingStats,
  getGroupOrderByCode,
  completeGroupOrder,
  getCouponByCode,
  isDatabaseError,
} from '@/lib/db';
import { formatVND, generateOrderCode, maskPhoneNumber } from '@/lib/utils';
import { normalizeBranchId } from '@/lib/cartUtils';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { resolveLiveUser, AuthError } from '@/lib/auth';
import { validateCoupon } from '@/lib/coupons';
import { getMembershipTier } from '@/lib/membership';
import { calculateGroupDiscount } from '@/lib/groupOrder';
import { computeDineInLinePrice } from '@/lib/orderRules';
import { sanitizeText } from '@/lib/security';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    let liveUser;
    try {
      liveUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const search = searchParams.get('search') || undefined;
    const branchParam = searchParams.get('branchId') || searchParams.get('branch');
    let branchId = branchParam && branchParam !== 'all' ? parseInt(branchParam) : undefined;
    const userIdParam = searchParams.get('userId');
    const orderTypeParam = searchParams.get('orderType');
    const orderType = orderTypeParam === 'online' || orderTypeParam === 'dinein' ? orderTypeParam : undefined;
    const includeItems = searchParams.get('includeItems') === '1';
    const page = searchParams.get('page') ? parseInt(searchParams.get('page')!) : undefined;
    const limit = searchParams.get('limit') ? parseInt(searchParams.get('limit')!) : undefined;

    let targetUserId: number | undefined;
    const isPersonalLookup = userIdParam && parseInt(userIdParam) === liveUser.id;

    if (liveUser.role === 'admin') {
      targetUserId = userIdParam ? parseInt(userIdParam) : undefined;
    } else if ((liveUser.role === 'manager' || liveUser.role === 'staff') && !isPersonalLookup) {
      targetUserId = undefined;
      branchId = liveUser.branchId || 1;
    } else {
      // Regular customer (or staff viewing personal orders) can only see their own orders
      targetUserId = liveUser.id;
    }

    let orders = await getOrders({ status, search, userId: targetUserId, branchId, orderType, includeItems, page, limit });

    // Staff only sees customer name, delivery address, and partially masked phone number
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

export async function POST(request: NextRequest) {
  try {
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

    const body = await request.json();
    const { customerName, customerPhone, deliveryAddress, notes, items, paymentMethod, couponCode, freeshipCouponCode, useWallet, groupCode, hp_bot_trap, branchId, branchName } = body;

    // Anti-bot honeypot check (STT 1)
    if (hp_bot_trap) {
      return NextResponse.json(
        { success: false, message: 'Yêu cầu bị từ chối do phát hiện bot tự động' },
        { status: 400 }
      );
    }

    // Use authenticated live user ID directly
    const userId = authUser.id;
    const cleanCustomerName = sanitizeText(customerName, 100);
    const cleanDeliveryAddress = sanitizeText(deliveryAddress, 255);
    const cleanNotes = sanitizeText(notes || '', 400);

    // Authoritative group verification before item validation so group items come from DB
    let groupDiscountAmount = 0;
    let validatedGroupCode: string | null = null;
    let verifiedGroupMemberCount = 0;
    let sourceItems: any[] = Array.isArray(items) ? items : [];

    if (groupCode) {
      const group = await getGroupOrderByCode(String(groupCode).trim());
      if (!group) {
        return NextResponse.json({ success: false, message: 'Nhóm đặt món không tồn tại trong hệ thống.' }, { status: 400 });
      }
      if (group.status !== 'locked') {
        return NextResponse.json({ success: false, message: 'Đơn nhóm này đã được hoàn tất thanh toán trước đó!' }, { status: 400 });
      }
      if (group.hostUserId !== userId) {
        return NextResponse.json({ success: false, message: 'Chỉ trưởng nhóm mới có quyền tiến hành thanh toán đơn nhóm này.' }, { status: 403 });
      }
      if ((group.members?.length || 0) < 2) {
        return NextResponse.json({ success: false, message: 'Đơn nhóm cần tối thiểu 2 người để đặt hàng.' }, { status: 400 });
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

    // Validate phone number format (Vietnamese mobile 10 digits)
    const phoneRegex = /^(0)(3|5|7|8|9)[0-9]{8}$/;
    if (!phoneRegex.test(String(customerPhone).trim())) {
      return NextResponse.json(
        { success: false, message: 'Số điện thoại nhận hàng không đúng định dạng (10 chữ số, bắt đầu bằng 03, 05, 07, 08, 09)' },
        { status: 400 }
      );
    }

    // SERVER-SIDE PRICE & BRANCH VALIDATION (C8, H17)
    // Fetch products from database to ensure genuine prices and branch availability
    const targetBranchId = normalizeBranchId(branchId);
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
      const qty = parseInt(it.quantity);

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
        Number(dbProduct.branchId) !== targetBranchId
      ) {
        const targetLabel = targetBranchId === 2 ? 'Cơ sở 2 (269 Cầu Giấy)' : 'Cơ sở 1 (120 Yên Lãng)';
        return NextResponse.json(
          {
            success: false,
            message: `Món "${dbProduct.name}" không phục vụ tại ${targetLabel}. Vui lòng xóa món này khỏi giỏ hàng hoặc chuyển đúng cơ sở.`,
          },
          { status: 400 }
        );
      }

      // Compute authoritative unit price & formatted toppings string strictly from DB definition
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

    // Validate Food Discount & Freeship Coupons (fetch user promo stats once)
    let discountAmount = 0;
    let validCouponCode: string | null = null;
    let validFreeshipCode: string | null = null;
    let freeshipDiscount = 0;
    let isFullFreeship = false;

    if (couponCode || freeshipCouponCode) {
      let isFirstPaid = false;
      let spendingStats = { totalSpent: 0, orderCount: 0 };
      let dbCoupon = null;
      let dbFreeship = null;

      try {
        [isFirstPaid, spendingStats, dbCoupon, dbFreeship] = await Promise.all([
          hasUserPaidFirstVietqr(userId),
          getUserSpendingStats(userId),
          couponCode ? getCouponByCode(couponCode) : Promise.resolve(null),
          freeshipCouponCode ? getCouponByCode(freeshipCouponCode) : Promise.resolve(null),
        ]);
      } catch (err: any) {
        console.error('Error fetching coupon or user stats for order creation:', err);
        return NextResponse.json(
          {
            success: false,
            message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn khi kiểm tra mã ưu đãi. Vui lòng thử lại sau.',
          },
          { status: isDatabaseError(err) ? 503 : 500 }
        );
      }

      const userTier = getMembershipTier(spendingStats.totalSpent).tier;
      const isNewUser = !isFirstPaid;

      if (couponCode) {
        const validation = validateCoupon(couponCode, subtotal, paymentMethod || 'Sepay', isNewUser, userTier, validatedCouponItems, dbCoupon ? [dbCoupon] : []);
        if (!validation.valid) {
          return NextResponse.json(
            { success: false, message: `Mã giảm giá "${couponCode}" không hợp lệ: ${validation.message || 'Không đủ điều kiện'}` },
            { status: 400 }
          );
        }
        if (validation.coupon?.isOneTimeUse && (await hasUserUsedCoupon(userId, validation.coupon.code))) {
          return NextResponse.json(
            { success: false, message: `Mã "${validation.coupon.code}" chỉ được sử dụng 1 lần cho mỗi tài khoản` },
            { status: 400 }
          );
        }
        discountAmount = validation.discountAmount;
        validCouponCode = validation.coupon ? validation.coupon.code : String(couponCode).toUpperCase();
      }

      if (freeshipCouponCode) {
        const freeshipValidation = validateCoupon(freeshipCouponCode, subtotal, paymentMethod || 'Sepay', isNewUser, userTier, validatedCouponItems, dbFreeship ? [dbFreeship] : []);
        if (!freeshipValidation.valid || freeshipValidation.coupon?.couponType !== 'freeship') {
          return NextResponse.json(
            { success: false, message: `Mã freeship "${freeshipCouponCode}" không hợp lệ: ${freeshipValidation.message || 'Không đủ điều kiện'}` },
            { status: 400 }
          );
        }
        if (freeshipValidation.coupon?.isOneTimeUse && (await hasUserUsedCoupon(userId, freeshipValidation.coupon.code))) {
          return NextResponse.json(
            { success: false, message: `Mã "${freeshipValidation.coupon.code}" chỉ được sử dụng 1 lần cho mỗi tài khoản` },
            { status: 400 }
          );
        }
        validFreeshipCode = freeshipValidation.coupon.code;
        freeshipDiscount = freeshipValidation.discountAmount;
        isFullFreeship = validFreeshipCode === 'FREESHIP' || freeshipValidation.coupon.discountValue <= 0;
      }
    }

    // Apply verified group discount (giảm trực tiếp không cần voucher: 3 người -> 2%, 5 người -> 5%, 10 người -> 10%)
    if (validatedGroupCode) {
      const groupDisc = calculateGroupDiscount(verifiedGroupMemberCount);
      if (groupDisc.percentage > 0) {
        groupDiscountAmount = Math.round(subtotal * (groupDisc.percentage / 100));
        discountAmount += groupDiscountAmount;
      }
    }

    const chosenBranchId = targetBranchId;
    const chosenBranchName = branchName || (chosenBranchId === 2 ? 'NooNee - Cơ sở 269 Cầu Giấy' : 'NooNee - Cơ sở 120 Yên Lãng');

    const { calculateDistanceFromStore } = await import('@/lib/goong');
    const distanceResult = await calculateDistanceFromStore({
      address: cleanDeliveryAddress,
      branchId: chosenBranchId,
    });
    if (process.env.NODE_ENV === 'production' && distanceResult.isSimulated) {
      return NextResponse.json({ success: false, message: 'Chưa xác minh được phí giao hàng. Vui lòng thử lại.' }, { status: 503 });
    }
    if (distanceResult.isOutOfRange) return NextResponse.json({ success: false, message: 'Địa chỉ ngoài phạm vi giao hàng' }, { status: 400 });
    const shippingFee = distanceResult.shippingFee;
    const effectiveShippingDiscount = isFullFreeship ? shippingFee : Math.min(shippingFee, freeshipDiscount);
    const finalShippingFee = Math.max(0, shippingFee - effectiveShippingDiscount);
    const effectiveFoodDiscount = discountAmount; // includes food coupon + group discount
    const totalBeforeWallet = Math.max(0, subtotal - effectiveFoodDiscount + finalShippingFee);

    // Handle Virtual Wallet Balance Deduction
    let walletAmountUsed = 0;
    if (useWallet && userId) {
      const { getUserWalletBalance } = await import('@/lib/db');
      const currentWallet = await getUserWalletBalance(userId);
      if (currentWallet > 0) {
        walletAmountUsed = Math.min(currentWallet, totalBeforeWallet);
      }
    }

    const finalAmountToPay = Math.max(0, totalBeforeWallet - walletAmountUsed);
    const isFullyPaidByWallet = walletAmountUsed > 0 && finalAmountToPay === 0;
    const orderCode = generateOrderCode();

    const order = await createOrder({
      orderCode,
      userId,
      customerName: cleanCustomerName,
      customerPhone: String(customerPhone).trim(),
      deliveryAddress: cleanDeliveryAddress,
      notes: cleanNotes,
      totalAmount: finalAmountToPay,
      shippingFee: finalShippingFee,
      discountAmount: effectiveFoodDiscount,
      couponCode: validCouponCode,
      freeshipCouponCode: validFreeshipCode,
      groupCode: validatedGroupCode,
      paymentMethod: isFullyPaidByWallet ? 'Wallet' : (paymentMethod || 'Sepay'),
      paymentStatus: isFullyPaidByWallet ? 'Paid' : 'Unpaid',
      walletAmountUsed,
      branchId: chosenBranchId,
      branchName: chosenBranchName,
      items: validatedItems,
    });

    if (validatedGroupCode) {
      await completeGroupOrder(validatedGroupCode, orderCode);
    }

    return NextResponse.json(
      {
        success: true,
        data: order,
        groupDiscountAmount,
        fullyPaidByWallet: isFullyPaidByWallet,
        walletAmountUsed,
      },
      { status: 201 }
    );
  } catch (error: any) {
    console.error('Error in POST /api/orders:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi hệ thống khi tạo đơn hàng' }, { status: 500 });
  }
}
