/**
 * @fileoverview API Route quản lý danh mục món ăn (`/api/categories`) của hệ thống NooNee Food.
 * Hỗ trợ lấy toàn bộ danh mục công khai (`GET`) và tạo mới danh mục dành cho quản trị viên (`POST`).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getCategories, createCategory, ensureComboCategory } from '@/lib/db';
import { resolveLiveAdmin, AuthError } from '@/lib/auth';
import { generateSlug } from '@/lib/utils';

// Luôn xử lý động phía server khi có thay đổi danh mục từ trang quản trị
export const dynamic = 'force-dynamic';

/**
 * Lấy danh sách toàn bộ danh mục món ăn hiện có.
 * Tự động đảm bảo danh mục Combo mặc định tồn tại trước khi truy vấn và gắn header cache ngắn hạn.
 */
export async function GET() {
  try {
    // Đảm bảo danh mục Combo luôn được khởi tạo sẵn trong cơ sở dữ liệu
    await ensureComboCategory();
    const categories = await getCategories();
    return NextResponse.json(
      { success: true, data: categories },
      {
        headers: {
          // Cho phép CDN/edge cache trong 60 giây và phục vụ bản cũ tối đa 120 giây trong lúc làm mới
          'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
        },
      }
    );
  } catch (error: any) {
    console.error('Error fetching categories:', error);
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi khi tải danh mục' }, { status: 500 });
  }
}

/**
 * Tạo mới một danh mục món ăn (chỉ dành cho quản trị viên đã xác thực).
 * Đầu vào JSON: `{ name, slug?, description?, icon? }`.
 */
export async function POST(request: NextRequest) {
  try {
    // Kiểm tra quyền quản trị viên còn hiệu lực từ phiên đăng nhập
    try {
      await resolveLiveAdmin(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    const body = await request.json();
    // Kiểm tra tên danh mục bắt buộc
    if (!body.name || !String(body.name).trim()) {
      return NextResponse.json({ success: false, message: 'Tên danh mục không được để trống' }, { status: 400 });
    }

    // Tự động sinh slug URL thân thiện nếu quản trị viên không nhập thủ công
    const slug = body.slug || generateSlug(body.name);
    const newCat = await createCategory({
      name: String(body.name).trim(),
      slug,
      description: body.description ? String(body.description).trim() : '',
      icon: body.icon || 'Utensils',
    });

    return NextResponse.json({ success: true, data: newCat }, { status: 201 });
  } catch (error: any) {
    console.error('Error creating category:', error);
    return NextResponse.json({ success: false, message: 'Đã xảy ra lỗi khi tạo danh mục mới' }, { status: 500 });
  }
}
