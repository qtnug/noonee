'use client';

/**
 * Component nút Yêu thích (FavoriteButton) của NooNee Food.
 * Cho phép khách hàng đánh dấu hoặc bỏ yêu thích một món ăn bất kỳ
 * và đồng bộ trạng thái qua `FavoritesContext`.
 */

import React from 'react';
import {
  CiHeart as Heart,
} from 'react-icons/ci';
import { useFavorites } from '@/context/FavoritesContext';

/**
 * Thuộc tính đầu vào cho component FavoriteButton.
 */
interface FavoriteButtonProps {
  /** ID sản phẩm cần theo dõi và chuyển đổi trạng thái yêu thích. */
  productId: number;
  /** Lớp CSS tùy chỉnh bổ sung cho nút bấm. */
  className?: string;
  /** Kích thước biểu tượng trái tim: nhỏ ('sm'), vừa ('md') hoặc lớn ('lg'). */
  size?: 'sm' | 'md' | 'lg';
  /** Có hiển thị chữ trạng thái ("Yêu thích" / "Đã yêu thích") cạnh biểu tượng hay không. */
  showText?: boolean;
}

/**
 * Nút bấm hình trái tim hỗ trợ chặn nổi bọt sự kiện khi đặt bên trong thẻ Link/Card sản phẩm.
 */
export default function FavoriteButton({
  productId,
  className = '',
  size = 'md',
  showText = false,
}: FavoriteButtonProps) {
  const { isFavorite, toggleFavorite } = useFavorites();
  const favorited = isFavorite(productId);

  // Ánh xạ kích thước biểu tượng theo prop `size`
  const iconSizes = {
    sm: 'w-3.5 h-3.5',
    md: 'w-4 h-4',
    lg: 'w-5 h-5',
  };

  return (
    <button
      type="button"
      onClick={(e) => {
        // Ngăn điều hướng mặc định hoặc kích hoạt sự kiện click của thẻ cha (như ProductCard)
        e.preventDefault();
        e.stopPropagation();
        toggleFavorite(productId);
      }}
      className={`inline-flex items-center gap-1.5 transition cursor-pointer ${
        favorited
          ? 'text-[#A30029] bg-white border-[#fecdd3] shadow-xs'
          : 'text-[#9297a0] hover:text-[#A30029] bg-white/90 hover:bg-white border-[#dddddd]'
      } ${className}`}
      aria-label={favorited ? 'Bỏ thích món' : 'Thêm vào yêu thích'}
      title={favorited ? 'Đã yêu thích món ăn này' : 'Yêu thích món ăn này'}
    >
      <Heart
        className={`${iconSizes[size]} transition-transform active:scale-125 ${
          favorited ? 'fill-[#A30029] text-[#A30029]' : ''
        }`}
      />
      {showText && (
        <span className="text-[12px] font-medium">
          {favorited ? 'Đã yêu thích' : 'Yêu thích'}
        </span>
      )}
    </button>
  );
}
