'use client';

/**
 * Component thanh điều hướng cố định dưới đáy màn hình cho thiết bị di động (MobileBottomNav).
 * Hiển thị 5 lối tắt chính trên mobile (Trang chủ, Thực đơn, Đơn nhóm -10%, Đơn hàng và Giỏ hàng)
 * kèm hiệu ứng rung/nảy số lượng khi giỏ hàng thay đổi.
 */

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  CiHome,
  CiForkAndKnife,
  CiUser,
  CiShoppingBasket,
  CiReceipt,
} from 'react-icons/ci';
import { useCart } from '@/context/CartContext';

/**
 * Thanh điều hướng dưới cùng chỉ hiển thị ở kích thước màn hình nhỏ (< md).
 * Tự động ẩn tại khu vực quản trị (/admin) và trang gọi món QR tại bàn (/dine-in).
 */
export default function MobileBottomNav() {
  const pathname = usePathname();
  const { totalItems, setIsCartOpen } = useCart();
  const [isCartBumping, setIsCartBumping] = useState(false);

  // Kích hoạt hiệu ứng phóng to nhẹ biểu tượng giỏ hàng mỗi khi tổng số món thay đổi (> 0)
  useEffect(() => {
    if (totalItems > 0) {
      setIsCartBumping(true);
      const timer = setTimeout(() => setIsCartBumping(false), 500);
      return () => clearTimeout(timer);
    }
  }, [totalItems]);

  // Ẩn thanh điều hướng dưới đáy trên trang quản trị và trang gọi món tại bàn bằng QR
  if (pathname.startsWith('/admin') || pathname.startsWith('/dine-in')) {
    return null;
  }

  // Cấu hình 4 tab điều hướng trang chính
  const navItems = [
    {
      name: 'Trang chủ',
      href: '/',
      icon: CiHome,
      isActive: pathname === '/',
    },
    {
      name: 'Thực đơn',
      href: '/menu',
      icon: CiForkAndKnife,
      isActive: pathname.startsWith('/menu'),
    },
    {
      name: 'Đơn nhóm',
      href: '/group',
      icon: CiUser,
      badge: '-10%',
      isActive: pathname.startsWith('/group'),
    },
    {
      name: 'Đơn hàng',
      href: '/orders',
      icon: CiReceipt,
      isActive: pathname.startsWith('/orders'),
    },
  ];

  return (
    <div className="weather-bottom-nav md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#dddddd] shadow-[0_-4px_16px_rgba(0,0,0,0.06)] pb-safe">
      <div className="grid grid-cols-5 h-14 items-center px-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.name}
              href={item.href}
              className={`flex flex-col items-center justify-center h-full relative transition-colors ${item.isActive ? 'text-[#A30029]' : 'text-[#6b7280] hover:text-[#181d26]'
                }`}
            >
              <div className="relative">
                <Icon className={`w-5 h-5 ${item.isActive ? 'stroke-[2.5]' : 'stroke-[1.75]'}`} />
                {item.badge && (
                  <span className="absolute -top-2 -right-4 text-[8px] font-extrabold px-1 py-[1px] bg-[#A30029] text-white rounded-full leading-tight animate-pulse">
                    {item.badge}
                  </span>
                )}
              </div>
              <span className={`text-[10px] mt-0.5 font-medium leading-none ${item.isActive ? 'font-bold' : ''}`}>
                {item.name}
              </span>
            </Link>
          );
        })}

        {/* Tab thứ 5: Nút mở ngăn kéo giỏ hàng kèm huy hiệu đếm số lượng món */}
        <button
          type="button"
          onClick={() => setIsCartOpen(true)}
          className={`flex flex-col items-center justify-center h-full relative transition-all cursor-pointer ${isCartBumping ? 'text-[#A30029] scale-110' : 'text-[#6b7280] hover:text-[#A30029]'
            }`}
        >
          <div className="relative">
            <CiShoppingBasket className="w-6 h-6 stroke-1" />
            {totalItems > 0 && (
              <span className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 text-[9px] font-extrabold bg-[#A30029] text-white rounded-full flex items-center justify-center leading-none transition-transform ${isCartBumping ? 'scale-125' : ''}`}>
                {totalItems}
              </span>
            )}
          </div>
          <span className="text-[10px] mt-0.5 font-medium leading-none">
            Giỏ hàng
          </span>
        </button>
      </div>
    </div>
  );
}
