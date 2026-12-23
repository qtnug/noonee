/**
 * Route handler cho API cập nhật món ăn của thành viên trong phòng đặt đơn nhóm (Group Order).
 * Hỗ trợ các thao tác: thêm món (`add`), xóa món (`remove`) và đổi số lượng (`update_qty`).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getGroupOrderByCode, updateGroupMemberItem, getProducts, isDatabaseError } from '@/lib/db';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { resolveLiveUser, AuthError } from '@/lib/auth';
import { computeDineInLinePrice } from '@/lib/orderRules';
import { parseGroupItemQuantity } from '@/lib/groupOrder';
import { sanitizeText } from '@/lib/security';
import { normalizeBranchId } from '@/lib/cartUtils';

// Luôn xử lý động trên server để kiểm tra quyền và tồn kho theo thời gian thực
export const dynamic = 'force-dynamic';

/**
 * Xử lý yêu cầu POST `/api/group/[code]/items`:
 * - Yêu cầu người dùng đã đăng nhập (`resolveLiveUser`) và phải là thành viên của nhóm.
 * - Với thao tác `add`, luôn tra cứu lại món từ DB để chống giả mạo giá, kiểm tra trạng thái phục vụ
 *   và đảm bảo món thuộc đúng chi nhánh của phòng nhóm.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await params;
    if (!code) {
      return NextResponse.json(
        { success: false, message: 'Mã nhóm không hợp lệ' },
        { status: 400 }
      );
    }

    // Giới hạn tần suất cập nhật món (60 lượt/phút theo IP)
    const ip = getClientIp(request);
    const rateCheck = checkRateLimit(`group-item:${ip}`, 60, 60000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { success: false, message: 'Thao tác quá nhanh, vui lòng thử lại sau.' },
        { status: 429 }
      );
    }

    // Xác thực tài khoản đang hoạt động từ token/cookie và DB
    let authUser;
    try {
      authUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    // Đọc dữ liệu JSON đầu vào
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Dữ liệu JSON không hợp lệ' }, { status: 400 });
    }
    const { memberId, action, item, requesterMemberId } = body || {};

    const group = await getGroupOrderByCode(code);
    if (!group) {
      return NextResponse.json({ success: false, message: 'Không tìm thấy nhóm đặt đơn này' }, { status: 404 });
    }

    // Kiểm tra người gửi phải là thành viên thuộc nhóm và không giả mạo requesterMemberId
    const requester = group.members.find((m) => m.userId === authUser.id);
    if (!requester || (requesterMemberId && requesterMemberId !== requester.id)) {
      return NextResponse.json({ success: false, message: 'Không có quyền sửa đơn nhóm' }, { status: 403 });
    }

    if (!memberId) {
      return NextResponse.json(
        { success: false, message: 'Không xác định được danh tính thành viên' },
        { status: 400 }
      );
    }

    // Chỉ chấp nhận 3 hành động hợp lệ trên danh sách món của thành viên
    if (!['add', 'remove', 'update_qty'].includes(action)) {
      return NextResponse.json(
        { success: false, message: 'Hành động không hợp lệ' },
        { status: 400 }
      );
    }

    const itemPayload: any = item && typeof item === 'object' ? { ...item } : {};

    // Kiểm tra giá gốc từ DB, trạng thái còn phục vụ và tính nhất quán chi nhánh của phòng nhóm
    if (action === 'add') {
      if (!itemPayload.productId) {
        return NextResponse.json({ success: false, message: 'Thiếu thông tin món ăn' }, { status: 400 });
      }
      const dbProducts = await getProducts();
      const genuineProd = dbProducts.find((p) => p.id === Number(itemPayload.productId));
      if (!genuineProd) {
        return NextResponse.json(
          { success: false, message: 'Món ăn không tồn tại trong hệ thống' },
          { status: 400 }
        );
      }

      if (!genuineProd.isAvailable) {
        return NextResponse.json(
          { success: false, message: `Món "${genuineProd.name}" hiện tạm thời ngưng phục vụ, vui lòng chọn món khác.` },
          { status: 400 }
        );
      }

      // Chặn thêm món thuộc chi nhánh khác với chi nhánh mà phòng nhóm đang đặt
      const groupBranchId = normalizeBranchId(group.branchId);
      if (
        genuineProd.branchId !== null &&
        genuineProd.branchId !== undefined &&
        Number(genuineProd.branchId) !== groupBranchId
      ) {
        return NextResponse.json(
          { success: false, message: `Món "${genuineProd.name}" không phục vụ tại cơ sở của phòng nhóm này.` },
          { status: 400 }
        );
      }

      // Kiểm tra số lượng hợp lệ và tính lại đơn giá chuẩn + topping từ dữ liệu gốc
      const qtyCheck = parseGroupItemQuantity('add', itemPayload.quantity);
      if (!qtyCheck.ok) {
        return NextResponse.json({ success: false, message: qtyCheck.message }, { status: 400 });
      }
      const { unitPrice, matchedToppings } = computeDineInLinePrice(genuineProd, itemPayload.toppings);
      itemPayload.price = unitPrice;
      itemPayload.toppings = matchedToppings;
      itemPayload.productName = genuineProd.name;
      itemPayload.quantity = qtyCheck.quantity;
      itemPayload.note = itemPayload.note ? sanitizeText(String(itemPayload.note), 150) : '';
    }
    // Kiểm tra ràng buộc số lượng khi cập nhật số lượng món đã có
    if (action === 'update_qty') {
      const qtyCheck = parseGroupItemQuantity('update_qty', itemPayload.quantity);
      if (!qtyCheck.ok) {
        return NextResponse.json({ success: false, message: qtyCheck.message }, { status: 400 });
      }
      itemPayload.quantity = qtyCheck.quantity;
    }

    // Ghi thay đổi món vào phòng nhóm trong SQL Server (hàm DB sẽ kiểm tra thêm quyền thao tác trên memberId)
    const result = await updateGroupMemberItem(code, String(memberId), action, itemPayload, requester.id);
    if (!result.success) {
      const status = result.notFound ? 404 : result.status || 400;
      return NextResponse.json(
        { success: false, message: result.message },
        { status }
      );
    }

    return NextResponse.json({
      success: true,
      data: result.group,
    });
  } catch (error: any) {
    console.error('Error updating group member items:', error);
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, message: 'Đã xảy ra lỗi khi cập nhật món' },
      { status: 500 }
    );
  }
}
