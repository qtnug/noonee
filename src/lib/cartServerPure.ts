/**
 * Các hàm xử lý nghiệp vụ giỏ hàng thuần túy phía máy chủ (không phụ thuộc trực tiếp vào kết nối DB)
 * dùng cho đồng bộ giỏ hàng, gộp giỏ hàng khi đăng nhập và phục hồi dữ liệu giỏ hàng của NooNee Food.
 * Chức năng chính:
 * - Đối chiếu topping và giá món theo danh sách sản phẩm chuẩn từ DB (chống giả mạo giá từ client).
 * - Lọc món đang mở bán tại đúng cơ sở (`branchId`), giới hạn số dòng và số lượng tối đa.
 * - Gộp giỏ hàng đã lưu của tài khoản với giỏ hàng khách vãng lai.
 */
import type { CartItem, Product, ProductTopping } from '../types/index.ts';
import {
  generateCartItemId,
  calculateItemPrice,
  isProductAvailableAtBranch,
  normalizeBranchId,
} from './cartUtils.ts';

/** Cấu trúc gọn nhẹ của một dòng giỏ hàng khi lưu trữ trong SQL Server */
export interface StoredCartItem {
  cartItemId: string;
  productId: number;
  quantity: number;
  selectedToppings: { id: string | number; name: string; price: number }[];
  note: string;
}

/** Số dòng tối đa cho phép trong một giỏ hàng */
export const MAX_CART_LINES = 100;
/** Số lượng tối đa cho phép trên mỗi dòng món ăn */
export const MAX_ITEM_QUANTITY = 99;

/**
 * Lọc danh sách topping hợp lệ thuộc về món ăn `product`, loại bỏ trùng lặp
 * và luôn lấy tên/giá chuẩn từ bản ghi sản phẩm trên server (bỏ qua giá client gửi).
 */
export function pickValidToppings(product: Product, rawToppings: unknown): ProductTopping[] {
  if (!Array.isArray(rawToppings) || rawToppings.length === 0) return [];
  const available = Array.isArray(product.toppings) ? product.toppings : [];
  const picked: ProductTopping[] = [];
  const seen = new Set<string>();

  for (const t of rawToppings) {
    const id = String((t as any)?.id ?? '');
    if (!id || seen.has(id)) continue;
    const match = available.find((a) => String(a.id) === id);
    if (!match) continue;
    seen.add(id);
    picked.push({ id: match.id, name: match.name, price: Number(match.price) || 0 });
  }

  return picked;
}

/** Ép số lượng món ăn về số nguyên hợp lệ trong khoảng `[1, MAX_ITEM_QUANTITY]` */
export function clampCartQuantity(raw: unknown): number {
  const n = Math.floor(Number(raw) || 1);
  return Math.max(1, Math.min(MAX_ITEM_QUANTITY, n));
}

/**
 * Bộ lọc thuần túy: kiểm tra và chuẩn hóa các dòng giỏ hàng client gửi lên dựa theo danh sách sản phẩm chuẩn cho `branchId`.
 * Tự động loại bỏ món không tồn tại/ngừng bán/sai cơ sở và gộp các dòng trùng khóa.
 */
export function sanitizeIncomingCartFromProducts(
  rawItems: unknown,
  products: Product[],
  rawBranchId: unknown = 1
): StoredCartItem[] {
  if (!Array.isArray(rawItems)) return [];
  const branchId = normalizeBranchId(rawBranchId);
  const productMap = new Map<number, Product>((products || []).map((p) => [Number(p.id), p]));
  const merged = new Map<string, StoredCartItem>();

  for (const raw of rawItems.slice(0, MAX_CART_LINES)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as any;
    const productId = Number(r.productId ?? r.product?.id);
    const product = productMap.get(productId);
    // Chỉ giữ món tồn tại, đang mở bán và phục vụ ở đúng cơ sở
    if (!product || !product.isAvailable || !isProductAvailableAtBranch(product, branchId)) {
      continue;
    }

    const toppings = pickValidToppings(product, r.selectedToppings);
    const note = typeof r.note === 'string' ? r.note.trim().slice(0, 500) : '';
    const quantity = clampCartQuantity(r.quantity);
    const cartItemId = generateCartItemId(productId, toppings, note);

    // Gộp dòng trùng khóa (cùng món + topping + ghi chú) và giới hạn số lượng tối đa
    const existing = merged.get(cartItemId);
    if (existing) {
      existing.quantity = Math.min(MAX_ITEM_QUANTITY, existing.quantity + quantity);
    } else {
      merged.set(cartItemId, { cartItemId, productId, quantity, selectedToppings: toppings, note });
    }
  }

  return Array.from(merged.values());
}

/**
 * Gộp giỏ hàng đã lưu của tài khoản với giỏ hàng khách vãng lai (cộng dồn số lượng nếu trùng khóa)
 */
export function mergeStoredCarts(
  serverItems: StoredCartItem[],
  guestItems: StoredCartItem[]
): StoredCartItem[] {
  const map = new Map<string, StoredCartItem>();
  for (const item of [...serverItems, ...guestItems]) {
    const existing = map.get(item.cartItemId);
    if (existing) {
      existing.quantity = Math.min(MAX_ITEM_QUANTITY, existing.quantity + item.quantity);
    } else {
      map.set(item.cartItemId, { ...item, selectedToppings: [...(item.selectedToppings || [])] });
    }
  }
  return Array.from(map.values()).slice(0, MAX_CART_LINES);
}

/**
 * Phục hồi thuần túy: chuyển đổi `StoredCartItem[]` từ DB thành `CartItem[]` đầy đủ thông tin món và giá mới nhất
 */
export function hydrateCartFromProducts(
  stored: StoredCartItem[],
  products: Product[],
  rawBranchId: unknown = 1
): CartItem[] {
  const branchId = normalizeBranchId(rawBranchId);
  const productMap = new Map<number, Product>((products || []).map((p) => [Number(p.id), p]));
  const result: CartItem[] = [];

  for (const item of stored || []) {
    const product = productMap.get(Number(item.productId));
    if (!product || !product.isAvailable || !isProductAvailableAtBranch(product, branchId)) {
      continue;
    }
    const toppings = pickValidToppings(product, item.selectedToppings);
    result.push({
      cartItemId: generateCartItemId(product.id, toppings, item.note),
      product,
      quantity: clampCartQuantity(item.quantity),
      selectedToppings: toppings,
      note: item.note || '',
      itemPrice: calculateItemPrice(product.price, toppings),
    });
  }

  return result;
}
