import { NextRequest, NextResponse } from 'next/server';
import { updateCategory, deleteCategory, isDatabaseError } from '@/lib/db';
import { resolveLiveAdmin, AuthError } from '@/lib/auth';
import { sanitizeText } from '@/lib/security';
import { generateSlug } from '@/lib/utils';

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

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    try {
      await resolveLiveAdmin(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    const id = parseInt(params.id, 10);
    if (!id || isNaN(id) || id < 1) {
      return NextResponse.json({ success: false, message: 'ID danh mục không hợp lệ' }, { status: 400 });
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Dữ liệu JSON không hợp lệ' }, { status: 400 });
    }

    if (body?.name !== undefined && !sanitizeText(body.name, 100)) {
      return NextResponse.json({ success: false, message: 'Tên danh mục không được để trống' }, { status: 400 });
    }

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

    if (Object.keys(payload).length === 0) {
      return NextResponse.json({ success: false, message: 'Không có trường dữ liệu hợp lệ để cập nhật' }, { status: 400 });
    }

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

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    try {
      await resolveLiveAdmin(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    const id = parseInt(params.id, 10);
    if (!id || isNaN(id) || id < 1) {
      return NextResponse.json({ success: false, message: 'ID danh mục không hợp lệ' }, { status: 400 });
    }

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
