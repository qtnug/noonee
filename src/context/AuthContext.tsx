'use client';

/**
 * Context quản lý trạng thái xác thực và phân quyền người dùng phía client cho NooNee Food.
 * Đồng bộ phiên đăng nhập qua cookie HttpOnly tại `/api/auth/session`, cung cấp các cờ vai trò
 * (`isAdmin`, `isManager`, `isStaff`, `isPortalUser`) và hàm `login`, `logout`.
 */

import React, { createContext, useContext, useState, useEffect } from 'react';
import { User } from '@/types';

/** Kiểu dữ liệu và hành động được chia sẻ bởi AuthContext. */
interface AuthContextType {
  user: User | null;
  token: string | null;
  login: (user: User) => void;
  logout: () => void;
  isAdmin: boolean;
  isManager: boolean;
  isStaff: boolean;
  isPortalUser: boolean;
  isLoading: boolean;
  getAuthHeader: () => Record<string, string>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/**
 * Provider bọc ứng dụng để cung cấp thông tin người dùng đang đăng nhập và phân quyền theo vai trò.
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Khôi phục phiên đăng nhập hiện tại từ cookie server khi khởi tạo ứng dụng
  useEffect(() => {
    let active = true;
    fetch('/api/auth/session', { cache: 'no-store' })
      .then(async (response) => response.ok ? response.json() : null)
      .then((data) => {
        if (active) setUser(data?.success && data?.authenticated ? data.user : null);
      })
      .catch(() => { if (active) setUser(null); })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, []);

  // Cập nhật state người dùng sau khi đăng nhập thành công (loại bỏ trường token để tránh lộ trong bộ nhớ client)
  const login = (newUser: User) => {
    const { token: _unusedToken, ...safeUser } = newUser;
    setUser(safeUser as User);
  };

  // Xóa trạng thái người dùng hiện tại và gọi API hủy cookie phiên đăng nhập trên server
  const logout = () => {
    setUser(null);
    localStorage.removeItem('food_user');
    void fetch('/api/auth/logout', { method: 'POST' });
  };

  // Token xác thực được quản lý bằng cookie HttpOnly nên không lưu trực tiếp trên client
  const token = null;

  // Giữ hàm tương thích cho các lời gọi API cũ (trình duyệt tự động đính kèm cookie phiên)
  const getAuthHeader = (): Record<string, string> => ({});

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        login,
        logout,
        isAdmin: user?.role === 'admin',
        isManager: user?.role === 'manager',
        isStaff: user?.role === 'staff',
        isPortalUser: user?.role === 'admin' || user?.role === 'manager' || user?.role === 'staff',
        isLoading,
        getAuthHeader,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

/**
 * Hook lấy thông tin xác thực và quyền hạn người dùng hiện tại; bắt buộc dùng bên trong AuthProvider.
 */
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
