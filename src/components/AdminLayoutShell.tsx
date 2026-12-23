'use client';

/**
 * Tệp: AdminLayoutShell.tsx
 * Mục đích: Khung bố cục (layout shell) chung cho toàn bộ trang quản trị NooNee Workspace,
 * bao gồm thanh điều hướng bên trái (Desktop Sidebar), ngăn kéo trên di động (Mobile Drawer),
 * thanh tiêu đề trên cùng có bộ chọn cơ sở làm việc và thông báo khiếu nại chưa đọc.
 * Tính năng: Khu vực Quản trị (Admin Workspace) - Bố cục & Điều hướng phân quyền.
 */

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  CiMenuBurger as Menu,
  CiCircleRemove as X,
  CiCircleCheck as ShieldCheck,
  CiGrid42 as LayoutDashboard,
  CiShoppingBasket as ShoppingBag,
  CiChat1 as MessageSquare,
  CiForkAndKnife as UtensilsCrossed,
  CiGrid31 as Layers,
  CiWavePulse1 as Activity,
  CiDiscount1 as Ticket,
  CiCircleChevLeft as ArrowLeft,
  CiLogout as LogOut,
  CiCircleChevDown as ChevronDown,
  CiUser as Users,
} from 'react-icons/ci';
import { useAuth } from '@/context/AuthContext';
import { useAdminBranch } from '@/context/AdminBranchContext';
import AdminHeaderUser from '@/components/AdminHeaderUser';

/**
 * Component vỏ bọc bố cục khu vực quản trị.
 * Lọc menu điều hướng theo vai trò (`admin`, `manager`, `staff`), kiểm tra định kỳ
 * khiếu nại khách hàng (dành riêng cho Tổng quản lý `admin`) và hỗ trợ chuyển đổi cơ sở.
 */
export default function AdminLayoutShell({ children }: { children: React.ReactNode }) {
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [hasUnreadComplaint, setHasUnreadComplaint] = useState(false);
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const { adminBranch, setAdminBranch, canSwitchBranch } = useAdminBranch();

  // Định kỳ 6 giây kiểm tra tin nhắn khiếu nại từ khách hàng (chỉ kích hoạt với vai trò admin)
  React.useEffect(() => {
    if (user?.role !== 'admin') return;
    const checkSupport = async () => {
      try {
        const res = await fetch('/api/support');
        const data = await res.json();
        if (data.success && Array.isArray(data.data)) {
          const hasOpenComplaint = data.data.some((m: any) => m.senderRole === 'customer' && m.isComplaint);
          setHasUnreadComplaint(hasOpenComplaint);
        }
      } catch (e) {}
    };
    checkSupport();
    const interval = setInterval(checkSupport, 6000);
    return () => clearInterval(interval);
  }, [user?.role]);

  // Danh sách toàn bộ các mục điều hướng quản trị kèm phân quyền từng vai trò
  const allLinks = [
    {
      name: user?.role === 'manager' ? 'Doanh thu hôm nay' : 'Tổng quan hệ thống',
      href: '/admin',
      icon: LayoutDashboard,
      roles: ['admin', 'manager'],
    },
    {
      name: 'Quản lý đơn hàng',
      href: '/admin/orders',
      icon: ShoppingBag,
      roles: ['admin', 'manager', 'staff'],
    },
    {
      name: 'Màn hình Bếp (KDS)',
      href: '/admin/kitchen',
      icon: Activity,
      roles: ['admin', 'manager', 'staff'],
    },
    {
      name: 'Order tại bàn (POS)',
      href: '/admin/pos',
      icon: UtensilsCrossed,
      roles: ['admin', 'manager', 'staff'],
    },
    {
      name: 'Quản lý bàn & QR',
      href: '/admin/tables',
      icon: Layers,
      roles: ['admin', 'manager'],
    },
    {
      name: 'Nhật ký Admin (Log)',
      href: '/admin/logs',
      icon: ShieldCheck,
      roles: ['admin', 'manager'],
    },
    {
      name: 'Thực đơn & Món ăn',
      href: '/admin/products',
      icon: UtensilsCrossed,
      roles: ['admin', 'manager'],
    },
    {
      name: 'Quản lý tài khoản',
      href: '/admin/accounts',
      icon: Users,
      roles: ['admin'],
    },
    {
      name: 'Danh mục món ăn',
      href: '/admin/categories',
      icon: Layers,
      roles: ['admin'],
    },
    {
      name: 'Kho Voucher ưu đãi',
      href: '/admin/coupons',
      icon: Ticket,
      roles: ['admin'],
    },
    {
      name: 'Khiếu nại & Hỗ trợ KH',
      href: '/admin/support',
      icon: MessageSquare,
      roles: ['admin'],
    },
    {
      name: 'Chẩn đoán CSDL Cloud',
      href: '/admin/diagnostics',
      icon: Activity,
      roles: ['admin'],
    },
  ];

  // Lọc các mục điều hướng phù hợp với vai trò tài khoản đang đăng nhập
  const links = allLinks.filter((item) => user?.role && item.roles.includes(user.role));

  return (
    <div className="flex min-h-screen bg-[#f8fafc]">
      {/* 1. Thanh điều hướng bên trái cố định trên màn hình lớn (Desktop Sidebar) */}
      <aside className="hidden lg:flex w-64 bg-white text-[#333840] sticky top-0 h-screen flex-col border-r border-[#dddddd] shrink-0 z-30 overflow-hidden">
        {/* Phần tiêu đề thương hiệu trong Sidebar */}
        <div className="h-16 px-6 border-b border-[#dddddd] flex items-center gap-3">
          <div className="w-8 h-8 rounded-[6px] bg-[#A30029] text-white flex items-center justify-center font-medium shadow-xs">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-[#181d26] font-medium text-[16px] tracking-tight leading-tight">
              <span className="font-friem text-[18px]">NooNee</span> Workspace
            </h1>
            <span className="text-[11px] font-medium uppercase tracking-wider text-[#9297a0]">
              Cổng quản trị
            </span>
          </div>
        </div>

        {/* Danh sách liên kết điều hướng trên Desktop */}
        <nav className="flex-1 px-3 py-6 space-y-1 overflow-y-auto">
          {links.map((link) => {
            const Icon = link.icon;
            const isActive = pathname === link.href;
            return (
              <Link
                key={link.href}
                href={link.href}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-[6px] text-[13px] font-medium transition ${
                  isActive
                    ? 'bg-[#A30029] text-white shadow-xs'
                    : 'text-[#41454d] hover:text-[#181d26] hover:bg-[#f8fafc]'
                }`}
              >
                <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-[#9297a0]'}`} />
                <span className="flex-1 truncate">{link.name}</span>
                {link.href === '/admin/support' && hasUnreadComplaint && (
                  <span className="w-2.5 h-2.5 rounded-full bg-[#A30029] ring-2 ring-white animate-pulse shrink-0" title="Có tin nhắn khiếu nại chưa xử lý" />
                )}
              </Link>
            );
          })}
        </nav>

        {/* Chân trang Sidebar Desktop: về trang bán hàng & đăng xuất */}
        <div className="p-4 border-t border-[#dddddd] space-y-1">
          <Link
            href="/"
            className="flex items-center gap-2.5 px-3 py-2 rounded-[6px] text-[13px] font-medium text-[#41454d] hover:text-[#181d26] hover:bg-[#f8fafc] transition"
          >
            <ArrowLeft className="w-4 h-4 text-[#9297a0]" />
            <span>Về trang bán hàng</span>
          </Link>
          <button
            onClick={logout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-[6px] text-[13px] font-medium text-[#A30029] hover:bg-[#fff1f2] transition text-left cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Đăng xuất</span>
          </button>
        </div>
      </aside>

      {/* 2. Ngăn kéo điều hướng trên thiết bị di động (Mobile Drawer) & lớp phủ nền */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          {/* Lớp phủ nền tối đóng drawer khi bấm ra ngoài */}
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs transition-opacity"
            onClick={() => setMobileDrawerOpen(false)}
          />

          {/* Nội dung ngăn kéo Sidebar trên Mobile */}
          <div className="relative w-72 max-w-[80vw] bg-white h-full flex flex-col shadow-2xl border-r border-[#dddddd] z-10 animate-in slide-in-from-left duration-200">
            {/* Đầu ngăn kéo Mobile */}
            <div className="h-16 px-5 border-b border-[#dddddd] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-[6px] bg-[#A30029] text-white flex items-center justify-center font-medium shadow-xs">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-[#181d26] font-medium text-[15px] leading-tight">
                    <span className="font-friem text-[17px]">NooNee</span> Workspace
                  </h2>
                  <span className="text-[10px] font-medium uppercase tracking-wider text-[#9297a0]">
                    Cổng quản trị
                  </span>
                </div>
              </div>
              <button
                onClick={() => setMobileDrawerOpen(false)}
                className="p-1.5 text-gray-500 hover:text-[#181d26] rounded-lg hover:bg-gray-100 transition"
                aria-label="Đóng menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Danh sách liên kết điều hướng trên Mobile */}
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {links.map((link) => {
                const Icon = link.icon;
                const isActive = pathname === link.href;
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    onClick={() => setMobileDrawerOpen(false)}
                    className={`flex items-center gap-3 px-3.5 py-3 rounded-lg text-[14px] font-medium transition ${
                      isActive
                        ? 'bg-[#A30029] text-white shadow-xs'
                        : 'text-[#41454d] hover:text-[#181d26] hover:bg-[#f8fafc]'
                    }`}
                  >
                    <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-[#9297a0]'}`} />
                    <span className="flex-1 truncate">{link.name}</span>
                    {link.href === '/admin/support' && hasUnreadComplaint && (
                      <span className="w-2.5 h-2.5 rounded-full bg-[#A30029] ring-2 ring-white animate-pulse shrink-0" />
                    )}
                  </Link>
                );
              })}
            </nav>

            {/* Chân ngăn kéo Mobile */}
            <div className="p-4 border-t border-[#dddddd] space-y-2 bg-[#f8fafc]">
              <Link
                href="/"
                onClick={() => setMobileDrawerOpen(false)}
                className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-[13px] font-medium text-[#41454d] hover:text-[#181d26] bg-white border border-[#dddddd] transition"
              >
                <ArrowLeft className="w-4 h-4 text-[#9297a0]" />
                <span>Về trang bán hàng</span>
              </Link>
              <button
                onClick={() => {
                  setMobileDrawerOpen(false);
                  logout();
                }}
                className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg text-[13px] font-medium text-[#A30029] hover:bg-[#fff1f2] border border-[#fecdd3] bg-white transition cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Đăng xuất tài khoản</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. Khung làm việc chính (Main Workspace) */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Thanh tiêu đề trên cùng: nút mở menu mobile, trạng thái hệ thống, chọn cơ sở và thông tin người dùng */}
        <header className="h-16 bg-[#f8fafc] border-b border-[#dddddd] px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-2.5 shrink-0">
            {/* Nút mở thanh điều hướng trên màn hình di động */}
            <button
              onClick={() => setMobileDrawerOpen(true)}
              className="lg:hidden p-2 text-[#333840] hover:text-[#A30029] hover:bg-gray-100 rounded-lg transition"
              aria-label="Mở menu quản trị"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="inline-block w-2 h-2 rounded-full bg-[#006400] animate-pulse shrink-0" />
              <span className="text-[12px] sm:text-[13px] font-medium text-[#181d26] whitespace-nowrap">
                Hệ thống trực tuyến
              </span>
              <span className="text-[12px] text-[#9297a0] hidden 2xl:inline whitespace-nowrap">
                • CSDL Cloud & Cổng thanh toán ổn định
              </span>
            </div>
          </div>

          {/* Bộ chọn cơ sở cho Tổng quản lý (Admin) hoặc nhãn cơ sở cố định cho Quản lý / Nhân viên */}
          {canSwitchBranch ? (
            <div className="relative min-w-0">
              <select
                value={adminBranch}
                onChange={(e) => setAdminBranch(e.target.value as any)}
                aria-label="Chọn cơ sở"
                className="h-9 pl-3 pr-8 bg-white border border-[#dddddd] hover:border-[#A30029] focus:border-[#A30029] focus:outline-none rounded-[6px] text-[13px] font-medium text-[#181d26] cursor-pointer transition appearance-none"
              >
                <option value="all">Tất cả cơ sở</option>
                <option value="1">Cơ sở 1: 120 Yên Lãng</option>
                <option value="2">Cơ sở 2: 269 Cầu Giấy</option>
              </select>
              <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-[#9297a0]">
                <ChevronDown className="w-4 h-4" />
              </div>
            </div>
          ) : (
            <div className="h-9 px-3 bg-white border border-[#dddddd] rounded-[6px] text-[13px] font-medium text-[#181d26] flex items-center whitespace-nowrap">
              {adminBranch === '2' ? 'Cơ sở 2: 269 Cầu Giấy' : 'Cơ sở 1: 120 Yên Lãng'}
            </div>
          )}

          <div className="shrink-0">
            <AdminHeaderUser />
          </div>
        </header>

        {/* Vùng hiển thị nội dung của từng trang quản trị con */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
