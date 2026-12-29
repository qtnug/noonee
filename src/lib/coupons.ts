/**
 * Nghiệp vụ kiểm tra, áp dụng và sinh mã giảm giá (Coupon/Voucher) cho NooNee Food.
 * Bao gồm parse ngày hết hạn theo múi giờ Việt Nam (UTC+7), sinh mã ngẫu nhiên an toàn,
 * kiểm tra điều kiện hạng thành viên, phương thức thanh toán, nhóm món và tính số tiền giảm.
 */
import type { Coupon } from '../types/index.ts';
import { formatVND } from './utils.ts';
import type { MembershipTierName } from './membership.ts';

// Độ lệch múi giờ Việt Nam (Asia/Ho_Chi_Minh, UTC+7) tính bằng mili-giây
const VN_TZ_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * Chuẩn hóa giá trị `expiryDate` (từ kiểu `Date` của driver `mssql` hoặc chuỗi ISO có hậu tố `T...`)
 * về chuỗi ngày gọn `YYYY-MM-DD` (hoặc giữ nguyên `DD/MM/YYYY`), trả về `undefined` nếu rỗng.
 */
export function formatCouponExpiryDate(expiryDate?: string | Date | null): string | undefined {
  if (!expiryDate) return undefined;
  if (expiryDate instanceof Date) {
    if (Number.isNaN(expiryDate.getTime())) return undefined;
    return expiryDate.toISOString().slice(0, 10);
  }
  if (typeof expiryDate !== 'string') return undefined;
  const trimmed = expiryDate.trim();
  if (!trimmed) return undefined;

  const isoPrefix = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(trimmed);
  if (isoPrefix && parseCouponExpiryEndOfDayMs(trimmed) !== null) {
    const y = isoPrefix[1];
    const m = isoPrefix[2].padStart(2, '0');
    const d = isoPrefix[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return trimmed;
}

/**
 * Chuyển đối tượng `Date`, chuỗi ngày `YYYY-MM-DD`, chuỗi ISO `YYYY-MM-DDTHH:mm:ss...` hoặc `DD/MM/YYYY`
 * thành mốc thời gian cuối ngày theo múi giờ Asia/Ho_Chi_Minh (UTC+7, tức 23:59:59.999+07:00) tính bằng epoch ms.
 * Kiểm tra chặt chẽ ngày lịch hợp lệ (từ chối ngày tràn như 31/02/2026) và trả về null nếu sai định dạng.
 */
export function parseCouponExpiryEndOfDayMs(expiryDate?: string | Date | null): number | null {
  if (!expiryDate) return null;

  let year: number;
  let month: number;
  let day: number;

  if (expiryDate instanceof Date) {
    if (Number.isNaN(expiryDate.getTime())) return null;
    year = expiryDate.getUTCFullYear();
    month = expiryDate.getUTCMonth() + 1;
    day = expiryDate.getUTCDate();
  } else if (typeof expiryDate === 'string') {
    const trimmed = expiryDate.trim();
    if (!trimmed) return null;

    const isoMatch =
      /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(
        trimmed
      );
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

  // Đối chiếu lại UTC để phát hiện ngày không tồn tại trên lịch (vd: 31/02 tự tràn sang tháng 3)
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  // Quy đổi 23:59:59.999 UTC về cuối ngày theo giờ Việt Nam (UTC+7)
  return Date.UTC(year, month - 1, day, 23, 59, 59, 999) - VN_TZ_OFFSET_MS;
}

/**
 * Hàm tiện ích sinh mã giảm giá ngẫu nhiên khó đoán (tránh ký tự dễ nhầm như 0, O, 1, I).
 * @param prefix Tiền tố mã giảm giá (mặc định: 'NOONEE')
 */
export function generateRandomCouponCode(prefix: string = 'NOONEE'): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let rand = '';
  // Ưu tiên Web Crypto API (an toàn mật mã) nếu môi trường hỗ trợ
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    globalThis.crypto.getRandomValues(bytes);
    for (let i = 0; i < 6; i++) {
      rand += chars.charAt(bytes[i] % chars.length);
    }
    return `${prefix}_${rand}`;
  }
  // Fallback dùng Math.random nếu không có Web Crypto
  for (let i = 0; i < 6; i++) {
    rand += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `${prefix}_${rand}`;
}

// Thứ bậc số của từng hạng thành viên để so sánh điều kiện nâng hạng / dùng voucher
const TIER_RANK: Record<MembershipTierName, number> = {
  Bronze: 0,
  Silver: 1,
  Gold: 2,
  Diamond: 3,
};

// Tên hiển thị tiếng Việt tương ứng với từng hạng thành viên
const TIER_VI_NAME: Record<MembershipTierName, string> = {
  Bronze: 'Đồng',
  Silver: 'Bạc',
  Gold: 'Vàng',
  Diamond: 'Kim Cương',
};

/** Kết quả trả về sau khi kiểm tra tính hợp lệ của mã giảm giá */
interface ValidateCouponResult {
  valid: boolean;
  message?: string;
  discountAmount: number;
  coupon?: Coupon;
}

/**
 * Kiểm tra toàn bộ điều kiện áp dụng mã giảm giá và tính số tiền được giảm.
 * @param inputCode Mã giảm giá người dùng nhập
 * @param subtotal Tổng tiền hàng tạm tính (VNĐ)
 * @param paymentMethod Phương thức thanh toán ('Sepay' | 'COD' | ...)
 * @param isNewUser Khách hàng mới chưa có đơn hoàn thành/đơn đầu tiên
 * @param userTier Hạng thành viên hiện tại của người dùng
 * @param cartItems Danh sách món trong giỏ hàng (dùng kiểm tra mã theo nhóm món)
 * @param couponsList Danh sách mã giảm giá lấy từ cơ sở dữ liệu
 * @param now Thời điểm kiểm tra (mặc định hiện tại, cho phép truyền vào khi test)
 */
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
  // Chuẩn hóa mã nhập vào và kiểm tra giá trị tạm tính hợp lệ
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

  // 1. Kiểm tra ngày hết hạn (tính đến cuối ngày theo múi giờ Asia/Ho_Chi_Minh UTC+7; hỗ trợ cả Date từ mssql & chuỗi ISO; fail-closed nếu sai định dạng)
  const rawExpiry = coupon.expiryDate as string | Date | undefined | null;
  const hasExpiry =
    rawExpiry instanceof Date || (typeof rawExpiry === 'string' && rawExpiry.trim() !== '');
  if (hasExpiry) {
    const expMs = parseCouponExpiryEndOfDayMs(rawExpiry);
    if (expMs === null || now.getTime() > expMs) {
      const displayDate = formatCouponExpiryDate(rawExpiry) || String(rawExpiry);
      return {
        valid: false,
        message: `Mã giảm giá "${coupon.code}" đã hết hạn sử dụng vào ngày ${displayDate}`,
        discountAmount: 0,
      };
    }
  }

  // 2. Kiểm tra giới hạn tổng số lượt sử dụng của mã
  if (coupon.usageLimit && (coupon.usedCount || 0) >= coupon.usageLimit) {
    return {
      valid: false,
      message: `Mã giảm giá "${coupon.code}" đã hết lượt sử dụng (${coupon.usageLimit} lượt)`,
      discountAmount: 0,
    };
  }

  // 3. Kiểm tra điều kiện nhóm món áp dụng độc quyền (Cơm/Bún/Phở, Đồ uống, hoặc Best Seller)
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

  // 4. Kiểm tra hạng thành viên: hạng cao hơn được hưởng tất cả voucher của hạng thấp hơn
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

  // 5. Kiểm tra điều kiện chỉ dành cho khách hàng mới
  if (coupon.forNewUserOnly && !isNewUser) {
    return {
      valid: false,
      message: `Mã ${coupon.code} chỉ áp dụng cho đơn hàng đầu tiên của khách hàng mới`,
      discountAmount: 0,
    };
  }

  // 6. Kiểm tra yêu cầu thanh toán chuyển khoản VietQR (Sepay)
  if (coupon.requiresVietQR && paymentMethod !== 'Sepay') {
    return {
      valid: false,
      message: 'Mã giảm giá này yêu cầu phương thức thanh toán bằng chuyển khoản VietQR',
      discountAmount: 0,
    };
  }

  // 7. Kiểm tra giá trị đơn hàng tối thiểu
  if (subtotal < coupon.minOrderAmount) {
    return {
      valid: false,
      message: `Đơn hàng của bạn cần đạt tối thiểu ${formatVND(coupon.minOrderAmount)} để sử dụng mã này`,
      discountAmount: 0,
    };
  }

  // Mã freeship toàn phần (FREESHIP hoặc discountValue <= 0): trả về discountAmount = 0 vì được trừ trực tiếp vào shippingFee
  if (coupon.couponType === 'freeship' && (coupon.code === 'FREESHIP' || coupon.discountValue <= 0)) {
    return { valid: true, discountAmount: 0, coupon };
  }

  // Tính số tiền giảm theo phần trăm (có giới hạn trần maxDiscountAmount) hoặc giảm cố định, không vượt quá subtotal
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
