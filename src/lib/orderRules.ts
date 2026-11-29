// Shared business rules for Completed lock, Review eligibility, Table QR auth, and Dine-in pricing.

export function isOrderLocked(status: string | undefined | null): boolean {
  return status === 'Completed' || status === 'Cancelled';
}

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
  return Boolean(orderCode && order.orderCode === orderCode && !order.userId);
}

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

export interface OrderPricingFreeshipCouponInput {
  code?: string | null;
  discountValue?: number | null;
  discountAmount?: number | null;
}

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

function toNonNegativeFinite(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Shared pure checkout & server order pricing calculator.
 * Ensures client (checkout/page.tsx) and server (POST /api/orders) compute identical totals.
 */
export function calculateOrderPricing(input: OrderPricingInput): OrderPricingResult {
  const subtotal = Math.round(toNonNegativeFinite(input.subtotal));
  const baseShippingFee = Math.round(toNonNegativeFinite(input.baseShippingFee));
  const rawMemberShippingDiscount = Math.round(toNonNegativeFinite(input.memberShippingDiscount));
  const memberShippingDiscount = Math.min(baseShippingFee, rawMemberShippingDiscount);
  const shippingFeeAfterMember = Math.max(0, baseShippingFee - memberShippingDiscount);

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

  const foodCouponDiscount = Math.round(toNonNegativeFinite(input.foodCouponDiscount));
  const groupDiscountAmount = Math.round(toNonNegativeFinite(input.groupDiscountAmount));
  const totalFoodDiscount = Math.min(subtotal, foodCouponDiscount + groupDiscountAmount);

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
