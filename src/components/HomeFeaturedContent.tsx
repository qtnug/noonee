'use client';

/**
 * Component hiển thị phần nội dung nổi bật trên trang chủ NooNee Food (HomeFeaturedContent).
 * Kết hợp thanh trượt banner món bán chạy và lưới sản phẩm được gợi ý theo cơ sở hiện tại
 * cũng như chủ đề thời tiết (mặc định, mưa, nắng nóng, se lạnh...).
 */

import React, { useMemo } from 'react';
import Link from 'next/link';
import { CiCircleChevRight } from 'react-icons/ci';
import { Product } from '@/types';
import { useBranch } from '@/context/BranchContext';
import { useWeatherTheme } from '@/context/WeatherThemeContext';
import {
  LockedThemeId,
  pickWeatherRecommendedProducts,
  THEME_META,
} from '@/lib/weatherTheme';
import BannerSlider from '@/components/BannerSlider';
import ProductCard from '@/components/ProductCard';
import ScrollReveal from '@/components/ScrollReveal';

/**
 * Hiển thị banner món bán chạy và lưới sản phẩm nổi bật/gợi ý theo thời tiết tại trang chủ.
 * @param allProducts Toàn bộ danh sách sản phẩm lấy từ máy chủ.
 * @param forcedTheme Chủ đề thời tiết ép buộc (dùng cho trang xem trước hoặc kiểm thử giao diện).
 */
export default function HomeFeaturedContent({
  allProducts,
  forcedTheme,
}: {
  allProducts: Product[];
  forcedTheme?: LockedThemeId;
}) {
  const { currentBranch } = useBranch();
  const { theme } = useWeatherTheme();
  // Ưu tiên dùng chủ đề ép buộc nếu được truyền vào, ngược lại dùng chủ đề từ context thời tiết
  const effectiveTheme = forcedTheme ?? theme;
  const meta = THEME_META[effectiveTheme];

  // Lấy tối đa 8 món bán chạy nhất thuộc chi nhánh hiện tại để hiển thị ở BannerSlider và trạng thái mặc định
  const branchBestSellers = useMemo(
    () => pickWeatherRecommendedProducts(allProducts, 'default', currentBranch.id, 8),
    [allProducts, currentBranch.id]
  );

  // Danh sách món hiển thị: nếu là chủ đề mặc định thì dùng top bán chạy, ngược lại lọc gợi ý theo thời tiết
  const displayedProducts = useMemo(() => {
    if (effectiveTheme === 'default') return branchBestSellers;
    return pickWeatherRecommendedProducts(allProducts, effectiveTheme, currentBranch.id, 8);
  }, [allProducts, branchBestSellers, effectiveTheme, currentBranch.id]);

  const isDefault = effectiveTheme === 'default';

  return (
    <>
      {/* Khối Banner trượt giới thiệu các món bán chạy theo cơ sở */}
      <ScrollReveal animation="fade-up" duration={800} threshold={0.05}>
        <BannerSlider bestSellers={branchBestSellers} />
      </ScrollReveal>

      {/* Khu vực lưới món ăn nổi bật / gợi ý theo thời tiết */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
        <ScrollReveal animation="fade-up" duration={600}>
          <div className="weather-divider flex items-center justify-between gap-4 mb-8 pb-3 border-b border-[#dddddd]">
            <div className="space-y-1">
              <h2 className="weather-heading text-2xl sm:text-3xl font-extrabold text-[#0f172a] flex items-center gap-2">
                {meta.icon && <span aria-hidden="true">{meta.icon}</span>}
                <span>{meta.sectionTitle}</span>
              </h2>
              <p className="weather-muted text-xs sm:text-sm text-[#677992]">
                {meta.sectionSubtitle} {currentBranch.shortName}
              </p>
            </div>
            <Link
              href={isDefault ? '/best-seller' : '/menu'}
              className="text-[14px] font-bold text-[#A30029] hover:underline flex items-center gap-1 transition shrink-0"
            >
              <span>{isDefault ? 'Xem BXH bán chạy' : 'Xem toàn bộ thực đơn'}</span>
              <CiCircleChevRight className="w-5 h-5" />
            </Link>
          </div>
        </ScrollReveal>

        {/* Trạng thái rỗng khi chi nhánh chưa có dữ liệu món bán chạy hoặc món phù hợp thời tiết */}
        {displayedProducts.length === 0 ? (
          <div className="weather-card bg-white rounded-2xl border border-[#e6dcd2] p-10 text-center text-[#677992] text-sm">
            {isDefault
              ? 'Chưa có dữ liệu lượt mua thực tế cho cơ sở này.'
              : 'Chưa có món ăn phù hợp đang phục vụ tại cơ sở này.'}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6">
            {displayedProducts.map((product, index) => (
              <ScrollReveal
                key={`${effectiveTheme}-${product.id}`}
                animation="fade-up"
                delay={(index % 4) * 80}
                duration={550}
              >
                <ProductCard
                  product={product}
                  badgeText={
                    isDefault
                      ? index === 0
                        ? '🔥 Bán chạy #1'
                        : 'Nổi bật'
                      : meta.cardBadge
                  }
                />
              </ScrollReveal>
            ))}
          </div>
        )}

        {/* Nút điều hướng tới trang thực đơn đầy đủ */}
        <ScrollReveal animation="zoom-in" delay={120} duration={600} className="mt-10 text-center">
          <Link
            href="/menu"
            className="weather-secondary-btn inline-flex items-center gap-2 bg-white hover:bg-neutral-50 text-[#A30029] font-bold text-sm sm:text-base px-7 py-3.5 rounded-xl border border-[#A30029]/30 hover:border-[#A30029] shadow-xs transition duration-200 hover:scale-[1.02] active:scale-[0.98]"
          >
            <span>Khám phá toàn bộ thực đơn</span>
            <CiCircleChevRight className="w-5 h-5" />
          </Link>
        </ScrollReveal>
      </section>
    </>
  );
}
