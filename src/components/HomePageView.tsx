'use client';

/**
 * Component giao diện trang chủ hoàn chỉnh của NooNee Food (HomePageView).
 * Bao gồm phần Hero giới thiệu thương hiệu (thích ứng thông điệp theo chủ đề thời tiết),
 * cụm ảnh món ăn trang trí trên desktop, các cam kết nhanh trên mobile,
 * và phần nội dung nổi bật/bán chạy bên dưới (`HomeFeaturedContent`).
 */

import React from 'react';
import Link from 'next/link';
import { Product } from '@/types';
import { useWeatherTheme } from '@/context/WeatherThemeContext';
import { getThemeHeroTagline, LockedThemeId, THEME_META } from '@/lib/weatherTheme';
import HeroFoodCollage from '@/components/HeroFoodCollage';
import ScrollReveal from '@/components/ScrollReveal';
import HomeFeaturedContent from '@/components/HomeFeaturedContent';

/**
 * Render toàn bộ giao diện trang chủ.
 * @param allProducts Danh sách toàn bộ món ăn từ cơ sở dữ liệu.
 * @param forcedTheme Chủ đề thời tiết ép buộc (nếu đang ở chế độ xem trước chủ đề).
 */
export default function HomePageView({
  allProducts,
  forcedTheme,
}: {
  allProducts: Product[];
  forcedTheme?: LockedThemeId;
}) {
  const { theme, weather, isLocked } = useWeatherTheme();
  // Xác định chủ đề áp dụng thực tế và trạng thái khóa nhiệt độ khi dùng theme ép buộc
  const effectiveTheme = forcedTheme ?? theme;
  const meta = THEME_META[effectiveTheme];
  const locked = Boolean(forcedTheme) || isLocked;
  // Khi chủ đề đang bị khóa, không hiển thị nhiệt độ thời tiết thực tế trong tagline
  const heroTagline = getThemeHeroTagline(effectiveTheme, locked ? null : weather?.temperature);

  return (
    <div className="weather-surface bg-[#FFFAF0] min-h-screen relative overflow-x-hidden">
      {/* 1. KHU VỰC HERO TRANG CHỦ */}
      <section className="weather-hero relative overflow-hidden bg-[#FFFAF0] py-8 sm:py-12 lg:py-0 lg:h-[calc(100vh-64px)] lg:min-h-[600px] lg:max-h-[1080px] flex flex-col justify-start pt-6 sm:pt-10 lg:pt-10 xl:pt-12 2xl:pt-14">
        {/* Cụm ảnh món ăn ghép nền (chỉ hiển thị từ kích thước màn hình lg trở lên) */}
        <div className="hidden lg:block absolute inset-0 pointer-events-none">
          <HeroFoodCollage />
        </div>

        {/* Khối nội dung tiêu đề, mô tả theo thời tiết và nút điều hướng chính */}
        <div className="max-w-[1800px] mx-auto px-6 sm:px-10 lg:px-16 xl:px-20 2xl:px-[127px] w-full relative z-20">
          <ScrollReveal animation="fade-up" duration={700}>
            <div className="max-w-xl lg:max-w-3xl xl:max-w-4xl">
              {/* Tagline gợi ý theo thời tiết khi không ở chủ đề mặc định */}
              {effectiveTheme !== 'default' && (
                <p className="weather-muted text-sm sm:text-[15px] font-semibold text-[#475569] mb-2 sm:mb-3">
                  <span aria-hidden="true" className="mr-1.5">{meta.icon}</span>
                  <span>{heroTagline}</span>
                </p>
              )}

              <h1 className="weather-heading font-sans text-3xl sm:text-4xl md:text-5xl lg:text-[44px] xl:text-[52px] 2xl:text-[60px] font-extrabold tracking-tight text-[#0f172a] leading-[1.18] sm:leading-[1.12]">
                <span className="block sm:whitespace-nowrap">Thưởng thức món ngon</span>
                <span className="block sm:whitespace-nowrap mt-1 sm:mt-1.5">
                  <span className="text-[#A30029]">chuẩn vị</span> &amp; giao tận nơi
                </span>
              </h1>

              <div className="weather-muted mt-3 sm:mt-4 xl:mt-5 text-[15px] sm:text-[16px] xl:text-[17px] text-[#677992] font-normal leading-[1.6] space-y-0.5">
                <p>{meta.heroSubtitle}</p>
                <p>Đặt món dễ dàng, luôn nóng hổi.</p>
              </div>

              <div className="mt-5 sm:mt-6 xl:mt-7 flex flex-col sm:flex-row items-stretch sm:items-center gap-3 sm:gap-4">
                <Link
                  href="/menu"
                  className="btn-shine inline-flex items-center justify-center bg-[#A30029] hover:bg-[#850021] active:bg-[#6e001b] text-white font-bold text-[15px] sm:text-[16px] px-7 sm:px-8 py-3 sm:py-3.5 rounded-xl shadow-md shadow-red-500/20 transition duration-200 hover:scale-[1.02] active:scale-[0.98] text-center"
                >
                  Khám phá thực đơn
                </Link>
                <Link
                  href="/orders"
                  className="weather-secondary-btn inline-flex items-center justify-center bg-white hover:bg-neutral-50 active:bg-neutral-100 text-[#0f172a] hover:text-[#A30029] font-bold text-[15px] sm:text-[16px] px-7 sm:px-8 py-3 sm:py-3.5 rounded-xl border border-[#dddddd] hover:border-[#cccccc] shadow-xs transition duration-200 hover:scale-[1.02] active:scale-[0.98] text-center"
                >
                  Tra cứu đơn hàng
                </Link>
              </div>
            </div>
          </ScrollReveal>

          {/* Khối điểm nhấn dịch vụ nhanh trên thiết bị di động (chỉ hiển thị dưới breakpoint lg) */}
          <ScrollReveal animation="fade-up" delay={150} duration={650}>
            <div className="weather-divider mt-7 pt-6 border-t border-[#eedfd0]/80 lg:hidden">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#A30029] mb-3">
                Cam kết từ NooNee Food
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="weather-card bg-white/85 backdrop-blur-xs border border-[#eedfd0] rounded-xl p-3 shadow-xs">
                  <span className="text-base block mb-0.5">⚡</span>
                  <p className="weather-heading text-xs font-bold text-[#0f172a]">Giao siêu tốc 30p</p>
                  <p className="weather-muted text-[11px] text-[#677992]">Đồ ăn luôn nóng hổi</p>
                </div>
                <div className="weather-card bg-white/85 backdrop-blur-xs border border-[#eedfd0] rounded-xl p-3 shadow-xs">
                  <span className="text-base block mb-0.5">🚚</span>
                  <p className="weather-heading text-xs font-bold text-[#0f172a]">Freeship từ 120k</p>
                  <p className="weather-muted text-[11px] text-[#677992]">Tiết kiệm mọi đơn hàng</p>
                </div>
                <div className="weather-card bg-white/85 backdrop-blur-xs border border-[#eedfd0] rounded-xl p-3 shadow-xs">
                  <span className="text-base block mb-0.5">🍜</span>
                  <p className="weather-heading text-xs font-bold text-[#0f172a]">Tươi ngon chuẩn vị</p>
                  <p className="weather-muted text-[11px] text-[#677992]">Chế biến trong ngày</p>
                </div>
                <div className="weather-card bg-white/85 backdrop-blur-xs border border-[#eedfd0] rounded-xl p-3 shadow-xs">
                  <span className="text-base block mb-0.5">👥</span>
                  <p className="weather-heading text-xs font-bold text-[#0f172a]">Đặt nhóm tiện lợi</p>
                  <p className="weather-muted text-[11px] text-[#677992]">Gom 1 đơn, dễ chia tiền</p>
                </div>
              </div>
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* 2. BANNER BÁN CHẠY & DANH SÁCH MÓN NỔI BẬT / GỢI Ý THEO THỜI TIẾT */}
      <HomeFeaturedContent allProducts={allProducts} forcedTheme={forcedTheme} />
    </div>
  );
}
