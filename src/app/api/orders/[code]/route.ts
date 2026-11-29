import { NextRequest, NextResponse } from 'next/server';
import { getOrderByCode, updateOrderStatus, cancelOrder, logAdminAction, isDatabaseError } from '@/lib/db';
import { resolveLiveUser, isPortalRole, AuthError } from '@/lib/auth';
import { maskPhoneNumber } from '@/lib/utils';
import { OrderStatus, PaymentStatus } from '@/types';

export const dynamic = 'force-dynamic';

const VALID_STATUSES: OrderStatus[] = ['Pending', 'Processing', 'Delivering', 'Completed', 'Cancelled'];
const VALID_PAYMENT_STATUSES: PaymentStatus[] = ['Unpaid', 'Paid', 'Failed'];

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

    // Lock completed orders strictly before any action (cancel or status/payment edit)
    if (existingOrder.status === 'Completed') {
      return NextResponse.json(
        { success: false, message: 'Đơn hàng đã hoàn thành, không thể chỉnh sửa trạng thái' },
        { status: 400 }
      );
    }

    // Cancellation request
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

    // Changing status (Processing, Delivering, Completed) requires Admin, Manager, or Staff of that branch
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

    // Validate status & paymentStatus values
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
