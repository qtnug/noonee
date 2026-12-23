/**
 * Trang chủ chủ đề Ngày Mưa (RainThemePage).
 * Thuộc tính năng: Giao diện trang chủ theo chủ đề thời tiết (/rain) của NooNee Food.
 * Tải danh sách món ăn từ cơ sở dữ liệu và ép giao diện `HomePageView` hiển thị ở chế độ `rain`.
 */

import React from 'react';
import { getProducts } from '@/lib/db';
import HomePageView from '@/components/HomePageView';
import { Product } from '@/types';

// Tắt cache tĩnh để luôn cập nhật danh sách món ăn mới nhất từ SQL Server
export const revalidate = 0;

/**
 * Component Server tải danh sách sản phẩm và hiển thị trang chủ với chủ đề ngày mưa.
 * Nếu truy vấn DB lỗi, sử dụng mảng rỗng làm fallback để trang không bị crash.
 */
export default async function RainThemePage() {
  let allProducts: Product[] = [];
  try {
    allProducts = await getProducts();
  } catch (e) {
    console.error('Error loading products for /rain theme:', e);
  }

  return <HomePageView allProducts={allProducts} forcedTheme="rain" />;
}
