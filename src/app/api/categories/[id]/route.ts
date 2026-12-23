/**
 * @fileoverview API Route cập nhật và xóa từng danh mục món ăn (`/api/categories/[id]`).
 * Chỉ cho phép quản trị viên thực hiện, có kiểm tra làm sạch dữ liệu đầu vào và ánh xạ lỗi SQL Server.
 */
import { NextRequest, NextResponse } from 'next/server';
import { updateCategory, deleteCategory, isDatabaseError } from '@/lib/db';
import { resolveLiveAdmin, AuthError } from '@/lib/auth';
import { sanitizeText } from '@/lib/security';
import { generateSlug } from '@/lib/utils';

/**
 * Ánh xạ mã lỗi SQL Server sang mã HTTP phù hợp cho thao tác cập nhật/xóa danh mục:
 * - 547 / 2627 / 2601: Vi phạm khóa ngoại hoặc trùng khóa duy nhất -> 409 Conflict.
 * - 515: Vi phạm ràng buộc NOT NULL -> 409 Conflict.
 * - Lỗi mất kết nối DB -> 503 Service Unavailable.
 */
function mapCategorySqlError(error: any, conflictMessage: string, fallbackMessage: string) {
  const num = Number(error?.number ?? error?.originalError?.info?.number);
  if (num === 547 || num === 2627 || num === 2601) {
    return NextResponse.json({ success: false, message: conflictMessage }, { status: 409 });
  }
  if (num === 515) {
    return NextResponse.json(
      { success: false, message: 'Không thể hoàn tất thao tác do ràng buộc dữ liệu không được để trống' },
      { status: 409 }
    );
  }
  if (isDatabaseError(error)) {
    return NextResponse.json(
      { success: false, message: 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau' },
      { status: 503 }
    );
  }
  return NextResponse.json({ success: false, message: fallbackMessage }, { status: 500 });
}

/**
 * Cập nhật thông tin danh mục theo `params.id` (chỉ dành cho quản trị viên).
 * Chỉ cập nhật các trường hợp lệ được gửi lên (`name`, `slug`, `description`, `icon`).
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    // Xác thực quyền quản trị viên đang hoạt động
    try {
      await resolveLiveAdmin(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    // Kiểm tra ID danh mục là số nguyên dương hợp lệ
    const id = parseInt(params.id, 10);
    if (!id || isNaN(id) || id < 1) {
      return NextResponse.json({ success: false, message: 'ID danh mục không hợp lệ' }, { status: 400 });
    }

    // Đọc và kiểm tra định dạng JSON của request body
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Dữ liệu JSON không hợp lệ' }, { status: 400 });
    }

    // Nếu có trường `name` thì không được phép để trống sau khi làm sạch
    if (body?.name !== undefined && !sanitizeText(body.name, 100)) {
      return NextResponse.json({ success: false, message: 'Tên danh mục không được để trống' }, { status: 400 });
    }

    // Lọc và làm sạch từng trường dữ liệu được phép cập nhật
    const payload: { name?: string; slug?: string; description?: string; icon?: string } = {};
    if (body?.name !== undefined) payload.name = sanitizeText(body.name, 100);
    if (body?.slug !== undefined) {
      const cleanSlug = generateSlug(sanitizeText(body.slug, 100));
      if (!cleanSlug) {
        return NextResponse.json({ success: false, message: 'Slug danh mục không hợp lệ' }, { status: 400 });
      }
      payload.slug = cleanSlug;
    }
    if (body?.description !== undefined) payload.description = sanitizeText(body.description, 255);
    if (body?.icon !== undefined) payload.icon = sanitizeText(body.icon, 50);

    // Từ chối nếu không có bất kỳ trường hợp lệ nào cần thay đổi
    if (Object.keys(payload).length === 0) {
      return NextResponse.json({ success: false, message: 'Không có trường dữ liệu hợp lệ để cập nhật' }, { status: 400 });
    }

    // Thực thi cập nhật trong SQL Server và báo 404 nếu không tìm thấy bản ghi
    const success = await updateCategory(id, payload);
    if (!success) {
      return NextResponse.json({ success: false, message: 'Không tìm thấy danh mục' }, { status: 404 });
    }
    return NextResponse.json({ success: true, message: 'Cập nhật danh mục thành công' });
  } catch (error: any) {
    console.error('Error updating category:', error);
    return mapCategorySqlError(error, 'Tên hoặc slug danh mục đã tồn tại', 'Đã xảy ra lỗi khi cập nhật danh mục');
  }
}

/**
 * Xóa một danh mục theo `params.id` (chỉ dành cho quản trị viên).
 * Nếu danh mục vẫn còn món ăn liên kết, SQL Server sẽ trả lỗi khóa ngoại 547 và ánh xạ thành HTTP 409.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    // Xác thực quyền quản trị viên đang hoạt động
    try {
      await resolveLiveAdmin(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    // Kiểm tra ID danh mục là số nguyên dương hợp lệ
    const id = parseInt(params.id, 10);
    if (!id || isNaN(id) || id < 1) {
      return NextResponse.json({ success: false, message: 'ID danh mục không hợp lệ' }, { status: 400 });
    }

    // Thực hiện xóa danh mục trong SQL Server
    const success = await deleteCategory(id);
    if (!success) {
      return NextResponse.json({ success: false, message: 'Không tìm thấy danh mục' }, { status: 404 });
    }
    return NextResponse.json({ success: true, message: 'Đã xóa danh mục thành công' });
  } catch (error: any) {
    console.error('Error deleting category:', error);
    return mapCategorySqlError(
      error,
      'Danh mục vẫn đang có món ăn liên kết, không thể xóa trực tiếp',
      'Đã xảy ra lỗi khi xóa danh mục'
    );
  }
}
