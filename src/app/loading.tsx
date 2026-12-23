/**
 * Giao diện Loading toàn cục (Suspense fallback) của Next.js App Router cho NooNee Food.
 * Tự động hiển thị hoạt ảnh tải trang toàn màn hình trong lúc chuyển route hoặc chờ Server Component tải dữ liệu.
 */

import HypotrochoidLoader from '@/components/HypotrochoidLoader';

/**
 * Component Loading mặc định của tuyến trang gốc.
 */
export default function Loading() {
  return (
    <HypotrochoidLoader
      fullScreen
      size={140}
      label="Đang tải..."
    />
  );
}
