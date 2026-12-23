/**
 * API Route cập nhật và xóa một món ăn cụ thể theo ID.
 * Thuộc tính năng Quản lý thực đơn (Admin Portal / Manager Portal) của NooNee Food.
 * - PUT: Chỉnh sửa thông tin món ăn (giá, tên, mô tả, topping, trạng thái còn bán, chi nhánh).
 * - DELETE: Xóa vĩnh viễn món ăn (chỉ Admin mới có quyền).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getProductById, updateProduct, deleteProduct, logAdminAction, isDatabaseError } from '@/lib/db';
import { resolveLiveUser, AuthError } from '@/lib/auth';
import { sanitizeText } from '@/lib/security';
import { generateSlug } from '@/lib/utils';
import type { Product } from '@/types';

/**
 * Ánh xạ lỗi SQL Server khi cập nhật/xóa món ăn sang HTTP response phù hợp.
 */
function mapProductSqlError(error: any, conflictMessage: string, fallbackMessage: string) {
  const num = Number(error?.number ?? error?.originalError?.info?.number);
  if (num === 547 || num === 2627 || num === 2601) {
    return NextResponse.json({ success: false, message: conflictMessage }, { status: 409 });
  }
  if (num === 515) {
    return NextResponse.json({ success: false, message: 'Thiếu trường dữ liệu bắt buộc cho món ăn' }, { status: 400 });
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
 * PUT /api/products/[id]
 * Cập nhật thông tin món ăn. Manager chỉ được sửa món thuộc chi nhánh mình hoặc món dùng chung,
 * và không thể tự ý đổi branchId sang cơ sở khác.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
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

    if (liveUser.role !== 'admin' && liveUser.role !== 'manager') {
      return NextResponse.json(
        { success: false, message: 'Bạn không có quyền chỉnh sửa món ăn' },
        { status: 403 }
      );
    }

    const id = parseInt(params.id, 10);
    if (!id || isNaN(id) || id < 1) {
      return NextResponse.json({ success: false, message: 'ID sản phẩm không hợp lệ' }, { status: 400 });
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Dữ liệu JSON không hợp lệ' }, { status: 400 });
    }

    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, message: 'Dữ liệu cập nhật không hợp lệ' }, { status: 400 });
    }

    // Chuẩn hóa và kiểm tra từng trường dữ liệu được gửi lên để cập nhật từng phần
    const updateData: Partial<Product> = {};

    if (body.name !== undefined) {
      const cleanName = sanitizeText(body.name, 150);
      if (!cleanName) {
        return NextResponse.json({ success: false, message: 'Tên món ăn không được để trống' }, { status: 400 });
      }
      updateData.name = cleanName;
      if (body.slug === undefined) {
        updateData.slug = generateSlug(cleanName);
      }
    }

    if (body.slug !== undefined) {
      const cleanSlug = generateSlug(sanitizeText(body.slug, 150));
      if (!cleanSlug) {
        return NextResponse.json({ success: false, message: 'Slug món ăn không hợp lệ' }, { status: 400 });
      }
      updateData.slug = cleanSlug;
    }

    if (body.description !== undefined) {
      updateData.description = sanitizeText(body.description, 1000);
    }

    if (body.price !== undefined) {
      const p = Number(body.price);
      if (!Number.isFinite(p) || p < 0) {
        return NextResponse.json({ success: false, message: 'Giá món ăn phải là số >= 0' }, { status: 400 });
      }
      updateData.price = Math.round(p);
    }

    if (body.categoryId !== undefined) {
      const cId = Number(body.categoryId);
      if (!Number.isInteger(cId) || cId < 1) {
        return NextResponse.json({ success: false, message: 'Danh mục món ăn không hợp lệ' }, { status: 400 });
      }
      updateData.categoryId = cId;
    }

    if (body.prepTime !== undefined) {
      const pt = Number(body.prepTime);
      if (!Number.isInteger(pt) || pt < 1) {
        return NextResponse.json({ success: false, message: 'Thời gian chuẩn bị phải là số nguyên >= 1' }, { status: 400 });
      }
      updateData.prepTime = pt;
    }

    if (body.image !== undefined) {
      updateData.image = String(body.image || '').trim().slice(0, 500);
    }

    if (body.isAvailable !== undefined) {
      updateData.isAvailable = Boolean(body.isAvailable);
    }

    if (body.isFeatured !== undefined) {
      updateData.isFeatured = Boolean(body.isFeatured);
    }

    if (body.toppings !== undefined) {
      if (Array.isArray(body.toppings)) {
        updateData.toppings = body.toppings;
      } else if (typeof body.toppings === 'string') {
        try {
          const parsedTop = JSON.parse(body.toppings);
          if (!Array.isArray(parsedTop)) {
            return NextResponse.json({ success: false, message: 'Danh sách topping không hợp lệ' }, { status: 400 });
          }
          updateData.toppings = parsedTop;
        } catch {
          return NextResponse.json({ success: false, message: 'Định dạng JSON topping không hợp lệ' }, { status: 400 });
        }
      } else {
        return NextResponse.json({ success: false, message: 'Danh sách topping không hợp lệ' }, { status: 400 });
      }
    }

    if (body.branchId !== undefined) {
      if (body.branchId === null || body.branchId === '') {
        updateData.branchId = null;
      } else {
        const bId = Number(body.branchId);
        if (bId !== 1 && bId !== 2) {
          return NextResponse.json({ success: false, message: 'Cơ sở không hợp lệ (chỉ nhận null, 1 hoặc 2)' }, { status: 400 });
        }
        updateData.branchId = bId;
      }
    }

    // Kiểm tra quyền chi nhánh nếu người thực hiện là Manager
    if (liveUser.role === 'manager') {
      const managerBranch = liveUser.branchId || 1;
      const existing = await getProductById(id);
      if (!existing) {
        return NextResponse.json({ success: false, message: 'Không tìm thấy món ăn' }, { status: 404 });
      }
      if (existing.branchId !== null && existing.branchId !== undefined && existing.branchId !== managerBranch) {
        return NextResponse.json(
          { success: false, message: 'Món ăn này thuộc cơ sở khác, bạn không có quyền chỉnh sửa' },
          { status: 403 }
        );
      }
      // Khóa trường branchId để quản lý cơ sở không thể chuyển món ăn sang cơ sở khác
      updateData.branchId = existing.branchId ?? null;
    }

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json({ success: false, message: 'Không có trường dữ liệu hợp lệ để cập nhật' }, { status: 400 });
    }

    const success = await updateProduct(id, updateData);
    if (!success) {
      return NextResponse.json({ success: false, message: 'Không tìm thấy món ăn' }, { status: 404 });
    }

    await logAdminAction({
      adminId: liveUser.id,
      adminName: liveUser.fullName || liveUser.username,
      adminRole: liveUser.role,
      branchId: liveUser.branchId || null,
      action: 'UPDATE_PRODUCT',
      targetType: 'Product',
      targetId: String(id),
      details: `Cập nhật món #${id}${updateData.name ? ` (${updateData.name})` : ''}${updateData.price !== undefined ? ` - Giá: ${Number(updateData.price).toLocaleString('vi-VN')}đ` : ''}`,
    });

    return NextResponse.json({ success: true, message: 'Cập nhật món ăn thành công' });
  } catch (error: any) {
    console.error('Error updating product:', error);
    return mapProductSqlError(
      error,
      'Dữ liệu món ăn bị trùng lặp hoặc danh mục tham chiếu không hợp lệ',
      'Đã xảy ra lỗi khi cập nhật món ăn'
    );
  }
}

/**
 * DELETE /api/products/[id]
 * Xóa món ăn khỏi hệ thống (chỉ cho phép Tổng quản lý - Admin).
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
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

    if (liveUser.role !== 'admin') {
      return NextResponse.json(
        { success: false, message: 'Chỉ Tổng quản lý mới có quyền xóa món ăn' },
        { status: 403 }
      );
    }

    const id = parseInt(params.id, 10);
    if (!id || isNaN(id) || id < 1) {
      return NextResponse.json({ success: false, message: 'ID sản phẩm không hợp lệ' }, { status: 400 });
    }

    const success = await deleteProduct(id);
    if (!success) {
      return NextResponse.json({ success: false, message: 'Không tìm thấy món ăn' }, { status: 404 });
    }

    await logAdminAction({
      adminId: liveUser.id,
      adminName: liveUser.fullName || liveUser.username,
      adminRole: liveUser.role,
      branchId: null,
      action: 'DELETE_PRODUCT',
      targetType: 'Product',
      targetId: String(id),
      details: `Xóa món ăn #${id}`,
    });

    return NextResponse.json({ success: true, message: 'Đã xóa món ăn thành công' });
  } catch (error: any) {
    console.error('Error deleting product:', error);
    return mapProductSqlError(
      error,
      'Món ăn đang gắn với đơn hàng hoặc dữ liệu liên quan, không thể xóa trực tiếp (hãy tắt trạng thái bán thay vì xóa)',
      'Đã xảy ra lỗi khi xóa món ăn'
    );
  }
}
