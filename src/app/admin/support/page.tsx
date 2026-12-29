'use client';

/**
 * Trang Khiếu nại & Chăm sóc khách hàng thuộc khu vực quản trị NooNee Food.
 * Tiếp nhận các tin nhắn hỗ trợ và khiếu nại từ khách hàng theo mã đơn hàng hoặc phiên hỗ trợ,
 * gom nhóm hội thoại, lọc các trường hợp có khiếu nại và cho phép quản trị viên phản hồi gần như thời gian thực (polling).
 */

import React, { useState, useEffect } from 'react';
import {
  CiWarning as AlertTriangle,
  CiPaperplane as Send,
  CiRedo as RefreshCw,
  CiShoppingBasket as ShoppingBag,
  CiCircleChevLeft as ArrowLeft,
  CiSearch as Search,
} from 'react-icons/ci';
import { SupportMessage } from '@/types';
import { formatDate } from '@/lib/utils';
import AdminPagination from '@/components/AdminPagination';

/**
 * Component trang quản trị Khiếu nại & Chăm sóc khách hàng.
 */
export default function AdminSupportPage() {
  // Danh sách toàn bộ tin nhắn hỗ trợ, mã hội thoại đang chọn và trạng thái giao diện
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedOrder, setSelectedOrder] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [filterType, setFilterType] = useState<'all' | 'complaints' | 'resolved'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;
  // Điều khiển chuyển đổi giữa danh sách và khung chat trên màn hình nhỏ (mobile)
  const [mobileView, setMobileView] = useState<'list' | 'chat'>('list');

  /**
   * Gọi API `/api/support` để lấy danh sách tin nhắn hỗ trợ mới nhất.
   */
  const fetchMessages = async () => {
    try {
      const res = await fetch('/api/support');
      const data = await res.json();
      if (data.success) {
        setMessages(data.data || []);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  // Tải tin nhắn ban đầu và tự động làm mới định kỳ mỗi 4 giây
  useEffect(() => {
    fetchMessages();
    const interval = setInterval(fetchMessages, 4000);
    return () => clearInterval(interval);
  }, []);

  // Gom nhóm các tin nhắn theo mã đơn hàng (`orderCode`), mặc định `'GENERAL'` cho hỗ trợ chung
  const orderGroups: { [key: string]: SupportMessage[] } = {};
  messages.forEach((m) => {
    const key = m.orderCode || 'GENERAL';
    if (!orderGroups[key]) orderGroups[key] = [];
    orderGroups[key].push(m);
  });

  const groupKeys = Object.keys(orderGroups);

  // Tự động chọn nhóm hội thoại đầu tiên nếu chưa có hội thoại nào được chọn
  useEffect(() => {
    if (!selectedOrder && groupKeys.length > 0) {
      setSelectedOrder(groupKeys[0]);
    }
  }, [groupKeys, selectedOrder]);

  const activeMessages = selectedOrder ? orderGroups[selectedOrder] || [] : [];
  const currentOrderHasComplaint = activeMessages.some((m) => m.isComplaint);

  /**
   * Gửi tin nhắn phản hồi với vai trò quản trị viên (`senderRole: 'admin'`) cho hội thoại đang chọn.
   */
  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyText.trim() || !selectedOrder) return;

    setIsSending(true);
    try {
      const res = await fetch('/api/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderCode: selectedOrder === 'GENERAL' ? null : selectedOrder,
          senderRole: 'admin',
          senderName: 'Quản Trị Viên (NooNee)',
          message: replyText.trim(),
          isComplaint: false,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setReplyText('');
        fetchMessages();
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsSending(false);
    }
  };

  // Lọc danh sách nhóm hội thoại theo tab bộ lọc hiện tại và từ khóa tìm kiếm
  const filteredGroupKeys = groupKeys.filter((key) => {
    const msgs = orderGroups[key];
    if (filterType === 'complaints' && !msgs.some((m) => m.isComplaint)) return false;
    if (filterType === 'resolved' && !msgs.every((m) => m.status === 'resolved')) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    if (key.toLowerCase().includes(q)) return true;
    return msgs.some(
      (m) =>
        (m.senderName || '').toLowerCase().includes(q) ||
        (m.message || '').toLowerCase().includes(q)
    );
  });

  useEffect(() => {
    setCurrentPage(1);
  }, [filterType, searchQuery]);

  const safePage = Math.min(currentPage, Math.max(1, Math.ceil(filteredGroupKeys.length / pageSize)));
  const paginatedGroupKeys = filteredGroupKeys.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Tiêu đề trang và nút làm mới danh sách tin nhắn */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-normal text-[#181d26]">Khiếu nại & Chăm sóc khách hàng</h1>
          <p className="text-[13px] sm:text-[14px] text-[#41454d] mt-0.5 sm:mt-1">
            Tiếp nhận khiếu nại về đơn hàng và trao đổi trực tiếp với khách hàng thời gian thực
          </p>
        </div>

        <button
          onClick={fetchMessages}
          className="h-9 sm:h-10 px-3.5 sm:px-4 bg-white border border-[#dddddd] hover:bg-[#f8fafc] text-[#181d26] text-[12px] sm:text-[13px] font-medium rounded-[6px] flex items-center gap-2 transition self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 text-[#9297a0] ${loading ? 'animate-spin' : ''}`} />
          <span>Làm mới tin nhắn</span>
        </button>
      </div>

      {/* Các tab lọc hội thoại theo trạng thái khiếu nại */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setFilterType('all')}
          className={`px-3 py-1.5 rounded-[6px] text-[12px] sm:text-[13px] font-medium transition cursor-pointer border ${
            filterType === 'all'
              ? 'bg-[#A30029] text-white border-[#A30029] shadow-xs'
              : 'bg-white text-[#41454d] border-[#dddddd] hover:bg-[#f8fafc]'
          }`}
        >
          Tất cả ({groupKeys.length})
        </button>
        <button
          onClick={() => setFilterType('complaints')}
          className={`px-3 py-1.5 rounded-[6px] text-[12px] sm:text-[13px] font-medium transition cursor-pointer border ${
            filterType === 'complaints'
              ? 'bg-[#A30029] text-white border-[#A30029] shadow-xs'
              : 'bg-white text-[#A30029] border-[#fecdd3] hover:bg-[#fff1f2]'
          }`}
        >
          Có khiếu nại món ăn
        </button>
      </div>

      {/* Bố cục khung chat chính: danh sách hội thoại bên trái và chi tiết tin nhắn bên phải */}
      <div className="grid grid-cols-1 lg:grid-cols-12 bg-white rounded-[10px] border border-[#dddddd] overflow-hidden min-h-[520px]">
        {/* Cột trái: Danh sách đơn hàng / khách hàng cần hỗ trợ */}
        <div className={`${mobileView === 'chat' ? 'hidden lg:flex' : 'flex'} lg:col-span-4 border-r border-[#dddddd] flex-col`}>
          <div className="p-3.5 border-b border-[#dddddd] bg-[#f8fafc] space-y-2.5">
            <div className="text-[13px] font-semibold text-[#181d26]">
              Danh sách đơn hàng cần hỗ trợ ({filteredGroupKeys.length})
            </div>
            <div className="relative">
              <Search className="w-4 h-4 text-[#9297a0] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm mã đơn, tên khách, nội dung..."
                className="w-full h-8 pl-9 pr-3 text-[12px] bg-white border border-[#dddddd] rounded-[6px] focus:outline-none focus:border-[#A30029]"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#dddddd]">
            {filteredGroupKeys.length === 0 ? (
              <div className="p-8 text-center text-[#9297a0] text-[13px]">
                Chưa có tin nhắn hoặc khiếu nại nào.
              </div>
            ) : (
              paginatedGroupKeys.map((key) => {
                const msgs = orderGroups[key];
                const lastMsg = msgs[msgs.length - 1];
                const hasComplaint = msgs.some((m) => m.isComplaint);
                const isSelected = selectedOrder === key;

                return (
                  <button
                    key={key}
                    onClick={() => {
                      setSelectedOrder(key);
                      setMobileView('chat');
                    }}
                    className={`w-full text-left p-3.5 sm:p-4 transition flex flex-col gap-1.5 cursor-pointer ${
                      isSelected ? 'bg-[#fff1f2]/60 border-l-4 border-l-[#A30029]' : 'hover:bg-[#f8fafc]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <ShoppingBag className="w-3.5 h-3.5 text-[#A30029]" />
                        <span className="font-mono font-bold text-[13px] sm:text-[14px] text-[#181d26]">
                          {key === 'GENERAL'
                            ? 'Hỗ trợ chung'
                            : key.startsWith('USER_')
                            ? `Khách TV #${key.replace('USER_', '')}`
                            : key.startsWith('GUEST_')
                            ? `Khách vãng lai #${key.replace('GUEST_', '')}`
                            : `#${key}`}
                        </span>
                      </div>
                      {hasComplaint && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] text-[10px] sm:text-[11px] font-bold bg-[#fff1f2] text-[#A30029] border border-[#fecdd3]">
                          <AlertTriangle className="w-3 h-3" /> Khiếu nại
                        </span>
                      )}
                    </div>

                    <div className="text-[12px] text-[#181d26] font-medium truncate">
                      {lastMsg ? `${lastMsg.senderName}: ${lastMsg.message}` : 'Không có tin nhắn'}
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-[#9297a0] pt-0.5">
                      <span>{msgs.length} tin nhắn</span>
                      <span>{lastMsg ? formatDate(lastMsg.createdAt) : ''}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
          <AdminPagination
            currentPage={safePage}
            totalItems={filteredGroupKeys.length}
            pageSize={pageSize}
            unitLabel="hội thoại"
            onPageChange={setCurrentPage}
            compact
          />
        </div>

        {/* Cột phải: Khung hiển thị luồng tin nhắn và biểu mẫu phản hồi */}
        <div className={`${mobileView === 'list' ? 'hidden lg:flex' : 'flex'} lg:col-span-8 flex-col justify-between`}>
          {selectedOrder ? (
            <>
              {/* Tiêu đề khung chat kèm nút quay lại trên thiết bị di động */}
              <div className="p-3.5 sm:p-4 border-b border-[#dddddd] bg-[#f8fafc] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobileView('list')}
                    className="lg:hidden p-1.5 -ml-1 text-gray-600 hover:text-[#A30029] rounded-md hover:bg-gray-100 flex items-center gap-1 text-[12px] font-medium shrink-0 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Quay lại</span>
                  </button>

                  <div className="min-w-0">
                    <h3 className="font-semibold text-[#181d26] text-[14px] sm:text-[15px] flex items-center gap-2 flex-wrap truncate">
                      <span>
                        {selectedOrder === 'GENERAL'
                          ? 'Hỗ trợ chung'
                          : selectedOrder?.startsWith('USER_')
                          ? `Khách thành viên #${selectedOrder.replace('USER_', '')}`
                          : selectedOrder?.startsWith('GUEST_')
                          ? `Khách vãng lai #${selectedOrder.replace('GUEST_', '')}`
                          : `Đơn hàng #${selectedOrder}`}
                      </span>
                      {currentOrderHasComplaint && (
                        <span className="text-[10px] sm:text-[11px] font-bold text-[#A30029] bg-[#fff1f2] border border-[#fecdd3] px-2 py-0.5 rounded-[4px]">
                          Khách khiếu nại
                        </span>
                      )}
                    </h3>
                    <span className="text-[11px] sm:text-[12px] text-[#41454d] truncate block">
                      Phản hồi giải đáp thắc mắc hoặc hỗ trợ xử lý khiếu nại cho khách hàng
                    </span>
                  </div>
                </div>
              </div>

              {/* Danh sách tin nhắn giữa khách hàng và quản trị viên */}
              <div className="flex-1 p-6 overflow-y-auto space-y-4 max-h-[420px]">
                {activeMessages.map((m) => {
                  const isAdmin = m.senderRole === 'admin';
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${isAdmin ? 'items-end' : 'items-start'}`}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-[11px] font-semibold text-[#181d26]">
                          {m.senderName}
                        </span>
                        <span className="text-[11px] text-[#9297a0]">
                          {formatDate(m.createdAt)}
                        </span>
                      </div>

                      <div
                        className={`max-w-md p-3.5 rounded-[10px] text-[13px] leading-relaxed ${
                          isAdmin
                            ? 'bg-[#A30029] text-white rounded-tr-xs'
                            : m.isComplaint
                            ? 'bg-[#fff1f2] border border-[#fecdd3] text-[#181d26] rounded-tl-xs'
                            : 'bg-[#f8fafc] border border-[#dddddd] text-[#181d26] rounded-tl-xs'
                        }`}
                      >
                        {m.isComplaint && (
                          <div className="flex items-center gap-1 font-bold text-[#A30029] mb-1 text-[11px]">
                            <AlertTriangle className="w-3 h-3" /> NỘI DUNG KHIẾU NẠI:
                          </div>
                        )}
                        <p>{m.message}</p>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Biểu mẫu nhập và gửi tin nhắn phản hồi cho khách hàng */}
              <form onSubmit={handleSendReply} className="p-4 border-t border-[#dddddd] bg-[#f8fafc] flex gap-2">
                <input
                  type="text"
                  required
                  placeholder="Nhập nội dung phản hồi khách hàng..."
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  className="flex-1 h-11 px-4 bg-white border border-[#dddddd] rounded-[6px] text-[14px] text-[#181d26] focus:outline-none focus:border-[#A30029]"
                />
                <button
                  type="submit"
                  disabled={isSending || !replyText.trim()}
                  className="h-11 px-5 bg-[#A30029] hover:bg-[#850021] text-white text-[13px] font-medium rounded-[6px] transition flex items-center gap-1.5 disabled:opacity-50 cursor-pointer shadow-xs"
                >
                  <Send className="w-4 h-4" />
                  <span>{isSending ? 'Đang gửi...' : 'Gửi phản hồi'}</span>
                </button>
              </form>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-[#9297a0] text-[14px] p-12">
              Chọn một đơn hàng bên trái để xem nội dung trò chuyện
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
