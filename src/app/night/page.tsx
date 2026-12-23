/**
 * Trang chủ giao diện ban đêm (`/night`) của NooNee Food.
 * Chức năng:
 * - Render phía server (`Server Component`) để lấy danh sách món ăn mới nhất từ SQL Server.
 * - Truyền dữ liệu sang `HomePageView` với `forcedTheme="night"` để ép hiển thị chủ đề đêm.
 */

import React from 'react';
import { getProducts } from '@/lib/db';
import HomePageView from '@/components/HomePageView';
import { Product } from '@/types';

// Tắt cache tĩnh để luôn truy vấn dữ liệu món ăn mới nhất cho mỗi lượt truy cập
export const revalidate = 0;

/**
 * Component trang `/night`: tải danh sách sản phẩm từ CSDL và hiển thị giao diện chủ đề đêm.
 */
export default async function NightThemePage() {
  let allProducts: Product[] = [];
  try {
    allProducts = await getProducts();
  } catch (e) {
    console.error('Error loading products for /night theme:', e);
  }

  return <HomePageView allProducts={allProducts} forcedTheme="night" />;
}
