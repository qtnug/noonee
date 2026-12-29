'use client';

/**
 * Trang Liên hệ & Hỗ trợ đơn hàng trực tuyến (/contact) của NooNee Food.
 * Cung cấp thông tin liên hệ các cơ sở nhà hàng và khung chat CSKH theo từng mã đơn hàng,
 * hỗ trợ chọn đơn của người dùng, tự nhập mã đơn và đánh dấu khiếu nại.
 */

import React, { useState, useEffect, useRef, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  CiMapPin as MapPin,
  CiPhone as Phone,
  CiClock2 as Clock,
  CiMail as Mail,
  CiPaperplane as Send,
  CiChat1 as MessageSquare,
  CiWarning as AlertTriangle,
  CiRedo as RefreshCw,
  CiReceipt as Receipt,
  CiEdit as Edit,
  CiRedo as Loader2,
  CiHeadphones as Headphones,
} from 'react-icons/ci';
import { useAuth } from '@/context/AuthContext';
import { SupportMessage, Order } from '@/types';
import { formatDate, formatVND } from '@/lib/utils';

// Bảng ánh xạ trạng thái đơn hàng từ hệ thống sang nhãn tiếng Việt hiển thị trong dropdown
const STATUS_LABELS: Record<string, string> = {
  Pending: 'Chờ xác nhận',
  Processing: 'Đang chế biến',
  Delivering: 'Đang giao hàng',
  Completed: 'Đã hoàn thành',
  Cancelled: 'Đã hủy',
};

/**
 * Kiểu dữ liệu cho mỗi lựa chọn mã đơn hàng trong thanh dropdown hỗ trợ.
 */
interface DropdownItem {
  code: string;
  label: string;
  status?: string;
  isUserOrder?: boolean;
}

/**
 * Nội dung chính của trang hỗ trợ & chat CSKH theo mã đơn hàng.
 * Đọc `orderCode` từ URL (nếu có), đồng bộ danh sách đơn của tài khoản đăng nhập
 * và thực hiện polling tin nhắn hỗ trợ theo thời gian thực.
 */
function ContactChatContent() {
  const { user, getAuthHeader } = useAuth();
  const searchParams = useSearchParams();
  // Chuẩn hóa mã đơn từ query URL bằng cách loại bỏ khoảng trắng và tiền tố '#'
  const urlOrderCode = (searchParams.get('orderCode') || '').trim().replace(/^#+/, '');

  // Trạng thái quản lý mã đơn hàng đang chọn và modal tự nhập mã
  const [orderCode, setOrderCode] = useState<string>(urlOrderCode);
  const [userOrders, setUserOrders] = useState<Order[]>([]);
  const [customCodeInput, setCustomCodeInput] = useState<string>('');
  const [showCustomModal, setShowCustomModal] = useState<boolean>(false);
  const [customError, setCustomError] = useState<string>('');

  // Trạng thái danh sách tin nhắn và biểu mẫu gửi chat hỗ trợ
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState<boolean>(false);
  const [isSending, setIsSending] = useState<boolean>(false);
  const [inputText, setInputText] = useState<string>('');
  const [isComplaint, setIsComplaint] = useState<boolean>(false);

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  /**
   * Cuộn khung hiển thị tin nhắn xuống vị trí mới nhất.
   */
  const scrollToBottom = (smooth = true) => {
    const el = messagesContainerRef.current;
    if (!el) return;
    if (smooth) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  };

  // Tải danh sách đơn hàng thật của người dùng đang đăng nhập để đưa vào dropdown
  useEffect(() => {
    if (user) {
      fetch(`/api/orders?userId=${user.id}`, {
        headers: getAuthHeader ? getAuthHeader() : {},
      })
        .then((res) => res.json())
        .then((data) => {
          if (data.success && Array.isArray(data.data)) {
            setUserOrders(data.data);
          }
        })
        .catch((e) => console.error('Error fetching user orders:', e));
    }
  }, [user]);

  // Tạo danh sách lựa chọn đầy đủ cho dropdown (ưu tiên đơn thật của người dùng, sau đó tới mã URL hoặc mã tự nhập)
  const dropdownOptions: DropdownItem[] = React.useMemo(() => {
    const list: DropdownItem[] = [];

    // 1. Các đơn hàng thật của người dùng (nếu đã đăng nhập)
    if (userOrders.length > 0) {
      userOrders.forEach((o) => {
        const c = o.orderCode || (o as any).code;
        if (c) {
          const statusText = STATUS_LABELS[o.status] || o.status;
          list.push({
            code: c,
            label: `#${c} • ${formatVND(o.totalAmount)} • ${statusText}`,
            status: statusText,
            isUserOrder: true,
          });
        }
      });
    }

    // 2. Bổ sung mã đơn từ URL nếu chưa tồn tại trong danh sách đơn của người dùng
    if (urlOrderCode && !list.some((item) => item.code.toLowerCase() === urlOrderCode.toLowerCase())) {
      list.push({
        code: urlOrderCode,
        label: `#${urlOrderCode} • Đơn hàng chỉ định`,
        status: 'Chỉ định',
        isUserOrder: true,
      });
    }

    // 3. Bổ sung mã đơn người dùng tự nhập nếu chưa nằm trong danh sách
    if (
      orderCode &&
      !list.some((item) => item.code.toLowerCase() === orderCode.toLowerCase())
    ) {
      list.push({
        code: orderCode,
        label: `#${orderCode} • Mã đơn đã chọn`,
        status: 'Tự nhập',
        isUserOrder: true,
      });
    }

    return list;
  }, [userOrders, urlOrderCode, orderCode]);

  /**
   * Tải danh sách tin nhắn từ Support API cho mã đơn hàng đang chọn (chỉ chạy khi đã đăng nhập).
   * Kiểm tra tin nhắn cuối cùng để tránh re-render dư thừa và tự cuộn khi người dùng ở gần cuối khung chat.
   */
  const fetchMessages = async (isInitialOrManual = false) => {
    if (!user || !orderCode) return;
    try {
      const res = await fetch(`/api/support?orderCode=${encodeURIComponent(orderCode)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.success && Array.isArray(data.data)) {
        const incoming: SupportMessage[] = data.data;

        setMessages((prev) => {
          // Bỏ qua cập nhật state nếu số lượng và ID tin nhắn cuối không thay đổi
          if (
            prev.length === incoming.length &&
            prev.length > 0 &&
            prev[prev.length - 1].id === incoming[incoming.length - 1].id
          ) {
            return prev;
          }
          if (prev.length === 0 && incoming.length === 0) {
            return prev;
          }

          // Chỉ tự động cuộn xuống đáy khi mở lần đầu/bấm làm mới hoặc người dùng đang xem gần cuối
          const el = messagesContainerRef.current;
          const wasNearBottom = el ? el.scrollHeight - el.scrollTop - el.clientHeight < 120 : true;

          if (isInitialOrManual || wasNearBottom) {
            setTimeout(() => {
              scrollToBottom(!isInitialOrManual);
            }, 60);
          }

          return incoming;
        });
      }
    } catch (e) {
      console.error('Error loading chat messages:', e);
    } finally {
      setLoadingMessages(false);
    }
  };

  // Tự động polling tin nhắn mỗi 3,5 giây khi người dùng đã đăng nhập và đang chọn một mã đơn hàng
  useEffect(() => {
    if (!user || !orderCode) {
      setMessages([]);
      setLoadingMessages(false);
      return;
    }
    setLoadingMessages(true);
    fetchMessages(true);
    const interval = setInterval(() => {
      fetchMessages(false);
    }, 3500);
    return () => clearInterval(interval);
  }, [user?.id, orderCode]);

  /**
   * Xử lý khi người dùng thay đổi lựa chọn trong dropdown mã đơn hàng.
   * Nếu chọn mục tự nhập thì mở modal, ngược lại chuẩn hóa mã đơn và focus ô nhập tin nhắn.
   */
  const handleDropdownChange = (val: string) => {
    if (val === '__MANUAL_INPUT__') {
      setShowCustomModal(true);
      return;
    }
    const clean = val.trim().replace(/^#+/, '');
    setOrderCode(clean);
    setCustomError('');
    if (clean) {
      setTimeout(() => inputRef.current?.focus(), 150);
    }
  };

  /**
   * Xác nhận mã đơn hàng tự nhập trong modal; kiểm tra không được để trống.
   */
  const handleConfirmCustomCode = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = customCodeInput.trim().replace(/^#+/, '');
    if (!clean) {
      setCustomError('Vui lòng nhập mã đơn hàng hợp lệ');
      return;
    }
    setOrderCode(clean);
    setShowCustomModal(false);
    setCustomCodeInput('');
    setCustomError('');
    setTimeout(() => inputRef.current?.focus(), 150);
  };

  /**
   * Gửi tin nhắn hỗ trợ (hoặc khiếu nại) lên `/api/support` cho đơn hàng đang chọn.
   */
  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanMsg = inputText.trim();
    if (!cleanMsg || isSending) return;

    // Bắt buộc phải chọn mã đơn hàng trước khi gửi tin nhắn
    if (!orderCode) {
      alert('Vui lòng chọn mã đơn hàng trong dropdown trước khi gửi tin nhắn hỗ trợ!');
      return;
    }

    const senderName = user?.fullName || user?.username || 'Khách hàng';

    setIsSending(true);
    try {
      const res = await fetch('/api/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderCode: orderCode.trim(),
          userId: user?.id || null,
          senderRole: 'customer',
          senderName,
          message: cleanMsg,
          isComplaint: Boolean(isComplaint),
        }),
      });

      const data = await res.json();
      if (data.success && data.data) {
        // Nối tin nhắn mới vào danh sách, xóa nội dung ô nhập và đặt lại cờ khiếu nại
        setMessages((prev) => [...prev, data.data]);
        setInputText('');
        setIsComplaint(false);
        setTimeout(() => {
          scrollToBottom(true);
        }, 50);
      } else {
        alert(data.message || 'Không thể gửi tin nhắn.');
      }
    } catch (err) {
      console.error('Error sending message:', err);
    } finally {
      setIsSending(false);
      inputRef.current?.focus();
    }
  };

  // Tìm thông tin nhãn trạng thái của mã đơn đang được chọn trong dropdown
  const activeItem = dropdownOptions.find(
    (item) => item.code.toLowerCase() === orderCode.toLowerCase()
  );

  return (
    <div className="min-h-screen bg-[#FFFAF0] py-8 sm:py-10 pb-24 sm:pb-10">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Phần tiêu đề giới thiệu trang hỗ trợ */}
        <div className="text-center max-w-2xl mx-auto space-y-2">
          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-[#0f172a] tracking-tight">
            Tư Vấn & Hỗ Trợ Đơn Hàng NooNee
          </h1>
          <p className="text-[14px] sm:text-[15px] text-[#41454d] leading-relaxed">
            Chọn mã đơn hàng để kết nối trực tiếp với đội ngũ Chăm sóc khách hàng NooNee, giải đáp thắc mắc và xử lý đơn hàng nhanh chóng.
          </p>
        </div>

        {/* Bố cục chính 2 cột: Thông tin quán (trái) & Khung chat hỗ trợ (phải) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-start">
          {/* Cột trái: Thông tin các cơ sở nhà hàng & hotline liên hệ trực tiếp */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white rounded-[10px] border border-[#dddddd] p-5 sm:p-6 shadow-xs space-y-4">
              <h2 className="text-base font-bold text-[#181d26] pb-3 border-b border-[#dddddd] flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#A30029]" />
                Thông tin nhà hàng NooNee
              </h2>

              <div className="space-y-3.5 text-[13px] text-[#41454d]">
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-[6px] bg-red-50 flex items-center justify-center shrink-0 mt-0.5 text-[#A30029]">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <div className="space-y-1">
                    <strong className="block text-[#181d26]">Hệ thống cơ sở NooNee:</strong>
                    <div className="text-[12px]">
                      <span className="font-semibold text-[#181d26]">Cơ sở 1:</span> 120 Yên Lãng, Đống Đa, Hà Nội
                    </div>
                    <div className="text-[12px]">
                      <span className="font-semibold text-[#181d26]">Cơ sở 2:</span> 269 Cầu Giấy, Quan Hoa, Cầu Giấy, Hà Nội
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-[6px] bg-red-50 flex items-center justify-center shrink-0 mt-0.5 text-[#A30029]">
                    <Phone className="w-4 h-4" />
                  </div>
                  <div>
                    <strong className="block text-[#181d26]">Hotline khẩn cấp:</strong>
                    <a href="tel:0943190609" className="text-[#A30029] font-bold text-[14px] hover:underline">
                      0943.190.609
                    </a>
                    <span className="block text-[11px] text-[#9297a0]">Hỗ trợ nhanh các đơn gấp</span>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-[6px] bg-red-50 flex items-center justify-center shrink-0 mt-0.5 text-[#A30029]">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div>
                    <strong className="block text-[#181d26]">Khung giờ phục vụ:</strong>
                    <span>08:00 - 22:30 (Mỗi ngày)</span>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-[6px] bg-red-50 flex items-center justify-center shrink-0 mt-0.5 text-[#A30029]">
                    <Mail className="w-4 h-4" />
                  </div>
                  <div>
                    <strong className="block text-[#181d26]">Hòm thư điện tử:</strong>
                    <span>hotro@nooneefood.vn</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Cột phải: Khu vực chat hỗ trợ trực tuyến theo đơn hàng */}
          <div className="lg:col-span-8">
            <div className="bg-white rounded-[10px] border border-[#dddddd] shadow-sm overflow-hidden flex flex-col h-[600px] sm:h-[640px]">
              {/* Thanh tiêu đề cửa sổ chat hiển thị trạng thái kết nối và nút tải lại */}
              <div className="p-3.5 sm:p-4 bg-gradient-to-r from-[#181d26] to-[#262c36] text-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-[#A30029] text-white flex items-center justify-center font-bold text-sm shrink-0 shadow-xs">
                    <Headphones className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-semibold text-[14px] sm:text-[15px] !text-white text-white truncate flex items-center gap-2">
                      <span>NooNee CSKH Trực Tuyến</span>
                      {orderCode ? (
                        <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                          Trực tuyến
                        </span>
                      ) : (
                        <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          Chưa chọn đơn
                        </span>
                      )}
                    </h3>
                  </div>
                </div>

                {orderCode && (
                  <button
                    type="button"
                    onClick={() => fetchMessages(true)}
                    disabled={loadingMessages}
                    className="p-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-[6px] transition cursor-pointer"
                    title="Tải lại tin nhắn"
                  >
                    <RefreshCw className={`w-4 h-4 ${loadingMessages ? 'animate-spin' : ''}`} />
                  </button>
                )}
              </div>

              {/* Thanh dropdown chọn mã đơn hàng luôn hiển thị ở đầu khung chat */}
              <div className="bg-[#f8fafc] px-3.5 sm:px-4 py-2.5 border-b border-[#dddddd] flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 flex-1 min-w-0 w-full">
                  <div className="flex items-center gap-1.5 shrink-0 text-[#181d26] font-bold text-[12px] sm:text-[13px]">
                    <Receipt className="w-4 h-4 text-[#A30029]" />
                    <span>Chọn mã đơn:</span>
                  </div>

                  <select
                    value={orderCode || ''}
                    onChange={(e) => handleDropdownChange(e.target.value)}
                    className="w-full min-w-0 sm:flex-1 h-9 px-3 bg-white border border-[#dddddd] rounded-[6px] text-[12px] sm:text-[13px] font-medium text-[#181d26] focus:outline-none focus:border-[#A30029] focus:ring-1 focus:ring-[#A30029] cursor-pointer shadow-2xs truncate"
                  >
                    <option value="">
                      {!user
                        ? '-- Đăng nhập để chọn đơn hàng của bạn --'
                        : userOrders.length === 0
                          ? '-- Bạn chưa có đơn hàng nào --'
                          : '-- Bấm để chọn đơn hàng của bạn --'}
                    </option>
                    {dropdownOptions.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.label}
                      </option>
                    ))}
                    <option value="__MANUAL_INPUT__">✏️ Tự nhập mã đơn khác...</option>
                  </select>
                </div>

                {orderCode && activeItem?.status && (
                  <span className="shrink-0 px-2.5 py-1 rounded-full bg-red-50 text-[#A30029] font-bold text-[11px] border border-red-200 shadow-2xs">
                    {activeItem.status}
                  </span>
                )}
              </div>

              {/* Phần thân khung chat: hiển thị lời nhắc chọn đơn hoặc danh sách tin nhắn */}
              {!orderCode ? (
                /* Màn hình hướng dẫn khi chưa có mã đơn hàng nào được chọn */
                <div className="flex-1 p-6 sm:p-8 flex flex-col items-center justify-center text-center bg-[#fcfbf9]/80 space-y-3.5">
                  <div className="w-14 h-14 rounded-2xl bg-red-50 text-[#A30029] flex items-center justify-center mx-auto shadow-xs border border-red-100">
                    <Receipt className="w-7 h-7 stroke-1" />
                  </div>
                  <div className="max-w-md space-y-1.5">
                    <h3 className="text-base sm:text-lg font-bold text-[#0f172a]">
                      Vui lòng chọn đơn hàng cần hỗ trợ
                    </h3>
                    <p className="text-[13px] text-[#555a64] leading-relaxed">
                      {!user
                        ? 'Bạn chưa đăng nhập. Vui lòng đăng nhập để xem danh sách các đơn bạn đã đặt, hoặc tự nhập mã đơn hàng của bạn.'
                        : userOrders.length === 0
                          ? 'Tài khoản của bạn hiện chưa có đơn hàng nào. Bạn có thể tự nhập mã đơn nếu có để kết nối CSKH.'
                          : 'Vui lòng bấm vào menu "Chọn mã đơn" ở trên để chọn đơn hàng bạn cần hỗ trợ trước khi gửi tin nhắn.'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap justify-center">
                    {!user && (
                      <Link
                        href="/login?redirect=/contact"
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#A30029] text-white hover:bg-[#850021] text-[12px] font-semibold shadow-2xs transition cursor-pointer"
                      >
                        Đăng nhập tài khoản
                      </Link>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowCustomModal(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white border border-[#dddddd] hover:border-[#A30029] text-[#181d26] hover:text-[#A30029] text-[12px] font-semibold shadow-2xs transition cursor-pointer"
                    >
                      <Edit className="w-3.5 h-3.5 text-[#A30029]" />
                      <span>Nhập mã đơn của bạn</span>
                    </button>
                  </div>
                </div>
              ) : (
                /* Khu vực danh sách tin nhắn (hoạt động khi đã chọn mã đơn hàng) */
                <div ref={messagesContainerRef} className="flex-1 p-4 overflow-y-auto space-y-3.5 bg-[#fcfbf9]/60">
                  {loadingMessages && messages.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-gray-400 text-[13px] gap-2">
                      <Loader2 className="w-5 h-5 animate-spin text-[#A30029]" />
                      <span>Đang tải tin nhắn hỗ trợ cho đơn #{orderCode}...</span>
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-2 text-gray-400">
                      <MessageSquare className="w-10 h-10 text-gray-300" />
                      <p className="text-[13px] text-[#555a64] font-medium">
                        Bạn đang kết nối hỗ trợ cho đơn hàng <strong className="text-[#0f172a]">#{orderCode}</strong>
                      </p>
                      <p className="text-[12px] text-[#9297a0] max-w-sm">
                        Hãy nhập câu hỏi, yêu cầu hoặc phản hồi chất lượng món ăn bên dưới để nhân viên NooNee phản hồi bạn ngay.
                      </p>
                    </div>
                  ) : (
                    messages.map((m) => {
                      const isAdmin = m.senderRole === 'admin';
                      return (
                        <div
                          key={m.id}
                          className={`flex flex-col ${isAdmin ? 'items-start' : 'items-end'}`}
                        >
                          <div className="flex items-center gap-1.5 mb-1 px-1">
                            <span className={`text-[11px] font-semibold ${isAdmin ? 'text-[#A30029]' : 'text-[#181d26]'}`}>
                              {isAdmin ? 'NooNee CSKH' : m.senderName}
                            </span>
                            <span className="text-[10px] text-gray-400">
                              {formatDate(m.createdAt)}
                            </span>
                          </div>

                          <div
                            className={`max-w-md sm:max-w-lg p-3 rounded-[8px] text-[13px] leading-relaxed shadow-2xs ${isAdmin
                              ? 'bg-white border border-[#dddddd] text-[#181d26] rounded-tl-xs'
                              : m.isComplaint
                                ? 'bg-[#fff1f2] border border-[#fecdd3] text-[#A30029] rounded-tr-xs font-medium'
                                : 'bg-[#A30029] text-white rounded-tr-xs'
                              }`}
                          >
                            {m.isComplaint && (
                              <div className="flex items-center gap-1 text-[11px] font-bold text-[#A30029] mb-1">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                <span>KHIẾU NẠI ĐƠN HÀNG</span>
                              </div>
                            )}
                            <p className="whitespace-pre-wrap break-words">{m.message}</p>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* Form nhập tin nhắn và tùy chọn đánh dấu khiếu nại (khóa khi chưa chọn mã đơn) */}
              <form onSubmit={handleSendMessage} className="p-3 sm:p-3.5 bg-white border-t border-[#dddddd] space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    ref={inputRef}
                    type="text"
                    required
                    disabled={!orderCode}
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    placeholder={
                      orderCode
                        ? `Nhập nội dung cần hỗ trợ cho đơn #${orderCode}...`
                        : '⚠️ Vui lòng chọn mã đơn hàng trong dropdown ở trên để nhắn tin...'
                    }
                    className="flex-1 h-10 px-3.5 bg-white border border-[#dddddd] rounded-[6px] text-[13px] text-[#181d26] focus:outline-none focus:border-[#A30029] focus:ring-1 focus:ring-[#A30029] transition disabled:bg-gray-100 disabled:text-gray-400 disabled:cursor-not-allowed"
                  />

                  <button
                    type="submit"
                    disabled={!orderCode || isSending || !inputText.trim()}
                    className="h-10 px-4 sm:px-5 bg-[#A30029] hover:bg-[#850021] active:bg-[#6e001b] text-white text-[13px] font-semibold rounded-[6px] transition flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shadow-xs shrink-0"
                  >
                    {isSending ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <>
                        <span>Gửi</span>
                        <Send className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                </div>

                {/* Hộp kiểm đánh dấu tin nhắn là khiếu nại chất lượng món/đơn hàng */}
                <div className="flex items-center justify-between text-[11px] text-[#555a64] px-1">
                  <label className={`flex items-center gap-1.5 select-none ${!orderCode ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}>
                    <input
                      type="checkbox"
                      disabled={!orderCode}
                      checked={isComplaint}
                      onChange={(e) => setIsComplaint(e.target.checked)}
                      className="accent-[#A30029] rounded"
                    />
                    <span className={isComplaint ? 'text-[#A30029] font-semibold' : ''}>
                      Đánh dấu đây là khiếu nại chất lượng món / đơn hàng
                    </span>
                  </label>

                  <span className="text-[10px] text-gray-400 hidden sm:inline">
                    {orderCode ? 'Nhấn Enter để gửi' : 'Bắt buộc chọn mã đơn hàng trước khi gửi'}
                  </span>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>

      {/* Modal tự nhập mã đơn hàng khi người dùng chọn 'Tự nhập mã đơn khác' */}
      {showCustomModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-[#dddddd] shadow-xl max-w-sm w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#dddddd] pb-3">
              <h3 className="font-bold text-[#0f172a] text-[15px] flex items-center gap-1.5">
                <Receipt className="w-4 h-4 text-[#A30029]" />
                <span>Nhập mã đơn hàng</span>
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowCustomModal(false);
                  setCustomError('');
                }}
                className="text-gray-400 hover:text-gray-600 text-lg leading-none cursor-pointer"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleConfirmCustomCode} className="space-y-3">
              <div>
                <label className="block text-[12px] font-bold text-[#181d26] mb-1">
                  Mã đơn hàng:
                </label>
                <input
                  type="text"
                  autoFocus
                  value={customCodeInput}
                  onChange={(e) => {
                    setCustomCodeInput(e.target.value);
                    setCustomError('');
                  }}
                  placeholder="Ví dụ: NOONEE12345678"
                  className="w-full h-10 px-3 bg-white border border-[#dddddd] rounded-[6px] text-[13px] text-[#181d26] focus:outline-none focus:border-[#A30029] font-mono uppercase placeholder:normal-case placeholder:font-sans"
                />
                {customError && (
                  <p className="text-[11px] text-[#A30029] font-medium mt-1">{customError}</p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#f1f1f1]">
                <button
                  type="button"
                  onClick={() => {
                    setShowCustomModal(false);
                    setCustomError('');
                  }}
                  className="px-3.5 py-2 text-[12px] font-medium text-gray-600 hover:bg-gray-100 rounded-[6px] transition cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-[#A30029] hover:bg-[#850021] text-white text-[12px] font-bold rounded-[6px] transition cursor-pointer shadow-xs"
                >
                  Xác nhận
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Component trang `/contact` được bọc trong `Suspense` để sử dụng `useSearchParams()`.
 */
export default function ContactPage() {
  return (
    <Suspense fallback={<div className="p-16 text-center text-[14px] text-gray-400">Đang kết nối trung tâm hỗ trợ...</div>}>
      <ContactChatContent />
    </Suspense>
  );
}
