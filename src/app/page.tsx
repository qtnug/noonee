/**
 * Trang chủ (/) của hệ thống đặt món trực tuyến NooNee Food.
 * Đây là Server Component chịu trách nhiệm truy vấn toàn bộ danh sách món ăn từ SQL Server
 * và truyền dữ liệu xuống component giao diện phía Client (HomePageView).
 */

import React from 'react';
import { getProducts } from '@/lib/db';
import HomePageView from '@/components/HomePageView';
import { Product } from '@/types';

export const revalidate = 0; // Render động (SSR) theo từng request để luôn cập nhật thực đơn và trạng thái còn món mới nhất

/**
 * Component trang chủ bất đồng bộ, lấy danh sách sản phẩm từ CSDL kèm fallback mảng rỗng khi lỗi.
 */
export default async function HomePage() {
  let allProducts: Product[] = [];
  try {
    // Truy vấn danh sách món ăn đang kinh doanh từ SQL Server
    allProducts = await getProducts();
  } catch (e) {
    // Fallback an toàn: ghi log lỗi và vẫn render giao diện với mảng rỗng để tránh sập trang chủ
    console.error('Error loading products for homepage:', e);
  }

  return <HomePageView allProducts={allProducts} />;
}
