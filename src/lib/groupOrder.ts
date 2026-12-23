/**
 * Nghiệp vụ Đặt đơn nhóm (Group Order) cho dự án NooNee Food.
 * Bao gồm kiểm tra số lượng món của thành viên, tính mức giảm giá theo số người tham gia,
 * sinh mã phòng nhóm ngẫu nhiên và tổng hợp thống kê giỏ hàng chung.
 */
import type { GroupOrder } from '@/types';

// Số lượng thành viên tối thiểu và tối đa trong một phòng đặt đơn nhóm
export const MIN_GROUP_MEMBERS = 2;
export const MAX_GROUP_MEMBERS = 10;

/**
 * Kiểm tra và chuẩn hóa số lượng món khi thành viên thêm, xóa hoặc cập nhật món trong đơn nhóm.
 * Giới hạn tối đa 99 phần mỗi lượt để tránh nhập sai hoặc spam giỏ nhóm.
 */
export function parseGroupItemQuantity(
  action: 'add' | 'remove' | 'update_qty',
  rawQuantity: unknown
): { ok: true; quantity: number } | { ok: false; message: string } {
  if (action === 'remove') {
    return { ok: true, quantity: 0 };
  }
  if (action === 'add' && rawQuantity === undefined) {
    return { ok: true, quantity: 1 };
  }
  if (
    rawQuantity === undefined ||
    rawQuantity === null ||
    typeof rawQuantity === 'boolean' ||
    (typeof rawQuantity === 'string' && rawQuantity.trim() === '')
  ) {
    return { ok: false, message: 'Số lượng món không hợp lệ' };
  }
  const parsed = Number(rawQuantity);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    return { ok: false, message: 'Số lượng món không hợp lệ' };
  }
  if (action === 'add') {
    if (parsed < 1) {
      return { ok: false, message: 'Số lượng món phải lớn hơn hoặc bằng 1' };
    }
    return { ok: true, quantity: Math.min(99, parsed) };
  }
  return { ok: true, quantity: parsed <= 0 ? 0 : Math.min(99, parsed) };
}

/**
 * Tính phần trăm giảm giá đặt nhóm theo quy định:
 * - Từ 3 người: giảm 2%
 * - Từ 5 người: giảm 5%
 * - Từ 10 người: giảm 10% (mức tối đa)
 *
 * Áp dụng dựa trên số lượng thành viên trong nhóm (hoặc số thành viên đã chọn món).
 */
export function calculateGroupDiscount(memberCount: number): {
  percentage: number;
  tierLabel: string;
  nextTier?: {
    peopleNeeded: number;
    percentage: number;
    targetCount: number;
  };
} {
  if (memberCount >= 10) {
    return {
      percentage: 10,
      tierLabel: 'Giảm 10% (Mức tối đa)',
    };
  }

  if (memberCount >= 5) {
    return {
      percentage: 5,
      tierLabel: 'Giảm 5%',
      nextTier: {
        peopleNeeded: 10 - memberCount,
        percentage: 10,
        targetCount: 10,
      },
    };
  }

  if (memberCount >= 3) {
    return {
      percentage: 2,
      tierLabel: 'Giảm 2%',
      nextTier: {
        peopleNeeded: 5 - memberCount,
        percentage: 5,
        targetCount: 5,
      },
    };
  }

  // Trường hợp dưới 3 người tham gia: chưa được giảm giá, gợi ý mốc tiếp theo
  return {
    percentage: 0,
    tierLabel: memberCount < 2 ? 'Cần tối thiểu 2 người' : 'Thêm 1 người để giảm 2%',
    nextTier: {
      peopleNeeded: Math.max(1, 3 - memberCount),
      percentage: 2,
      targetCount: 3,
    },
  };
}

/**
 * Sinh mã phòng đặt nhóm thân thiện và khó đoán, ví dụ: `NN-A83K9P2M`
 * (loại bỏ các ký tự dễ gây nhầm lẫn như 0, O, 1, I).
 */
export function generateGroupCode(): string {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code = 'NN-';
  // Ưu tiên Web Crypto API để sinh byte ngẫu nhiên an toàn
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(8);
    globalThis.crypto.getRandomValues(bytes);
    for (let i = 0; i < 8; i++) {
      code += chars.charAt(bytes[i] % chars.length);
    }
    return code;
  }
  // Fallback Math.random nếu môi trường không hỗ trợ crypto
  for (let i = 0; i < 8; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

/**
 * Tính toán và bổ sung các số liệu thống kê cho đơn nhóm (tạm tính, mức giảm, tổng tiền cuối).
 */
export function computeGroupOrderStats(group: GroupOrder): GroupOrder {
  const members = group.members || [];
  const totalMembers = members.length;
  
  // Lọc danh sách thành viên đã chọn ít nhất 1 món
  const membersWithItems = members.filter((m) => m.items && m.items.length > 0);
  const membersWithItemsCount = membersWithItems.length;

  let subtotal = 0;
  let totalQuantity = 0;

  for (const m of members) {
    for (const it of m.items || []) {
      subtotal += (it.price || 0) * (it.quantity || 1);
      totalQuantity += it.quantity || 1;
    }
  }

  // Xác định mốc giảm giá theo số thành viên tham gia (lấy giá trị lớn hơn giữa số người đã chọn món và tổng số người đã vào phòng)
  const countForDiscount = Math.max(membersWithItemsCount, totalMembers);
  const discountInfo = calculateGroupDiscount(countForDiscount);
  const discountPercentage = discountInfo.percentage;
  const discountAmount = Math.round(subtotal * (discountPercentage / 100));
  const finalTotal = Math.max(0, subtotal - discountAmount);

  return {
    ...group,
    totalMembers,
    membersWithItemsCount,
    totalQuantity,
    subtotal,
    discountPercentage,
    discountAmount,
    finalTotal,
  };
}
