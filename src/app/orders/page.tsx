'use client';

/**
 * Trang Danh sách & Tra cứu Đơn hàng (`/orders`) của NooNee Food.
 * Chức năng:
 * - Với người dùng đã đăng nhập: tải toàn bộ lịch sử đơn hàng của tài khoản, lọc nhanh theo mã đơn/tên/SĐT, tìm đích danh mã đơn và phân trang (5 đơn/trang).
 * - Với khách chưa đăng nhập: hiển thị lời nhắc đăng nhập hoặc cho phép nhập mã đơn để chuyển hướng qua trang đăng nhập tới chi tiết đơn.
 */

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  CiSearch as Search,
  CiShoppingBasket as ShoppingBag,
  CiCircleChevRight as ArrowRight,
  CiUser as UserIcon,
  CiCircleChevLeft as ChevronLeft,
  CiCircleChevRight as ChevronRight,
} from 'react-icons/ci';
import { useAuth } from '@/context/AuthContext';
import { Order } from '@/types';
import { formatVND, formatDate } from '@/lib/utils';

/**
 * Component trang tra cứu và quản lý danh sách đơn hàng của khách hàng.
 */
export default function OrdersLookupPage() {
  const router = useRouter();
  const { user } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [currentPage, setCurrentPage] = useState(1);
  const ORDERS_PER_PAGE = 5;

  // Tải danh sách đơn hàng thuộc về tài khoản đang đăng nhập
  useEffect(() => {
    async function loadOrders() {
      if (!user) {
        setLoading(false);
        setOrders([]);
        return;
      }

      setLoading(true);
      try {
        // Chỉ tải các đơn hàng của đúng người dùng hiện tại
        const res = await fetch(`/api/orders?userId=${user.id}`);
        const data = await res.json();
        if (data.success) {
          setOrders(data.data);
        }
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    }
    loadOrders();
  }, [user]);

  /**
   * Xử lý tìm kiếm thủ công theo mã đơn hàng:
   * - Nếu chưa đăng nhập: chuyển hướng sang `/login` kèm đường dẫn quay lại `/orders/<mã đơn>`.
   * - Nếu đã đăng nhập: gọi API `/api/orders/<mã đơn>` để tra cứu chính xác đơn hàng đó.
   */
  const handleManualSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;

    const q = searchQuery.trim().replace(/^#+/, '');
    if (!user) {
      router.push(`/login?redirect=${encodeURIComponent(`/orders/${q}`)}`);
      return;
    }

    setLoading(true);
    try {
      // Nếu người dùng nhập mã đơn cụ thể thì truy vấn trực tiếp đơn hàng đó
      const res = await fetch(`/api/orders/${q}`);
      const data = await res.json();
      if (data.success && data.data) {
        setOrders([data.data]);
      } else {
        setOrders([]);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  // Lọc danh sách đơn hàng phía client theo mã đơn, số điện thoại hoặc tên người nhận
  const filteredOrders = orders.filter((o) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase().trim();
    return (
      o.orderCode.toLowerCase().includes(q) ||
      o.customerPhone.includes(q) ||
      o.customerName.toLowerCase().includes(q)
    );
  });

  /**
   * Trả về nhãn (badge) trạng thái đơn hàng tương ứng với mã trạng thái từ hệ thống.
   */
  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'Pending':
        return <span className="px-2.5 py-1 rounded-[4px] text-[12px] font-semibold bg-[#fff1f2] text-[#A30029] border border-[#fecdd3]">Chờ tiếp nhận</span>;
      case 'Processing':
        return <span className="px-2.5 py-1 rounded-[4px] text-[12px] font-semibold bg-[#f8fafc] text-[#254fad] border border-[#458fff]">Đang nấu</span>;
      case 'Delivering':
        return <span className="px-2.5 py-1 rounded-[4px] text-[12px] font-semibold bg-[#fff1f2] text-[#A30029] border border-[#fecdd3]">Đang giao</span>;
      case 'Completed':
        return <span className="px-2.5 py-1 rounded-[4px] text-[12px] font-semibold bg-[#f8fafc] text-[#006400] border border-[#39bf45]">Hoàn thành</span>;
      case 'Cancelled':
        return <span className="px-2.5 py-1 rounded-[4px] text-[12px] font-semibold bg-[#f8fafc] text-[#9297a0] border border-[#dddddd]">Đã hủy</span>;
      default:
        return <span className="px-2.5 py-1 rounded-[4px] text-[12px] font-semibold bg-[#f8fafc] text-[#333840] border border-[#dddddd]">{status}</span>;
    }
  };

  return (
    <div className="bg-[#FFFAF0] min-h-screen py-6 sm:py-10 pb-20 md:pb-10">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6 sm:space-y-8">
        {/* Phần tiêu đề trang */}
        <div className="space-y-2 text-center max-w-xl mx-auto">
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0f172a]">Đơn hàng của bạn</h1>
          {!user && (
            <p className="text-[13px] sm:text-[14px] text-[#41454d]">
              Đăng nhập tài khoản để xem lịch sử đơn hàng của bạn hoặc tra cứu theo mã đơn
            </p>
          )}

          {/* Ô tìm kiếm đơn hàng dành cho người dùng đã đăng nhập */}
          {user && (
            <form onSubmit={handleManualSearch} className="pt-4">
              <div className="relative max-w-md mx-auto flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-[#9297a0]" />
                  <input
                    type="text"
                    placeholder="Tìm theo mã đơn, món ăn, SĐT..."
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="w-full h-11 pl-11 pr-4 text-[14px] text-[#181d26] bg-white border border-[#dddddd] rounded-[6px] focus:outline-none focus:border-[#A30029] focus:ring-1 focus:ring-[#A30029] transition font-mono"
                  />
                </div>
                <button
                  type="submit"
                  className="h-11 px-5 bg-[#A30029] hover:bg-[#850021] text-white text-[13px] font-medium rounded-[6px] transition cursor-pointer"
                >
                  Tìm kiếm
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Khối thông báo chưa đăng nhập kèm ô tra cứu nhanh mã đơn cho khách */}
        {!user && (
          <div className="p-8 bg-white border border-[#dddddd] rounded-[12px] text-center space-y-5 max-w-lg mx-auto shadow-xs">
            <div className="w-14 h-14 rounded-full bg-[#fff1f2] text-[#A30029] flex items-center justify-center mx-auto border border-[#fecdd3]">
              <UserIcon className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <h3 className="text-xl font-normal text-[#181d26]">Bạn chưa đăng nhập tài khoản</h3>
              <p className="text-[13px] text-[#41454d]">
                Đăng nhập để xem danh sách toàn bộ các món ăn bạn đã từng đặt, trạng thái giao nhận và viết đánh giá món ăn.
              </p>
            </div>
            <div>
              <Link
                href="/login"
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-[#A30029] hover:bg-[#850021] text-white font-medium text-[13px] rounded-[8px] transition shadow-xs"
              >
                Đăng nhập ngay
              </Link>
            </div>

            <div className="pt-4 border-t border-[#dddddd] space-y-2">
              <span className="text-[12px] text-[#9297a0] block">Đã có mã đơn? Nhập mã để đăng nhập & mở chi tiết đơn:</span>
              <form onSubmit={handleManualSearch} className="flex gap-2">
                <input
                  type="text"
                  placeholder="Nhập mã đơn (VD: NOONEE12345678...)"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="flex-1 h-10 px-3 text-[13px] text-[#181d26] bg-white border border-[#dddddd] rounded-[6px] focus:outline-none focus:border-[#A30029] font-mono"
                />
                <button
                  type="submit"
                  className="h-10 px-4 bg-[#181d26] hover:bg-[#333840] text-white text-[13px] font-medium rounded-[6px] transition cursor-pointer"
                >
                  Đăng nhập & Xem
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Danh sách đơn hàng / trạng thái đang tải / trạng thái trống */}
        {loading ? (
          <div className="text-center py-16 text-[#9297a0] text-[14px]">Đang tải dữ liệu đơn hàng...</div>
        ) : filteredOrders.length === 0 ? (
          <div className="text-center py-16 space-y-3 bg-[#f8fafc] rounded-[10px] border border-[#dddddd] max-w-xl mx-auto p-8">
            <ShoppingBag className="w-10 h-10 text-[#9297a0] mx-auto opacity-50" />
            <h3 className="text-[16px] font-medium text-[#181d26]">Không tìm thấy đơn hàng nào</h3>
            <p className="text-[13px] text-[#41454d]">
              {user ? 'Bạn chưa có đơn hàng nào trong tài khoản.' : 'Vui lòng nhập đúng mã đơn hàng hoặc đăng nhập.'}
            </p>
            <div className="pt-2">
              <Link
                href="/menu"
                className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#A30029] hover:underline"
              >
                <span>Xem thực đơn đặt món ngay</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-[14px] text-[#41454d] pb-2 border-b border-[#dddddd]">
              <span>Tìm thấy <strong>{filteredOrders.length}</strong> đơn hàng</span>
            </div>

            <div className="grid grid-cols-1 gap-4">
              {filteredOrders
                .slice((currentPage - 1) * ORDERS_PER_PAGE, currentPage * ORDERS_PER_PAGE)
                .map((order) => (
                  <div
                    key={order.id}
                    className="bg-white border border-[#dddddd] rounded-[10px] p-4 sm:p-6 hover:border-[#A30029] hover:shadow-xs transition space-y-3 sm:space-y-4"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#dddddd]">
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-bold text-[15px] sm:text-[16px] text-[#181d26]">
                          #{order.orderCode}
                        </span>
                        <span className="text-[11px] sm:text-[12px] text-[#9297a0]">
                          {formatDate(order.createdAt)}
                        </span>
                      </div>
                      <div>{getStatusBadge(order.status)}</div>
                    </div>

                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 sm:gap-4 text-[13px]">
                      <div className="space-y-1">
                        <div className="text-[#181d26]">
                          Người nhận: <span className="font-semibold">{order.customerName}</span>
                        </div>
                        <div className="text-[#41454d] line-clamp-1">
                          Địa chỉ: {order.deliveryAddress}
                        </div>
                      </div>

                      <div className="flex sm:flex-col items-center sm:items-end justify-between w-full sm:w-auto gap-3 pt-2 sm:pt-0 border-t sm:border-t-0 border-[#dddddd]">
                        <div className="text-right">
                          <span className="text-[11px] text-[#9297a0] block">Tổng thanh toán</span>
                          <span className="text-[16px] sm:text-[17px] font-bold text-[#A30029]">
                            {formatVND(order.totalAmount)}
                          </span>
                        </div>

                        <Link
                          href={`/orders/${order.orderCode}`}
                          className="inline-flex items-center gap-1 text-[12px] sm:text-[13px] font-semibold text-white bg-[#A30029] hover:bg-[#850021] px-3.5 sm:px-4 py-2 rounded-[6px] transition cursor-pointer"
                        >
                          <span>Chi tiết & Đánh giá</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </Link>
                      </div>
                    </div>
                  </div>
                ))}
            </div>

            {/* Thanh điều hướng phân trang danh sách đơn hàng */}
            {Math.ceil(filteredOrders.length / ORDERS_PER_PAGE) > 1 && (
              <div className="pt-6 pb-2 flex items-center justify-center border-t border-[#dddddd]">
                <div className="flex items-center gap-1.5 flex-wrap justify-center">
                  <button
                    type="button"
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="h-9 px-3 bg-white border border-[#dddddd] text-[#181d26] text-[13px] font-medium rounded-[6px] hover:bg-[#f8fafc] disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1 cursor-pointer"
                    aria-label="Trang trước"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span className="hidden sm:inline">Trước</span>
                  </button>

                  {Array.from({ length: Math.ceil(filteredOrders.length / ORDERS_PER_PAGE) }, (_, i) => i + 1).map((pageNum) => (
                    <button
                      key={pageNum}
                      type="button"
                      onClick={() => setCurrentPage(pageNum)}
                      className={`min-w-9 h-9 px-2.5 rounded-[6px] text-[13px] font-semibold transition cursor-pointer ${
                        pageNum === currentPage
                          ? 'bg-[#A30029] text-white shadow-xs'
                          : 'bg-white border border-[#dddddd] text-[#333840] hover:bg-[#fff1f2] hover:border-[#fecdd3]'
                      }`}
                    >
                      {pageNum}
                    </button>
                  ))}

                  <button
                    type="button"
                    onClick={() => setCurrentPage((p) => Math.min(Math.ceil(filteredOrders.length / ORDERS_PER_PAGE), p + 1))}
                    disabled={currentPage === Math.ceil(filteredOrders.length / ORDERS_PER_PAGE)}
                    className="h-9 px-3 bg-white border border-[#dddddd] text-[#181d26] text-[13px] font-medium rounded-[6px] hover:bg-[#f8fafc] disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1 cursor-pointer"
                    aria-label="Trang sau"
                  >
                    <span className="hidden sm:inline">Sau</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
