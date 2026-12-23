/**
 * Các quy tắc nghiệp vụ dùng chung (Shared Business Rules) cho đơn hàng NooNee Food:
 * - Khóa chỉnh sửa đơn đã hoàn thành/hủy (`isOrderLocked`)
 * - Kiểm tra quyền đánh giá món từ đơn hàng (`canUserReviewOrder`)
 * - Xác thực bàn ăn qua mã QR tại quán (`matchActiveTableByQr`)
 * - Tính giá từng dòng món ăn tại bàn kèm topping hợp lệ (`computeDineInLinePrice`)
 * - Tính tổng tiền đơn hàng đồng bộ giữa Checkout Client và API Server (`calculateOrderPricing`)
 */

/**
 * Kiểm tra đơn hàng đã ở trạng thái khóa (`Completed` hoặc `Cancelled`) không thể thay đổi trạng thái nữa.
 */
export function isOrderLocked(status: string | undefined | null): boolean {
  return status === 'Completed' || status === 'Cancelled';
}

/**
 * Xác thực người dùng hoặc khách vãng lai (theo `orderCode`) có đủ điều kiện đánh giá sản phẩm trong đơn hay không.
 * Yêu cầu đơn đã hoàn thành (`Completed`), có chứa `productId` và khớp chủ sở hữu đơn hàng.
 */
export function canUserReviewOrder(
  order: {
    status: string;
    userId?: number | null;
    orderCode: string;
    items?: { productId: number }[];
  },
  productId: number,
  userId?: number | null,
  orderCode?: string | null
): boolean {
  if (order.status !== 'Completed') return false;
  if (!order.items?.some((it) => Number(it.productId) === Number(productId))) return false;
  if (userId) {
    return order.userId === userId && (!orderCode || order.orderCode === orderCode);
  }
  // Khách chưa đăng nhập chỉ được đánh giá đơn khách vãng lai (userId trống) khớp đúng orderCode
  return Boolean(orderCode && order.orderCode === orderCode && !order.userId);
}

/**
 * Đối chiếu thông tin bàn ăn đang hoạt động tại chi nhánh dựa trên `branchId`, `tableNumber` và `qrToken`.
 */
export function matchActiveTableByQr<
  T extends { branchId: number; tableNumber: string; qrToken: string; isActive: boolean }
>(tables: T[], branchId: number, tableNumber: string, token?: string | null): T | null {
  if (!token || !token.trim() || !tableNumber || !tableNumber.trim()) return null;
  const cleanNum = tableNumber.trim().toLowerCase();
  const cleanTok = token.trim();
  return (
    tables.find(
      (t) =>
        t.isActive &&
        Number(t.branchId) === Number(branchId) &&
        t.tableNumber.trim().toLowerCase() === cleanNum &&
        t.qrToken === cleanTok
    ) || null
  );
}

/**
 * Tính đơn giá cho món đặt tại bàn (Dine-in) bằng cách cộng giá gốc của món với các topping hợp lệ từ DB.
 * Tự động khử trùng lặp topping theo `id` và bỏ qua giá topping giả mạo từ phía client.
 */
export function computeDineInLinePrice(
  product: { price: number; toppings?: { id: string | number; name: string; price: number }[] },
  requestedToppings?: any[] | null
): {
  unitPrice: number;
  toppingNames: string[];
  matchedToppings: { id: string | number; name: string; price: number }[];
} {
  let extra = 0;
  const toppingNames: string[] = [];
  const matchedToppings: { id: string | number; name: string; price: number }[] = [];
  if (Array.isArray(requestedToppings) && Array.isArray(product.toppings) && product.toppings.length > 0) {
    const allowedById = new Map(product.toppings.map((t) => [String(t.id), t]));
    const allowedByName = new Map(product.toppings.map((t) => [t.name.trim().toLowerCase(), t]));
    const seen = new Set<string>();
    for (const req of requestedToppings) {
      let found = req?.id !== undefined && req?.id !== null
        ? allowedById.get(String(req.id))
        : typeof req === 'string' || typeof req === 'number'
        ? allowedById.get(String(req))
        : undefined;
      if (!found && req?.name) {
        found = allowedByName.get(String(req.name).trim().toLowerCase());
      }
      if (found) {
        const key = String(found.id);
        if (seen.has(key)) continue;
        seen.add(key);
        const topPrice = Math.max(0, Number(found.price) || 0);
        extra += topPrice;
        toppingNames.push(found.name);
        matchedToppings.push({ id: found.id, name: found.name, price: topPrice });
      }
    }
  }
  return { unitPrice: Math.max(0, Number(product.price) || 0) + extra, toppingNames, matchedToppings };
}

/** Thông tin mã giảm phí vận chuyển truyền vào bộ tính giá đơn hàng */
export interface OrderPricingFreeshipCouponInput {
  code?: string | null;
  discountValue?: number | null;
  discountAmount?: number | null;
}

/** Đầu vào chuẩn cho hàm tính tổng tiền đơn hàng `calculateOrderPricing` */
export interface OrderPricingInput {
  subtotal: number;
  baseShippingFee: number;
  memberShippingDiscount?: number;
  foodCouponDiscount?: number;
  groupDiscountAmount?: number;
  freeshipCoupon?: OrderPricingFreeshipCouponInput | null;
  walletBalance?: number;
  useWallet?: boolean;
}

/** Kết quả chi tiết từng khoản giảm giá, phí ship, khấu trừ ví và tổng thanh toán cuối cùng */
export interface OrderPricingResult {
  subtotal: number;
  baseShippingFee: number;
  memberShippingDiscount: number;
  shippingFeeAfterMember: number;
  isFullFreeship: boolean;
  freeshipCouponDiscount: number;
  finalShippingFee: number;
  foodCouponDiscount: number;
  groupDiscountAmount: number;
  totalFoodDiscount: number;
  totalBeforeWallet: number;
  walletDeduction: number;
  finalTotal: number;
  isFullyPaidByWallet: boolean;
}

/** Ép giá trị đầu vào thành số hữu hạn không âm (trả về 0 nếu NaN, Infinity hoặc <= 0) */
function toNonNegativeFinite(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Bộ tính toán giá đơn hàng thuần túy dùng chung giữa client (`checkout/page.tsx`) và server (`POST /api/orders`).
 * Bảo đảm số tiền tạm tính, giảm phí ship thành viên, freeship coupon, giảm giá món và trừ ví khớp nhau tuyệt đối.
 */
export function calculateOrderPricing(input: OrderPricingInput): OrderPricingResult {
  // Bước 1: Tính phí ship còn lại sau ưu đãi hạng thành viên
  const subtotal = Math.round(toNonNegativeFinite(input.subtotal));
  const baseShippingFee = Math.round(toNonNegativeFinite(input.baseShippingFee));
  const rawMemberShippingDiscount = Math.round(toNonNegativeFinite(input.memberShippingDiscount));
  const memberShippingDiscount = Math.min(baseShippingFee, rawMemberShippingDiscount);
  const shippingFeeAfterMember = Math.max(0, baseShippingFee - memberShippingDiscount);

  // Bước 2: Áp dụng mã Freeship (miễn 100% với mã FREESHIP hoặc discountValue <= 0, ngược lại trừ tối đa theo discountAmount)
  const freeship = input.freeshipCoupon ?? null;
  const hasExplicitFreeshipValue =
    freeship !== null &&
    freeship.discountValue !== null &&
    freeship.discountValue !== undefined &&
    typeof freeship.discountValue !== 'boolean' &&
    String(freeship.discountValue).trim() !== '' &&
    Number.isFinite(Number(freeship.discountValue));
  const isFullFreeship = Boolean(
    freeship &&
      (String(freeship.code || '').trim().toUpperCase() === 'FREESHIP' ||
        (hasExplicitFreeshipValue && Number(freeship.discountValue) <= 0))
  );
  const freeshipCouponDiscount = !freeship
    ? 0
    : isFullFreeship
      ? shippingFeeAfterMember
      : Math.min(shippingFeeAfterMember, Math.round(toNonNegativeFinite(freeship.discountAmount)));
  const finalShippingFee = Math.max(0, shippingFeeAfterMember - freeshipCouponDiscount);

  // Bước 3: Cộng dồn giảm giá món ăn (coupon + ưu đãi đặt nhóm), chặn trần không vượt quá subtotal
  const foodCouponDiscount = Math.round(toNonNegativeFinite(input.foodCouponDiscount));
  const groupDiscountAmount = Math.round(toNonNegativeFinite(input.groupDiscountAmount));
  const totalFoodDiscount = Math.min(subtotal, foodCouponDiscount + groupDiscountAmount);

  // Bước 4: Tính tổng trước ví và khấu trừ số dư ví NooNee Pay (nếu khách bật thanh toán bằng ví)
  const totalBeforeWallet = Math.max(0, subtotal - totalFoodDiscount) + finalShippingFee;
  const availableWallet = Math.round(toNonNegativeFinite(input.walletBalance));
  const walletDeduction =
    input.useWallet && availableWallet > 0 ? Math.min(availableWallet, totalBeforeWallet) : 0;
  const finalTotal = Math.max(0, totalBeforeWallet - walletDeduction);
  const isFullyPaidByWallet = Boolean(input.useWallet && walletDeduction > 0 && finalTotal === 0);

  return {
    subtotal,
    baseShippingFee,
    memberShippingDiscount,
    shippingFeeAfterMember,
    isFullFreeship,
    freeshipCouponDiscount,
    finalShippingFee,
    foodCouponDiscount,
    groupDiscountAmount,
    totalFoodDiscount,
    totalBeforeWallet,
    walletDeduction,
    finalTotal,
    isFullyPaidByWallet,
  };
}
