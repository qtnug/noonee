/**
 * API Route nhập hàng loạt món ăn từ dữ liệu bảng tính/Excel (`POST /api/admin/products/import`).
 * Thuộc tính năng Quản lý Thực đơn của NooNee Food: chỉ dành cho Tổng quản lý (Admin) để kiểm tra hợp lệ,
 * ánh xạ danh mục và lưu từng món ăn mới vào cơ sở dữ liệu SQL Server.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createProduct, getCategories } from '@/lib/db';
import { resolveLiveAdmin, AuthError } from '@/lib/auth';
import { generateSlug } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * Xử lý danh sách món ăn gửi lên từ tệp Excel/CSV, kiểm tra từng dòng và ghi nhận lỗi chi tiết theo số dòng.
 */
export async function POST(request: NextRequest) {
  try {
    // Chỉ Admin mới được phép nhập thực đơn hàng loạt
    try {
      await resolveLiveAdmin(request);
    } catch (authErr) {
      if (authErr instanceof AuthError) {
        return NextResponse.json({ success: false, message: authErr.message }, { status: authErr.status });
      }
      throw authErr;
    }

    const body = await request.json();
    const items = body.products;

    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { success: false, message: 'Danh sách sản phẩm trống hoặc không đúng định dạng' },
        { status: 400 }
      );
    }

    // Tạo bảng tra cứu nhanh danh mục theo tên (chữ thường) và theo ID để ánh xạ dữ liệu import
    const categories = await getCategories();
    const catMapByName = new Map<string, number>();
    const catMapById = new Map<number, number>();

    categories.forEach((c) => {
      catMapByName.set(c.name.trim().toLowerCase(), c.id);
      catMapById.set(c.id, c.id);
    });

    const defaultCatId = categories[0]?.id || 1;
    let insertedCount = 0;
    const errors: string[] = [];

    // Duyệt từng dòng dữ liệu món ăn (chỉ số dòng Excel bắt đầu từ 2 do dòng 1 là tiêu đề cột)
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const rowNum = i + 2; // Độ lệch số dòng trong Excel (bỏ qua dòng tiêu đề)

      const name = String(item.name || item['Tên món'] || item['Tên món ăn'] || '').trim();
      if (!name) {
        errors.push(`Dòng ${rowNum}: Thiếu tên món ăn`);
        continue;
      }

      const rawPrice = item.price ?? item['Đơn giá'] ?? item['Giá bán'] ?? item['Giá'];
      const price = Math.max(0, Number(rawPrice) || 0);
      if (price <= 0) {
        errors.push(`Dòng ${rowNum} (${name}): Giá bán không hợp lệ`);
        continue;
      }

      // Xác định ID danh mục từ categoryId hoặc categoryName (hỗ trợ cả tên tiếng Việt và ID dạng chuỗi)
      let categoryId = defaultCatId;
      const rawCat = item.categoryId ?? item.categoryName ?? item['Danh mục'] ?? item['Tên danh mục'];

      if (typeof rawCat === 'number' && catMapById.has(rawCat)) {
        categoryId = rawCat;
      } else if (rawCat) {
        const catStr = String(rawCat).trim().toLowerCase();
        if (catMapByName.has(catStr)) {
          categoryId = catMapByName.get(catStr)!;
        } else {
          // Kiểm tra xem giá trị nhập vào có phải ID danh mục dạng chuỗi số hay không
          const parsedId = parseInt(catStr);
          if (!isNaN(parsedId) && catMapById.has(parsedId)) {
            categoryId = parsedId;
          }
        }
      }

      // Chuẩn hóa các trường tùy chọn (mô tả, ảnh mặc định, trạng thái còn hàng, nổi bật, thời gian chuẩn bị, slug)
      const description = String(item.description ?? item['Mô tả'] ?? '').trim();
      const image = String(
        item.image ??
          item['Link ảnh'] ??
          item['Ảnh'] ??
          'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80'
      ).trim();

      const isAvailable =
        item.isAvailable !== undefined
          ? Boolean(item.isAvailable)
          : item['Còn hàng'] !== undefined
          ? String(item['Còn hàng']).toLowerCase() === 'có' ||
            String(item['Còn hàng']).toLowerCase() === 'true' ||
            String(item['Còn hàng']) === '1'
          : true;

      const isFeatured =
        item.isFeatured !== undefined
          ? Boolean(item.isFeatured)
          : item['Nổi bật'] !== undefined
          ? String(item['Nổi bật']).toLowerCase() === 'có' ||
            String(item['Nổi bật']).toLowerCase() === 'true' ||
            String(item['Nổi bật']) === '1'
          : false;

      const prepTime = Number(item.prepTime ?? item['Thời gian chế biến'] ?? item['Thời gian làm'] ?? 15) || 15;
      const slug = item.slug || generateSlug(name) + '-' + Date.now().toString().slice(-4);

      try {
        await createProduct({
          name,
          slug,
          categoryId,
          price,
          description,
          image,
          isAvailable,
          isFeatured,
          rating: 5.0,
          prepTime,
          toppings: [],
        });
        insertedCount++;
      } catch (err: any) {
        errors.push(`Dòng ${rowNum} (${name}): ${err.message || 'Lỗi lưu dữ liệu'}`);
      }
    }

    return NextResponse.json({
      success: true,
      count: insertedCount,
      total: items.length,
      errors: errors.length > 0 ? errors : undefined,
      message: `Đã nhập thành công ${insertedCount}/${items.length} món ăn vào thực đơn`,
    });
  } catch (error: any) {
    console.error('Error importing products:', error);
    return NextResponse.json(
      { success: false, message: 'Đã xảy ra lỗi khi nhập danh sách sản phẩm' },
      { status: 500 }
    );
  }
}
