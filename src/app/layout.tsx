/**
 * Layout gốc (Root Layout) của toàn bộ ứng dụng NooNee Food (Next.js App Router).
 * Tệp này khởi tạo:
 * - Bộ font cục bộ (Friem & Plus Jakarta Sans).
 * - Metadata SEO mặc định cho toàn website.
 * - Cây Context Provider toàn cục (Xác thực, Chi nhánh, Giao diện thời tiết, Thông báo Toast, Yêu thích, Giỏ hàng).
 * - Khung giao diện dùng chung (Navbar, dải khuyến mãi, nội dung chính, Footer, ngăn kéo giỏ hàng, thanh điều hướng mobile, Chatbot AI và bẫy Honeypot).
 */

import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import Navbar from '@/components/Navbar';
import NavbarPromoMarquee from '@/components/NavbarPromoMarquee';
import Footer from '@/components/Footer';
import CartDrawer from '@/components/CartDrawer';
import MobileBottomNav from '@/components/MobileBottomNav';
import AIChatBot from '@/components/AIChatBot';
import HoneypotTrap from '@/components/HoneypotTrap';
import { CartProvider } from '@/context/CartContext';
import { AuthProvider } from '@/context/AuthContext';
import { FavoritesProvider } from '@/context/FavoritesContext';
import { ToastProvider } from '@/context/ToastContext';
import { BranchProvider } from '@/context/BranchContext';
import { WeatherThemeProvider } from '@/context/WeatherThemeContext';

// Tải font chữ thương hiệu Friem từ thư mục public/fonts
const friemFont = localFont({
  src: '../../public/fonts/Friem-Regular.ttf',
  variable: '--font-friem',
  display: 'swap',
});

// Tải bộ font chính Plus Jakarta Sans với các độ đậm 400, 600, 700
const plusJakartaSans = localFont({
  src: [
    {
      path: '../../public/fonts/PlusJakartaSans-Regular.ttf',
      weight: '400',
      style: 'normal',
    },
    {
      path: '../../public/fonts/PlusJakartaSans-SemiBold.ttf',
      weight: '600',
      style: 'normal',
    },
    {
      path: '../../public/fonts/PlusJakartaSans-Bold.ttf',
      weight: '700',
      style: 'normal',
    },
  ],
  variable: '--font-sans',
  display: 'swap',
});

// Metadata SEO mặc định của website NooNee Food
export const metadata: Metadata = {
  title: 'NooNee Food - Quán Ăn Online Chuẩn Vị & Đặt Món Nhanh',
  description: 'Website đặt món ăn trực tuyến NooNee Food, thực đơn tươi ngon mỗi ngày, giao hàng nhanh chóng và thanh toán tiện lợi.',
};

/**
 * Component RootLayout bao bọc toàn bộ các trang con trong ứng dụng.
 * @param children Nội dung trang hiện tại được Next.js truyền vào.
 */
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="vi" className={`${plusJakartaSans.variable} ${friemFont.variable} font-sans`}>
      <body className="flex flex-col min-h-screen pb-14 md:pb-0 font-sans bg-[#FFFAF0] text-[#0f172a]">
        {/* Chuỗi Provider lồng nhau cung cấp trạng thái dùng chung cho toàn ứng dụng */}
        <AuthProvider>
          <BranchProvider>
            <WeatherThemeProvider>
              <ToastProvider>
                <FavoritesProvider>
                  <CartProvider>
                    {/* Thanh điều hướng và dải thông báo khuyến mãi chạy ngang */}
                    <Navbar />
                    <NavbarPromoMarquee />
                    {/* Vùng hiển thị nội dung chính của từng tuyến trang */}
                    <main className="flex-1">{children}</main>
                    {/* Chân trang và các tiện ích nổi toàn cục */}
                    <Footer />
                    <CartDrawer />
                    <MobileBottomNav />
                    <AIChatBot />
                    {/* Bẫy bảo mật ẩn nhằm phát hiện và chặn bot quét tự động */}
                    <HoneypotTrap />
                  </CartProvider>
                </FavoritesProvider>
              </ToastProvider>
            </WeatherThemeProvider>
          </BranchProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
