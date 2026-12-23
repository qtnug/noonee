/**
 * @fileoverview API Route gộp giỏ hàng khách vãng lai (`POST /api/cart/merge`) vào giỏ hàng tài khoản.
 * Được gọi ngay sau khi người dùng đăng nhập để đồng bộ các món đã chọn ở localStorage vào SQL Server
 * theo đúng cơ sở (`branchId`), cộng dồn số lượng nếu trùng món/topping/ghi chú.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getUserCartItems, replaceUserCartItems, isDatabaseError } from '@/lib/db';
import { resolveLiveUser, AuthError } from '@/lib/auth';
import { sanitizeIncomingCart, mergeStoredCarts, hydrateCart } from '@/lib/cartServer';
import { normalizeBranchId } from '@/lib/cartUtils';

// Tắt cache tĩnh để luôn đọc và ghi dữ liệu giỏ hàng mới nhất từ SQL Server
export const dynamic = 'force-dynamic';

/**
 * POST /api/cart/merge — Gộp giỏ hàng khách vãng lai vào giỏ hàng của tài khoản tại cơ sở branchId.
 * Body: `{ branchId?: 1 | 2, items: [{ productId, quantity, selectedToppings, note }] }`.
 */
export async function POST(request: NextRequest) {
  try {
    // Xác thực tài khoản đang hoạt động và xác định cơ sở cần đồng bộ
    const user = await resolveLiveUser(request);
    const body = await request.json().catch(() => ({}));
    const queryBranch = new URL(request.url).searchParams.get('branchId');
    const branchId = normalizeBranchId(body?.branchId ?? queryBranch ?? 1);

    // Làm sạch danh sách món từ trình duyệt, tải giỏ hàng hiện có trên server rồi gộp lại
    const guestItems = await sanitizeIncomingCart(body?.items, branchId);
    const serverItems = await getUserCartItems(user.id, branchId);
    const merged = mergeStoredCarts(serverItems, guestItems);

    // Lưu giỏ hàng đã gộp xuống SQL Server và hydrate lại thông tin hiển thị đầy đủ
    await replaceUserCartItems(user.id, merged, branchId);
    const items = await hydrateCart(merged, branchId);

    return NextResponse.json({
      success: true,
      data: items,
      branchId,
      meta: { mergedCount: guestItems.length },
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ success: false, message: err.message }, { status: err.status });
    }
    if (isDatabaseError(err)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    console.error('POST /api/cart/merge error:', err);
    return NextResponse.json(
      { success: false, message: 'Không thể gộp giỏ hàng vào tài khoản' },
      { status: 500 }
    );
  }
}
