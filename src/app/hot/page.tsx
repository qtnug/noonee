/**
 * Trang chủ đề "Món Hot" (/hot) của NooNee Food.
 * Đây là Server Component tải danh sách sản phẩm mới nhất từ cơ sở dữ liệu
 * (không cache với revalidate = 0) và truyền vào HomePageView ở chế độ giao diện "hot".
 */
import React from 'react';
import { getProducts } from '@/lib/db';
import HomePageView from '@/components/HomePageView';
import { Product } from '@/types';

/** Tắt cache tĩnh (ISR) để luôn lấy dữ liệu thực đơn mới nhất từ SQL Server mỗi lần truy cập. */
export const revalidate = 0;

/**
 * Component trang /hot: truy vấn toàn bộ sản phẩm phía server và hiển thị giao diện trang chủ theo chủ đề "hot".
 * Nếu truy vấn lỗi, fallback về mảng rỗng để tránh làm sập trang.
 */
export default async function HotThemePage() {
  let allProducts: Product[] = [];
  try {
    allProducts = await getProducts();
  } catch (e) {
    console.error('Error loading products for /hot theme:', e);
  }

  return <HomePageView allProducts={allProducts} forcedTheme="hot" />;
}
