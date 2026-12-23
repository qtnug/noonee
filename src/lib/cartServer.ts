/**
 * Tầng dịch vụ giỏ hàng phía máy chủ (Server-side Cart Service) kết nối với dữ liệu sản phẩm SQL Server
 * cho tính năng đồng bộ giỏ hàng (`/api/cart`, `/api/cart/merge`) của NooNee Food.
 * Chức năng chính:
 * - Lấy danh sách sản phẩm đã cache từ DB để làm chuẩn đối chiếu khi làm sạch dữ liệu giỏ hàng từ client.
 * - Phục hồi (hydrate) dữ liệu `StoredCartItem[]` lưu trong DB thành `CartItem[]` đầy đủ cho frontend.
 */
import type { CartItem } from '@/types';
import { getAllProductsCached, StoredCartItem } from '@/lib/db';
import {
  MAX_CART_LINES,
  MAX_ITEM_QUANTITY,
  sanitizeIncomingCartFromProducts,
  mergeStoredCarts,
  hydrateCartFromProducts,
} from '@/lib/cartServerPure';

export {
  MAX_CART_LINES,
  MAX_ITEM_QUANTITY,
  sanitizeIncomingCartFromProducts,
  mergeStoredCarts,
  hydrateCartFromProducts,
};

/**
 * Chuẩn hóa danh sách món client gửi lên thành StoredCartItem hợp lệ cho đúng cơ sở (branchId).
 * - Chỉ nhận món còn tồn tại, đang mở bán VÀ có phục vụ tại cơ sở branchId
 * - Topping chỉ giữ lại những topping thuộc món đó (lấy tên/giá từ DB, bỏ qua giá client gửi)
 * - Gộp các dòng trùng khóa (cùng món + topping + ghi chú), giới hạn số lượng 1..99
 */
export async function sanitizeIncomingCart(
  rawItems: unknown,
  rawBranchId: unknown = 1
): Promise<StoredCartItem[]> {
  if (!Array.isArray(rawItems)) return [];
  const products = await getAllProductsCached();
  return sanitizeIncomingCartFromProducts(rawItems, products, rawBranchId);
}

/**
 * Chuyển dữ liệu giỏ hàng lưu trong DB thành CartItem đầy đủ thông tin món cho đúng cơ sở branchId
 */
export async function hydrateCart(
  stored: StoredCartItem[],
  rawBranchId: unknown = 1
): Promise<CartItem[]> {
  const products = await getAllProductsCached();
  return hydrateCartFromProducts(stored, products, rawBranchId);
}
