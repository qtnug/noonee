import React from 'react';
import { getProducts } from '@/lib/db';
import HomePageView from '@/components/HomePageView';
import { Product } from '@/types';

/**
 * Trang chủ theo chủ đề mùa lạnh (/cold) của NooNee Food.
 * Server Component tải toàn bộ danh sách sản phẩm từ CSDL SQL Server
 * và hiển thị qua `HomePageView` với giao diện mùa lạnh được ép cố định.
 */

// Tắt cache tĩnh để luôn truy vấn danh sách món ăn mới nhất từ cơ sở dữ liệu
export const revalidate = 0;

/**
 * Component trang chủ giao diện lạnh (/cold).
 * Lấy danh sách sản phẩm và fallback về mảng rỗng nếu truy vấn CSDL gặp lỗi.
 */
export default async function ColdThemePage() {
  let allProducts: Product[] = [];
  try {
    // Truy vấn toàn bộ thực đơn từ SQL Server
    allProducts = await getProducts();
  } catch (e) {
    console.error('Error loading products for /cold theme:', e);
  }

  // Truyền forcedTheme="cold" để khóa giao diện mùa lạnh bất kể cấu hình thời tiết
  return <HomePageView allProducts={allProducts} forcedTheme="cold" />;
}
