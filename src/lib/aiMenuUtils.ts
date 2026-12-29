/**
 * Bộ hàm tiện ích xử lý thực đơn và gợi ý món cho trợ lý AI (NooNee AI / Chatbot)
 * và tính năng tạo mô tả món ăn tự động trong trang quản trị.
 * Chức năng chính:
 * - Chuẩn hóa tiếng Việt không dấu để tìm kiếm linh hoạt.
 * - Lọc món theo cơ sở, lọc mã giảm giá còn hiệu lực và nén ngữ cảnh thực đơn để tiết kiệm token LLM.
 * - Trích xuất/kiểm duyệt danh sách ID món AI gợi ý đảm bảo chỉ chọn món đang bán ở đúng cơ sở.
 * - Tìm kiếm từ khóa dự phòng (fallback) và làm sạch văn bản mô tả món do AI sinh ra.
 */
import type { Branch, Coupon, Product } from '../types/index.ts';
import { parseCouponExpiryEndOfDayMs } from './coupons.ts';

/** Chuẩn hóa ID cơ sở nội bộ (chỉ nhận 1 hoặc 2, mặc định là 1) */
function safeNormalizeBranchId(raw: unknown): number {
  return Number(raw) === 2 ? 2 : 1;
}

/** Kiểm tra món ăn có phục vụ tại cơ sở `branchId` hay không (`null`/`undefined` nghĩa là bán ở cả 2 cơ sở) */
function isAvailableAtBranch(
  product: { branchId?: number | null } | null | undefined,
  branchId: number
): boolean {
  if (!product) return false;
  if (product.branchId === null || product.branchId === undefined) return true;
  return Number(product.branchId) === safeNormalizeBranchId(branchId);
}

/**
 * Loại bỏ dấu tiếng Việt và đưa về chữ thường để phục vụ tìm kiếm từ khóa linh hoạt
 */
export function normalizeVietnameseText(text: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

/**
 * Lọc danh sách món theo cơ sở phục vụ và/hoặc trạng thái đang mở bán (`isAvailable`)
 */
export function filterMenuProducts(
  products: Product[],
  options?: {
    branchId?: number | 'all' | null;
    availableOnly?: boolean;
  }
): Product[] {
  let result = Array.isArray(products) ? [...products] : [];

  if (options?.branchId !== undefined && options?.branchId !== null && options.branchId !== 'all') {
    const safeBranchId = safeNormalizeBranchId(options.branchId);
    result = result.filter((p) => isAvailableAtBranch(p, safeBranchId));
  }

  if (options?.availableOnly) {
    result = result.filter((p) => Boolean(p.isAvailable));
  }

  return result;
}

/**
 * Tìm các món đang mở bán nhưng chỉ phục vụ độc quyền ở cơ sở còn lại (không có ở cơ sở hiện tại)
 */
export function getOtherBranchExclusiveProducts(
  allProducts: Product[],
  otherBranch: Branch
): { otherBranch: Branch; products: Product[] } {
  const products = (allProducts || []).filter(
    (p) => Boolean(p.isAvailable) && Number(p.branchId) === otherBranch.id
  );
  return { otherBranch, products };
}

/**
 * Chỉ giữ lại các mã giảm giá đang kích hoạt, còn lượt sử dụng và chưa quá hạn (tính đến cuối ngày hết hạn)
 */
export function filterActiveCoupons(coupons: Coupon[], now = new Date()): Coupon[] {
  const nowMs = now.getTime();
  return (coupons || []).filter((c) => {
    if (c.isActive === false) return false;
    if (c.usageLimit && c.usageLimit > 0 && (c.usedCount || 0) >= c.usageLimit) return false;
    const rawExp = c.expiryDate as string | Date | undefined | null;
    if (rawExp instanceof Date || (typeof rawExp === 'string' && rawExp.trim() !== '')) {
      const expMs = parseCouponExpiryEndOfDayMs(rawExp);
      if (expMs === null || nowMs > expMs) return false;
    }
    return true;
  });
}

/**
 * Định dạng danh sách mã giảm giá đang áp dụng thành chuỗi 1 dòng gọn nhẹ để tiết kiệm token cho prompt AI
 */
export function formatCompactCouponSummary(coupons: Coupon[], limit = 8, now = new Date()): string {
  const active = filterActiveCoupons(coupons, now).slice(0, limit);
  if (active.length === 0) return '';

  const parts = active.map((c) => {
    const valStr =
      c.couponType === 'freeship'
        ? c.discountValue > 0
          ? `giảm ${Math.round(c.discountValue / 1000)}k ship`
          : 'freeship'
        : c.discountType === 'percentage'
          ? `giảm ${c.discountValue}%`
          : `giảm ${Math.round(c.discountValue / 1000)}k`;

    const conditions: string[] = [];
    if (c.minOrderAmount > 0) conditions.push(`đơn≥${Math.round(c.minOrderAmount / 1000)}k`);
    if (c.requiresVietQR) conditions.push('VietQR');
    if (c.forNewUserOnly) conditions.push('đơn đầu');
    if (c.minTier) conditions.push(`hạng ${c.minTier}+`);

    const condStr = conditions.length > 0 ? `,${conditions.join(',')}` : '';
    return `${c.code}(${valStr}${condStr})`;
  });

  return `MÃ GIẢM GIÁ ĐANG ÁP DỤNG: ${parts.join('; ')}`;
}

/**
 * Tạo chuỗi ngữ cảnh thực đơn ngắn gọn, tối ưu token và đồng bộ với dữ liệu SQL Server của cơ sở đang chọn
 */
export function buildFoodMenuPromptContext(params: {
  branch: Branch;
  availableProducts: Product[];
  otherBranchExclusive?: { otherBranch: Branch; products: Product[] };
  activeCoupons?: Coupon[];
  now?: Date;
}): string {
  const { branch, availableProducts, otherBranchExclusive, activeCoupons, now } = params;

  const lines: string[] = [
    `CƠ SỞ ĐANG PHỤC VỤ: ${branch.name} (${branch.address} | Giờ mở cửa: ${branch.openHours} | Hotline: ${branch.phone})`,
  ];

  if (!availableProducts || availableProducts.length === 0) {
    lines.push('THỰC ĐƠN ĐANG BÁN TẠI CƠ SỞ NÀY: Hiện chưa có món đang mở bán.');
    return lines.join('\n');
  }

  // Gom nhóm món ăn theo danh mục
  const groups: Record<string, Product[]> = {};
  for (const p of availableProducts) {
    const cat = p.categoryName || 'Khác';
    if (!groups[cat]) groups[cat] = [];
    groups[cat].push(p);
  }

  lines.push('THỰC ĐƠN ĐANG BÁN TẠI CƠ SỞ NÀY (ID:Tên[*=bán chạy][★=đặc trưng cơ sở]-Giá):');
  for (const [category, items] of Object.entries(groups)) {
    // Ưu tiên sắp xếp món bán chạy và điểm đánh giá cao lên đầu trong mỗi danh mục
    const sorted = [...items].sort((a, b) => {
      const soldDiff = (b.soldCount || 0) - (a.soldCount || 0);
      if (soldDiff !== 0) return soldDiff;
      const ratingDiff = (b.rating || 0) - (a.rating || 0);
      if (ratingDiff !== 0) return ratingDiff;
      return a.id - b.id;
    });

    const entries = sorted.map((item) => {
      const hot = item.isFeatured ? '*' : '';
      const exclusive = Number(item.branchId) === branch.id ? '★' : '';
      return `${item.id}:${item.name}${hot}${exclusive}-${Math.round(item.price / 1000)}k`;
    });
    lines.push(`[${category}] ${entries.join('; ')}`);
  }

  // Liệt kê món chỉ có ở cơ sở khác để AI không gợi ý nhầm ID vào cơ sở hiện tại
  if (otherBranchExclusive && otherBranchExclusive.products.length > 0) {
    const names = otherBranchExclusive.products.map((p) => p.name).join(', ');
    lines.push(
      `CHỈ PHỤC VỤ TẠI ${otherBranchExclusive.otherBranch.shortName} (KHÔNG có ở cơ sở hiện tại, không được gợi ý ID): ${names}`
    );
  }

  if (activeCoupons && activeCoupons.length > 0) {
    const couponLine = formatCompactCouponSummary(activeCoupons, 8, now);
    if (couponLine) {
      lines.push(couponLine);
    }
  }

  return lines.join('\n');
}

/**
 * Lọc danh sách món gợi ý từ danh sách ID AI trả về dựa trên thực đơn đang mở bán của cơ sở hiện tại.
 * Giữ nguyên thứ tự ưu tiên của AI, loại bỏ ID trùng lặp và chặn món hết hàng hoặc sai cơ sở.
 */
export function pickRecommendedProductsForBranch(
  ids: number[],
  branchAvailableProducts: Product[],
  maxCount = 4
): Product[] {
  const byId = new Map<number, Product>();
  for (const p of branchAvailableProducts || []) {
    if (p.isAvailable) {
      byId.set(p.id, p);
    }
  }

  const picked: Product[] = [];
  const seen = new Set<number>();
  for (const rawId of ids || []) {
    const id = Number(rawId);
    if (!Number.isFinite(id) || seen.has(id)) continue;
    const match = byId.get(id);
    if (match) {
      seen.add(id);
      picked.push(match);
      if (picked.length >= maxCount) break;
    }
  }
  return picked;
}

/**
 * Trích xuất ID các món được nhắc tên trong nội dung trả lời khi LLM không gắn thẻ `[[RECOMMENDED_FOODS: ...]]`.
 * Ưu tiên khớp tên món dài trước để tránh bị tên ngắn trùng chuỗi con đè lên, đồng thời giữ đúng thứ tự xuất hiện.
 */
export function extractMentionedProductIds(
  replyText: string,
  branchAvailableProducts: Product[],
  maxCount = 3
): number[] {
  const lowerReply = (replyText || '').toLowerCase();
  const normalizedReply = normalizeVietnameseText(replyText || '');
  if (!lowerReply) return [];

  const sortedByNameLength = [...(branchAvailableProducts || [])]
    .filter((p) => p.isAvailable)
    .sort((a, b) => b.name.length - a.name.length);

  // Khớp tên món dài trước để món cụ thể thắng trùng chuỗi con, nhưng vẫn giữ vị trí xuất hiện thật trong replyText
  const matches: { id: number; pos: number }[] = [];
  let maskedLower = lowerReply;
  let maskedNorm = normalizedReply;

  for (const prod of sortedByNameLength) {
    const lowerName = prod.name.toLowerCase();
    const normName = normalizeVietnameseText(prod.name);
    let pos = maskedLower.indexOf(lowerName);
    if (pos !== -1) {
      matches.push({ id: prod.id, pos });
      maskedLower =
        maskedLower.slice(0, pos) +
        ' '.repeat(lowerName.length) +
        maskedLower.slice(pos + lowerName.length);
      continue;
    }
    if (normName.length >= 4) {
      pos = maskedNorm.indexOf(normName);
      if (pos !== -1) {
        matches.push({ id: prod.id, pos });
        maskedNorm =
          maskedNorm.slice(0, pos) +
          ' '.repeat(normName.length) +
          maskedNorm.slice(pos + normName.length);
      }
    }
  }

  return matches
    .sort((a, b) => a.pos - b.pos)
    .slice(0, maxCount)
    .map((m) => m.id);
}

/**
 * Tìm kiếm từ khóa theo phạm vi cơ sở dùng làm phương án dự phòng khi AI không trả về ID gợi ý
 * (hỗ trợ tiếng Việt có dấu & không dấu, gợi ý theo mức giá, món đặc trưng cơ sở và xếp hạng theo độ bán chạy).
 */
export function scoreAndSearchProducts(
  branchAvailableProducts: Product[],
  query: string,
  limit = 5
): Product[] {
  const available = (branchAvailableProducts || []).filter((p) => p.isAvailable);
  if (available.length === 0) return [];

  const qRaw = (query || '').toLowerCase().trim();
  const qNorm = normalizeVietnameseText(qRaw);

  // Hàm xếp hạng mặc định khi không có từ khóa hoặc không khớp từ khóa nào
  const rankDefault = () =>
    [...available]
      .sort((a, b) => {
        if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
        const soldDiff = (b.soldCount || 0) - (a.soldCount || 0);
        if (soldDiff !== 0) return soldDiff;
        return (b.rating || 0) - (a.rating || 0);
      })
      .slice(0, limit);

  if (!qNorm) {
    return rankDefault();
  }

  // Nhận diện ý định tìm món đặc trưng cơ sở hoặc món bán chạy
  const wantsExclusive =
    qNorm.includes('dac trung') ||
    qNorm.includes('dac san') ||
    qNorm.includes('rieng') ||
    qNorm.includes('signature') ||
    qNorm.includes('co so nay');
  const wantsBestSeller =
    qNorm.includes('ban chay') ||
    qNorm.includes('best seller') ||
    qNorm.includes('noi bat') ||
    qNorm.includes('hot');

  // Tách từ khóa có nghĩa, loại bỏ các từ nối phổ biến trong câu hỏi
  const queryTokens = qNorm
    .split(/[^a-z0-9]+/)
    .filter(
      (t) =>
        t.length >= 2 &&
        !['mon', 'nao', 'cho', 'minh', 'toi', 'muon', 'can', 'co', 'khong', 'gi'].includes(t)
    );

  // Trích xuất gợi ý mức giá dạng "50k", "dưới 60k"
  const priceMatch = qNorm.match(/(\d+)\s*k/);
  const targetPrice = priceMatch ? parseInt(priceMatch[1], 10) * 1000 : null;
  const wantsUnderPrice = qNorm.includes('duoi') || qNorm.includes('<') || qNorm.includes('re');

  // Chấm điểm mức độ liên quan của từng món ăn theo tên, danh mục, mô tả, mức giá và độ phổ biến
  const scored = available
    .map((p) => {
      let score = 0;
      const nameNorm = normalizeVietnameseText(p.name);
      const descNorm = normalizeVietnameseText(p.description || '');
      const catNorm = normalizeVietnameseText(p.categoryName || '');

      if (nameNorm.includes(qNorm)) score += 12;
      if (catNorm.includes(qNorm)) score += 6;
      if (descNorm.includes(qNorm)) score += 4;

      for (const tok of queryTokens) {
        if (nameNorm.includes(tok)) score += 5;
        else if (catNorm.includes(tok)) score += 3;
        else if (descNorm.includes(tok)) score += 1.5;
      }

      if (wantsExclusive && p.branchId !== null && p.branchId !== undefined) {
        score += 10;
      }
      if (wantsBestSeller && p.isFeatured) {
        score += 8;
      }

      if (targetPrice !== null) {
        if (wantsUnderPrice) {
          if (p.price <= targetPrice) score += 5;
        } else if (Math.abs(p.price - targetPrice) <= 5000) {
          score += 4;
        }
      }

      if (score > 0) {
        if (p.isFeatured) score += 1.5;
        score += Math.min(2, (p.soldCount || 0) / 25);
      }

      return { product: p, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (b.product.soldCount || 0) - (a.product.soldCount || 0);
    });

  if (scored.length === 0) {
    return rankDefault();
  }

  return scored.slice(0, limit).map((s) => s.product);
}

/**
 * Làm sạch chuỗi mô tả món ăn do AI sinh ra: bỏ thẻ `<think>`, ký tự markdown,
 * dấu ngoặc kép thừa, tiền tố "Mô tả:" và giới hạn tối đa 500 ký tự.
 */
export function cleanGeneratedDishDescription(raw: string): string {
  return String(raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/[*_`#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/^(mô tả(\s+món\s+ăn)?\s*[:\-–]\s*)/i, '')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim()
    .slice(0, 500);
}
