/**
 * API Route thao tác trên một đơn hàng cụ thể theo mã đơn (`code`).
 * Thuộc tính năng Tra cứu đơn hàng, Theo dõi đơn và Quản lý/Xử lý đơn hàng của NooNee Food.
 * - GET: Xem chi tiết đơn hàng (kiểm tra quyền sở hữu hoặc quyền chi nhánh; ẩn bớt SĐT đối với Staff).
 * - PATCH: Hủy đơn hàng hoặc cập nhật trạng thái đơn / trạng thái thanh toán kèm ghi log thao tác quản trị.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getOrderByCode, updateOrderStatus, cancelOrder, logAdminAction, isDatabaseError } from '@/lib/db';
import { resolveLiveUser, isPortalRole, AuthError } from '@/lib/auth';
import { maskPhoneNumber } from '@/lib/utils';
import { OrderStatus, PaymentStatus } from '@/types';

export const dynamic = 'force-dynamic';

/** Danh sách trạng thái xử lý đơn hàng hợp lệ */
const VALID_STATUSES: OrderStatus[] = ['Pending', 'Processing', 'Delivering', 'Completed', 'Cancelled'];
/** Danh sách trạng thái thanh toán hợp lệ */
const VALID_PAYMENT_STATUSES: PaymentStatus[] = ['Unpaid', 'Paid', 'Failed'];

/**
 * GET /api/orders/[code]
 * Lấy chi tiết đơn hàng theo mã đơn, áp dụng phân quyền theo vai trò và chi nhánh.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { code: string } }
) {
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

    const order = await getOrderByCode(params.code);
    if (!order) {
      return NextResponse.json({ success: false, message: 'Không tìm thấy đơn hàng' }, { status: 404 });
    }

    // Phân quyền xem đơn: Admin xem mọi đơn; Manager/Staff xem đơn cùng chi nhánh; Khách chỉ xem đơn của mình
    const orderBranch = order.branchId || 1;
    const isOwnOrder = order.userId === liveUser.id;

    if (liveUser.role === 'admin') {
      return NextResponse.json({ success: true, data: order });
    }

    if (liveUser.role === 'manager' || liveUser.role === 'staff') {
      const assignedBranch = liveUser.branchId || 1;
      if (!isOwnOrder && orderBranch !== assignedBranch) {
        return NextResponse.json(
          { success: false, message: 'Đơn hàng này thuộc cơ sở khác, bạn không có quyền xem' },
          { status: 403 }
        );
      }
      if (liveUser.role === 'staff' && !isOwnOrder) {
        return NextResponse.json({
          success: true,
          data: {
            ...order,
            customerPhone: maskPhoneNumber(order.customerPhone),
          },
        });
      }
      return NextResponse.json({ success: true, data: order });
    }

    if (!isOwnOrder) {
      return NextResponse.json({ success: false, message: 'Không có quyền xem đơn hàng' }, { status: 403 });
    }

    return NextResponse.json({ success: true, data: order });
  } catch (error: any) {
    console.error('Error fetching order by code:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi khi tìm kiếm đơn hàng' }, { status: 500 });
  }
}

/**
 * PATCH /api/orders/[code]
 * Cập nhật trạng thái đơn hàng, trạng thái thanh toán hoặc thực hiện hủy đơn hàng.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: { code: string } }
) {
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

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Dữ liệu JSON không hợp lệ' }, { status: 400 });
    }
    const { status, paymentStatus, cancelReason, action } = body || {};

    const existingOrder = await getOrderByCode(params.code);
    if (!existingOrder) {
      return NextResponse.json({ success: false, message: 'Không tìm thấy đơn hàng' }, { status: 404 });
    }

    const orderBranch = existingOrder.branchId || 1;
    const hasBranchAccess =
      liveUser.role === 'admin' ||
      ((liveUser.role === 'manager' || liveUser.role === 'staff') && orderBranch === (liveUser.branchId || 1));

    // Khóa cứng các đơn hàng đã hoàn thành trước mọi thao tác (hủy đơn hoặc sửa trạng thái/thanh toán)
    if (existingOrder.status === 'Completed') {
      return NextResponse.json(
        { success: false, message: 'Đơn hàng đã hoàn thành, không thể chỉnh sửa trạng thái' },
        { status: 400 }
      );
    }

    // Xử lý yêu cầu hủy đơn hàng
    if (status === 'Cancelled' || action === 'cancel') {
      if (!hasBranchAccess && existingOrder.userId !== liveUser.id) {
        return NextResponse.json({ success: false, message: 'Bạn không có quyền hủy đơn hàng này' }, { status: 403 });
      }

      const reason = cancelReason || 'Hủy theo yêu cầu';
      const result = await cancelOrder(params.code, reason, hasBranchAccess);
      if (!result.success) {
        return NextResponse.json({ success: false, message: result.message }, { status: 400 });
      }
      if (isPortalRole(liveUser.role) && hasBranchAccess) {
        await logAdminAction({
          adminId: liveUser.id,
          adminName: liveUser.fullName || liveUser.username,
          adminRole: liveUser.role,
          branchId: orderBranch,
          action: 'CANCEL_ORDER',
          targetType: 'Order',
          targetId: params.code,
          details: `Hủy đơn #${params.code} (Lý do: ${reason})`,
        });
      }
      return NextResponse.json({
        success: true,
        message: result.message,
        refundedAmount: result.refundedAmount,
      });
    }

    // Việc cập nhật trạng thái (Processing, Delivering, Completed) yêu cầu quyền Admin, Manager hoặc Staff của đúng cơ sở
    if (!isPortalRole(liveUser.role) || !hasBranchAccess) {
      return NextResponse.json(
        { success: false, message: 'Bạn không có quyền duyệt hoặc cập nhật đơn hàng của cơ sở này' },
        { status: 403 }
      );
    }

    if (status === undefined && paymentStatus === undefined && cancelReason === undefined) {
      return NextResponse.json(
        { success: false, message: 'Cần cung cấp ít nhất một trường cần cập nhật' },
        { status: 400 }
      );
    }

    // Kiểm tra tính hợp lệ của giá trị status và paymentStatus
    if (status !== undefined && !VALID_STATUSES.includes(status)) {
      return NextResponse.json(
        { success: false, message: `Trạng thái "${status}" không hợp lệ` },
        { status: 400 }
      );
    }
    if (paymentStatus !== undefined && !VALID_PAYMENT_STATUSES.includes(paymentStatus)) {
      return NextResponse.json(
        { success: false, message: `Trạng thái thanh toán "${paymentStatus}" không hợp lệ` },
        { status: 400 }
      );
    }

    const success = await updateOrderStatus(params.code, status, paymentStatus, cancelReason);
    if (!success) {
      return NextResponse.json(
        { success: false, message: 'Không thể cập nhật đơn hàng (đơn có thể đã hoàn tất hoặc bị hủy)' },
        { status: 409 }
      );
    }

    // Ghi nhận nhật ký thao tác của nhân sự quản trị khi đổi trạng thái đơn hàng
    const statusChangeText = status
      ? `Đổi trạng thái: ${existingOrder.status} -> ${status}`
      : `Giữ trạng thái: ${existingOrder.status}`;
    await logAdminAction({
      adminId: liveUser.id,
      adminName: liveUser.fullName || liveUser.username,
      adminRole: liveUser.role,
      branchId: orderBranch,
      action: 'UPDATE_ORDER_STATUS',
      targetType: 'Order',
      targetId: params.code,
      details: `${statusChangeText}${paymentStatus ? ` (Thanh toán: ${paymentStatus})` : ''}`,
    });

    return NextResponse.json({ success: true, message: 'Cập nhật trạng thái đơn hàng thành công' });
  } catch (error: any) {
    console.error('Error updating order status:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi khi cập nhật đơn hàng' }, { status: 500 });
  }
}
