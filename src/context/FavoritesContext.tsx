'use client';

/**
 * Context quản lý danh sách món ăn yêu thích của người dùng trong ứng dụng NooNee Food.
 * Chức năng chính:
 * - Lưu trữ mảng ID món ăn yêu thích trên `localStorage`, tách riêng theo tài khoản hoặc khách vãng lai.
 * - Tự động kế thừa danh sách yêu thích từ khách vãng lai khi người dùng đăng nhập lần đầu mà chưa có dữ liệu.
 * - Cung cấp các hàm thêm/bỏ yêu thích, kiểm tra trạng thái yêu thích và xóa toàn bộ danh sách.
 */

import React, { createContext, useContext, useState, useEffect } from 'react';
import { useAuth } from './AuthContext';

/** Định nghĩa kiểu dữ liệu và phương thức của FavoritesContext */
interface FavoritesContextType {
  favorites: number[];
  toggleFavorite: (productId: number) => void;
  isFavorite: (productId: number) => boolean;
  clearFavorites: () => void;
  favoriteCount: number;
  isLoaded: boolean;
}

const FavoritesContext = createContext<FavoritesContextType | undefined>(undefined);

/** Provider quản lý và đồng bộ danh sách món yêu thích với localStorage */
export function FavoritesProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [favorites, setFavorites] = useState<number[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);

  // Khóa lưu trữ gắn theo ID tài khoản nếu đã đăng nhập, hoặc dùng khóa chung cho khách vãng lai
  const storageKey = user?.id ? `noonee_favorites_${user.id}` : 'noonee_favorites_guest';

  // Nạp danh sách yêu thích khi khởi tạo hoặc khi chuyển đổi tài khoản đăng nhập
  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        setFavorites(JSON.parse(saved));
      } else {
        // Nếu đã đăng nhập mà khóa riêng của tài khoản đang trống, kiểm tra và chuyển danh sách yêu thích từ khách vãng lai sang
        const guestSaved = localStorage.getItem('noonee_favorites_guest');
        if (user?.id && guestSaved) {
          const parsed = JSON.parse(guestSaved);
          setFavorites(parsed);
          localStorage.setItem(storageKey, guestSaved);
        } else {
          setFavorites([]);
        }
      }
    } catch (e) {
      setFavorites([]);
    }
    setIsLoaded(true);
  }, [storageKey, user?.id]);

  // Lưu lại danh sách yêu thích xuống localStorage mỗi khi có thay đổi sau khi đã nạp xong
  useEffect(() => {
    if (isLoaded) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(favorites));
      } catch (e) {}
    }
  }, [favorites, isLoaded, storageKey]);

  /** Bật/tắt trạng thái yêu thích của một món ăn theo productId */
  const toggleFavorite = (productId: number) => {
    setFavorites((prev) => {
      if (prev.includes(productId)) {
        return prev.filter((id) => id !== productId);
      } else {
        return [...prev, productId];
      }
    });
  };

  /** Kiểm tra một món ăn có đang nằm trong danh sách yêu thích hay không */
  const isFavorite = (productId: number) => {
    return favorites.includes(productId);
  };

  /** Xóa toàn bộ danh sách món yêu thích của phạm vi hiện tại khỏi state và localStorage */
  const clearFavorites = () => {
    setFavorites([]);
    try {
      localStorage.removeItem(storageKey);
    } catch (e) {}
  };

  return (
    <FavoritesContext.Provider
      value={{
        favorites,
        toggleFavorite,
        isFavorite,
        clearFavorites,
        favoriteCount: favorites.length,
        isLoaded,
      }}
    >
      {children}
    </FavoritesContext.Provider>
  );
}

/** Hook truy cập FavoritesContext; bắt buộc phải được gọi bên trong FavoritesProvider */
export function useFavorites() {
  const context = useContext(FavoritesContext);
  if (!context) {
    throw new Error('useFavorites must be used within a FavoritesProvider');
  }
  return context;
}
