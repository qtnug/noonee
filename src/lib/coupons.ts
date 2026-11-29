import type { Coupon } from '../types/index.ts';
import { formatVND } from './utils.ts';
import type { MembershipTierName } from './membership.ts';

const VN_TZ_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * Parse YYYY-MM-DD or DD/MM/YYYY into Asia/Ho_Chi_Minh (UTC+7) end-of-day epoch ms (23:59:59.999+07:00).
 * Validates calendar dates strictly (rejects rollovers like 31/02/2026) and returns null on invalid input.
 */
export function parseCouponExpiryEndOfDayMs(expiryDate?: string | null): number | null {
  if (!expiryDate || typeof expiryDate !== 'string') return null;
  const trimmed = expiryDate.trim();
  if (!trimmed) return null;

  let year: number;
  let month: number;
  let day: number;

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  const vnMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);

  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else if (vnMatch) {
    day = Number(vnMatch[1]);
    month = Number(vnMatch[2]);
    year = Number(vnMatch[3]);
  } else {
    return null;
  }

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1970 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }

  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return Date.UTC(year, month - 1, day, 23, 59, 59, 999) - VN_TZ_OFFSET_MS;
}

// Helper to generate non-guessable random coupon codes
export function generateRandomCouponCode(prefix: string = 'NOONEE'): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let rand = '';
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    globalThis.crypto.getRandomValues(bytes);
    for (let i = 0; i < 6; i++) {
      rand += chars.charAt(bytes[i] % chars.length);
    }
    return `${prefix}_${rand}`;
  }
  for (let i = 0; i < 6; i++) {
    rand += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `${prefix}_${rand}`;
}

const TIER_RANK: Record<MembershipTierName, number> = {
  Bronze: 0,
  Silver: 1,
  Gold: 2,
  Diamond: 3,
};

const TIER_VI_NAME: Record<MembershipTierName, string> = {
  Bronze: 'Đồng',
  Silver: 'Bạc',
  Gold: 'Vàng',
  Diamond: 'Kim Cương',
};

interface ValidateCouponResult {
  valid: boolean;
  message?: string;
  discountAmount: number;
  coupon?: Coupon;
}

export function validateCoupon(
  inputCode: string,
  subtotal: number,
  paymentMethod: 'Sepay' | 'COD' | string,
  isNewUser: boolean,
  userTier?: MembershipTierName | null,
  cartItems?: { categoryId?: number; isFeatured?: boolean; name?: string; [key: string]: any }[],
  couponsList?: Coupon[],
  now: Date = new Date()
): ValidateCouponResult {
  const code = (inputCode || '').trim().toUpperCase();
  if (!code) {
    return { valid: false, message: 'Vui lòng nhập mã giảm giá', discountAmount: 0 };
  }

  if (typeof subtotal !== 'number' || !Number.isFinite(subtotal) || subtotal < 0) {
    return {
      valid: false,
      message: 'Giá trị đơn hàng không hợp lệ.',
      discountAmount: 0,
    };
  }

  const coupon = couponsList?.find((c) => c.code.toUpperCase() === code);
  if (!coupon) {
    return {
      valid: false,
      message: `Mã giảm giá "${code}" không tồn tại hoặc đã hết hiệu lực`,
      discountAmount: 0,
    };
  }

  if (coupon.isActive === false) {
    return {
      valid: false,
      message: `Mã giảm giá "${coupon.code}" đang tạm dừng áp dụng`,
      discountAmount: 0,
    };
  }

  // 1. Expiry date check (Asia/Ho_Chi_Minh UTC+7 end-of-day; fail closed on invalid format)
  if (coupon.expiryDate && coupon.expiryDate.trim() !== '') {
    const expMs = parseCouponExpiryEndOfDayMs(coupon.expiryDate);
    if (expMs === null || now.getTime() > expMs) {
      return {
        valid: false,
        message: `Mã giảm giá "${coupon.code}" đã hết hạn sử dụng vào ngày ${coupon.expiryDate}`,
        discountAmount: 0,
      };
    }
  }

  // 2. Usage limit check
  if (coupon.usageLimit && (coupon.usedCount || 0) >= coupon.usageLimit) {
    return {
      valid: false,
      message: `Mã giảm giá "${coupon.code}" đã hết lượt sử dụng (${coupon.usageLimit} lượt)`,
      discountAmount: 0,
    };
  }

  // 3. Category exclusivity check
  if (coupon.categoryExclusive && cartItems && cartItems.length > 0) {
    if (coupon.categoryExclusive === 'rice') {
      const hasRice = cartItems.some(
        item => item.categoryId === 1 || item.categoryId === 4 || item.categoryId === 5 || (item.name && (item.name.toLowerCase().includes('cơm') || item.name.toLowerCase().includes('bún') || item.name.toLowerCase().includes('phở') || item.name.toLowerCase().includes('mì')))
      );
      if (!hasRice) {
        return {
          valid: false,
          message: 'Mã giảm giá này chỉ áp dụng cho đơn hàng có món Cơm, Bún mì hoặc Phở',
          discountAmount: 0,
        };
      }
    } else if (coupon.categoryExclusive === 'drinks') {
      const hasDrinks = cartItems.some(
        item =>
          item.categoryId === 3 ||
          (item.name &&
            (item.name.toLowerCase().includes('trà') ||
              item.name.toLowerCase().includes('nước') ||
              item.name.toLowerCase().includes('sữa') ||
              item.name.toLowerCase().includes('chè') ||
              item.name.toLowerCase().includes('cà phê')))
      );
      if (!hasDrinks) {
        return {
          valid: false,
          message: 'Mã giảm giá này chỉ áp dụng cho đơn hàng có món Đồ uống',
          discountAmount: 0,
        };
      }
    } else if (coupon.categoryExclusive === 'best_seller') {
      const hasBestSeller = cartItems.some(item => item.isFeatured);
      if (!hasBestSeller) {
        return {
          valid: false,
          message: 'Mã giảm giá này chỉ áp dụng cho đơn hàng có món Bán Chạy (Best Seller)',
          discountAmount: 0,
        };
      }
    }
  }

  // 4. Tier check: Higher tiers get all lower tier vouchers
  if (coupon.minTier) {
    const requiredRank = TIER_RANK[coupon.minTier] ?? 0;
    const currentRank = userTier ? (TIER_RANK[userTier] ?? 0) : 0;
    if (currentRank < requiredRank) {
      return {
        valid: false,
        message: `Mã ${coupon.code} chỉ dành cho thành viên từ Hạng ${TIER_VI_NAME[coupon.minTier]} trở lên`,
        discountAmount: 0,
      };
    }
  }

  // 5. New user check
  if (coupon.forNewUserOnly && !isNewUser) {
    return {
      valid: false,
      message: `Mã ${coupon.code} chỉ áp dụng cho đơn hàng đầu tiên của khách hàng mới`,
      discountAmount: 0,
    };
  }

  // 6. VietQR check
  if (coupon.requiresVietQR && paymentMethod !== 'Sepay') {
    return {
      valid: false,
      message: 'Mã giảm giá này yêu cầu phương thức thanh toán bằng chuyển khoản VietQR',
      discountAmount: 0,
    };
  }

  // 7. Min order amount check
  if (subtotal < coupon.minOrderAmount) {
    return {
      valid: false,
      message: `Đơn hàng của bạn cần đạt tối thiểu ${formatVND(coupon.minOrderAmount)} để sử dụng mã này`,
      discountAmount: 0,
    };
  }

  // Full freeship coupons (FREESHIP or discountValue = 0): discountAmount = 0, applied against shippingFee
  if (coupon.couponType === 'freeship' && (coupon.code === 'FREESHIP' || coupon.discountValue <= 0)) {
    return { valid: true, discountAmount: 0, coupon };
  }

  let discountAmount = 0;
  if (coupon.discountType === 'percentage') {
    const calculated = Math.round((subtotal * coupon.discountValue) / 100);
    discountAmount = coupon.maxDiscountAmount
      ? Math.min(coupon.maxDiscountAmount, calculated)
      : Math.min(subtotal, calculated);
  } else {
    discountAmount = Math.min(subtotal, coupon.discountValue);
  }

  return {
    valid: true,
    discountAmount,
    coupon,
  };
}
