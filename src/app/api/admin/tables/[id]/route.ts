/**
 * API Route cập nhật và xóa bàn ăn theo ID (`PATCH` và `DELETE /api/admin/tables/[id]`).
 * Thuộc tính năng Quản lý Bàn & Mã QR Tại Bàn của NooNee Food:
 * hỗ trợ sửa thông tin bàn, khóa/mở bàn, cấp lại mã QR mới, xóa bàn và ghi nhật ký quản trị.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getTableById, updateTable, deleteTable, logAdminAction } from '@/lib/db';
import { resolveLiveUser, AuthError } from '@/lib/auth';
import { sanitizeText } from '@/lib/security';

export const dynamic = 'force-dynamic';

/**
 * Cập nhật thông tin bàn, trạng thái khóa/mở hoặc cấp lại mã QR mới theo `params.id`.
 * Quản lý chỉ được chỉnh sửa bàn thuộc đúng cơ sở của mình.
 */
export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    // Xác thực tài khoản nội bộ đang đăng nhập
    let liveUser;
    try {
      liveUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    // Chỉ Admin hoặc Quản lý mới được phép chỉnh sửa bàn
    if (liveUser.role !== 'admin' && liveUser.role !== 'manager') {
      return NextResponse.json({ success: false, message: 'Không có quyền chỉnh sửa bàn' }, { status: 403 });
    }

    // Kiểm tra tính hợp lệ của ID bàn trên đường dẫn
    const id = parseInt(params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      return NextResponse.json({ success: false, message: 'ID bàn không hợp lệ' }, { status: 400 });
    }

    const existing = await getTableById(id);
    if (!existing) {
      return NextResponse.json({ success: false, message: 'Không tìm thấy bàn' }, { status: 404 });
    }

    // Ràng buộc phân quyền theo cơ sở đối với vai trò Quản lý
    if (liveUser.role === 'manager' && existing.branchId !== (liveUser.branchId || 1)) {
      return NextResponse.json({ success: false, message: 'Bàn này thuộc cơ sở khác, bạn không có quyền sửa' }, { status: 403 });
    }

    // Xây dựng đối tượng cập nhật từng phần (patch) và làm sạch các trường văn bản
    const body = await request.json();
    const patch: {
      branchId?: number;
      tableNumber?: string;
      tableName?: string;
      capacity?: number;
      isActive?: boolean;
      regenerateQr?: boolean;
    } = {};

    // Chỉ Admin mới được chuyển bàn sang cơ sở khác
    if (liveUser.role === 'admin' && body.branchId !== undefined) {
      patch.branchId = Number(body.branchId) === 2 ? 2 : 1;
    }
    if (body.tableNumber !== undefined) {
      const num = sanitizeText(String(body.tableNumber), 20).toUpperCase();
      if (!num) return NextResponse.json({ success: false, message: 'Mã bàn không được để trống' }, { status: 400 });
      patch.tableNumber = num;
    }
    if (body.tableName !== undefined) {
      patch.tableName = sanitizeText(String(body.tableName), 100) || `Bàn ${patch.tableNumber || existing.tableNumber}`;
    }
    if (body.capacity !== undefined) {
      patch.capacity = Math.max(1, Math.min(30, Number(body.capacity || 4)));
    }
    if (body.isActive !== undefined) {
      patch.isActive = Boolean(body.isActive);
    }
    if (body.regenerateQr) {
      patch.regenerateQr = true;
    }

    let ok = false;
    try {
      ok = await updateTable(id, patch);
    } catch (dupErr: any) {
      return NextResponse.json({ success: false, message: dupErr.message || 'Dữ liệu bàn không hợp lệ' }, { status: 400 });
    }

    // Phân loại hành động và nội dung mô tả chi tiết để ghi nhật ký quản trị
    if (ok) {
      const action = patch.regenerateQr
        ? 'REGENERATE_TABLE_QR'
        : patch.isActive !== undefined && Object.keys(patch).length === 1
        ? patch.isActive ? 'UNLOCK_TABLE' : 'LOCK_TABLE'
        : 'UPDATE_TABLE';
      const details = patch.regenerateQr
        ? `Cấp lại mã QR mới cho bàn ${existing.tableNumber} (${existing.tableName}) - mã QR cũ đã vô hiệu`
        : patch.isActive !== undefined && Object.keys(patch).length === 1
        ? `${patch.isActive ? 'Mở lại' : 'Tạm khóa'} bàn ${existing.tableNumber} (${existing.tableName})`
        : `Cập nhật bàn ${existing.tableNumber} -> ${patch.tableNumber || existing.tableNumber} (${patch.tableName || existing.tableName}, ${patch.capacity || existing.capacity} chỗ)`;

      await logAdminAction({
        adminId: liveUser.id,
        adminName: liveUser.fullName || liveUser.username,
        adminRole: liveUser.role,
        branchId: patch.branchId || existing.branchId,
        action,
        targetType: 'Table',
        targetId: patch.tableNumber || existing.tableNumber,
        details,
      });
    }

    return NextResponse.json({ success: ok, message: ok ? 'Cập nhật bàn thành công' : 'Không tìm thấy bàn' });
  } catch (error) {
    console.error('PATCH /api/admin/tables/[id] error:', error);
    return NextResponse.json({ success: false, message: 'Lỗi cập nhật bàn' }, { status: 500 });
  }
}

/**
 * Xóa bàn khỏi hệ thống theo `params.id` và ghi lại nhật ký thao tác.
 * Quản lý chỉ được xóa bàn thuộc đúng cơ sở mình phụ trách.
 */
export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    // Xác thực tài khoản nội bộ đang đăng nhập
    let liveUser;
    try {
      liveUser = await resolveLiveUser(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    // Chỉ Admin hoặc Quản lý mới được phép xóa bàn
    if (liveUser.role !== 'admin' && liveUser.role !== 'manager') {
      return NextResponse.json({ success: false, message: 'Không có quyền xóa bàn' }, { status: 403 });
    }

    const id = parseInt(params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      return NextResponse.json({ success: false, message: 'ID bàn không hợp lệ' }, { status: 400 });
    }

    const existing = await getTableById(id);
    if (!existing) {
      return NextResponse.json({ success: false, message: 'Không tìm thấy bàn' }, { status: 404 });
    }

    // Ngăn Quản lý xóa bàn thuộc cơ sở khác
    if (liveUser.role === 'manager' && existing.branchId !== (liveUser.branchId || 1)) {
      return NextResponse.json({ success: false, message: 'Bàn này thuộc cơ sở khác, bạn không có quyền xóa' }, { status: 403 });
    }

    const ok = await deleteTable(id);
    if (ok) {
      await logAdminAction({
        adminId: liveUser.id,
        adminName: liveUser.fullName || liveUser.username,
        adminRole: liveUser.role,
        branchId: existing.branchId,
        action: 'DELETE_TABLE',
        targetType: 'Table',
        targetId: existing.tableNumber,
        details: `Xóa bàn ${existing.tableNumber} (${existing.tableName}) tại CS${existing.branchId}`,
      });
    }

    return NextResponse.json({ success: ok, message: ok ? 'Đã xóa bàn' : 'Không tìm thấy bàn' });
  } catch (error) {
    console.error('DELETE /api/admin/tables/[id] error:', error);
    return NextResponse.json({ success: false, message: 'Lỗi xóa bàn' }, { status: 500 });
  }
}
