'use client';

/**
 * Trang Chi tiết & Theo dõi Đơn hàng (`/orders/[orderCode]`) của NooNee Food.
 * Chức năng:
 * - Theo dõi tiến trình đơn hàng theo thời gian thực (tự động polling mỗi 5 giây khi đơn chưa hoàn tất/hủy).
 * - Hiển thị thông tin người nhận, chi tiết thanh toán (tạm tính, phí ship, ưu đãi, số dư ví) và danh sách món ăn.
 * - Hỗ trợ thanh toán lại qua VietQR, hủy đơn chủ động (khi trạng thái là `Pending`), chat hỗ trợ/khiếu nại và đánh giá sao từng món ăn sau khi hoàn thành đơn.
 */

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import {
  CiCircleChevLeft as ArrowLeft,
  CiCircleCheck as CheckCircle2,
  CiClock2 as Clock,
  CiDeliveryTruck as Truck,
  CiBowlNoodles as CookingPot,
  CiBarcode as QrCode,
  CiMapPin as MapPin,
  CiFileOn as FileText,
  CiRedo as Loader2,
  CiChat1 as MessageSquare,
  CiWarning as AlertTriangle,
  CiPaperplane as Send,
  CiStar as Star,
  CiCircleRemove as X,
  CiWarning as ShieldAlert,
  CiEdit as Edit3,
  CiUser as Users,
} from 'react-icons/ci';
import { Order, SupportMessage, Review } from '@/types';
import { formatVND, formatDate } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';

/**
 * Component trang theo dõi chi tiết một đơn hàng dựa trên `orderCode` trên URL.
 */
export default function OrderTrackingPage() {
  const params = useParams();
  const orderCode = params.orderCode as string;
  const { user, isLoading: authLoading, getAuthHeader } = useAuth();

  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);

  // Trạng thái hộp thoại chat hỗ trợ & khiếu nại
  const [showChat, setShowChat] = useState(false);
  const [chatMessages, setMessages] = useState<SupportMessage[]>([]);
  const [chatText, setChatText] = useState('');
  const [isComplaint, setIsComplaint] = useState(false);
  const [isSendingChat, setIsSendingChat] = useState(false);

  // Trạng thái hủy đơn chủ động của khách hàng (chỉ cho phép khi bếp chưa chế biến)
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReasonInput, setCancelReasonInput] = useState('');
  const [isCancellingOrder, setIsCancellingOrder] = useState(false);
  const [cancelError, setCancelError] = useState('');

  // Trạng thái hiển thị banner chúc mừng thanh toán VietQR thành công
  const [showPaymentSuccessBanner, setShowPaymentSuccessBanner] = useState(false);

  // Loại bỏ các món trùng productId để mỗi món trong đơn chỉ đánh giá một lần
  const uniqueReviewableItems = React.useMemo(() => {
    if (!order?.items) return [];
    const map = new Map<number, (typeof order.items)[0]>();
    for (const item of order.items) {
      if (!map.has(item.productId)) {
        map.set(item.productId, item);
      }
    }
    return Array.from(map.values());
  }, [order?.items]);

  const reviewProductIdsKey = React.useMemo(
    () => uniqueReviewableItems.map((it) => it.productId).join(','),
    [uniqueReviewableItems]
  );

  // Trạng thái đánh giá sao, bình luận và chế độ sửa cho từng món theo productId
  const [reviewRatings, setReviewRatings] = useState<{ [key: number]: number }>({});
  const [reviewComments, setReviewComments] = useState<{ [key: number]: string }>({});
  const [existingReviews, setExistingReviews] = useState<{ [key: number]: Review }>({});
  const [editingItem, setEditingItem] = useState<{ [key: number]: boolean }>({});
  const [reviewSubmitting, setReviewSubmitting] = useState<{ [key: number]: boolean }>({});

  /** Tải thông tin chi tiết đơn hàng từ API khi người dùng đã đăng nhập. */
  const fetchOrder = React.useCallback(async () => {
    if (!user || !orderCode) return;
    try {
      const res = await fetch(`/api/orders/${orderCode}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.success) {
        setOrder(data.data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [orderCode, user]);

  // Nạp đơn hàng lần đầu sau khi xác thực người dùng hoàn tất
  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setOrder(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    fetchOrder();
  }, [authLoading, user?.id, orderCode, fetchOrder]);

  // Tự động cập nhật trạng thái đơn hàng mỗi 5 giây khi đơn chưa Hoàn thành hoặc Đã hủy
  useEffect(() => {
    if (authLoading || !user || !orderCode) return;
    if (order?.status === 'Completed' || order?.status === 'Cancelled') return;
    const timer = setInterval(fetchOrder, 5000);
    return () => clearInterval(timer);
  }, [authLoading, user?.id, orderCode, order?.status, fetchOrder]);

  // Kiểm tra query param `paymentSuccess=true` để bật banner xác nhận thanh toán
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('paymentSuccess') === 'true') {
        setShowPaymentSuccessBanner(true);
      }
    }
  }, []);

  // Tải các đánh giá đã tồn tại của người dùng cho từng món sau khi đơn hàng Hoàn thành
  const fetchOrderReviews = React.useCallback(async () => {
    if (!user || order?.status !== 'Completed' || !uniqueReviewableItems.length || !orderCode) return;
    for (const item of uniqueReviewableItems) {
      try {
        const res = await fetch(`/api/reviews?productId=${item.productId}&orderCode=${orderCode}`);
        if (!res.ok) continue;
        const data = await res.json();
        if (data.success && data.data?.userReview) {
          setExistingReviews((prev) => ({ ...prev, [item.productId]: data.data.userReview }));
          setReviewRatings((prev) => ({ ...prev, [item.productId]: data.data.userReview.rating }));
          setReviewComments((prev) => ({ ...prev, [item.productId]: data.data.userReview.comment }));
        }
      } catch (e) {
        console.error(e);
      }
    }
  }, [user?.id, order?.status, orderCode, reviewProductIdsKey]);

  // Kích hoạt tải danh sách đánh giá khi đơn chuyển sang trạng thái Completed
  useEffect(() => {
    if (user && order?.status === 'Completed' && reviewProductIdsKey) {
      fetchOrderReviews();
    }
  }, [user?.id, order?.status, orderCode, reviewProductIdsKey, fetchOrderReviews]);

  // Tải lịch sử tin nhắn hỗ trợ/khiếu nại của đơn hàng
  const fetchChatMessages = React.useCallback(async () => {
    if (!user || !orderCode) return;
    try {
      const res = await fetch(`/api/support?orderCode=${orderCode}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.success) {
        setMessages(data.data || []);
      }
    } catch (e) {
      console.error(e);
    }
  }, [user, orderCode]);

  // Polling tin nhắn hỗ trợ mỗi 3,5 giây trong thời gian hộp thoại chat đang mở
  useEffect(() => {
    if (showChat && user && orderCode) {
      fetchChatMessages();
      const interval = setInterval(fetchChatMessages, 3500);
      return () => clearInterval(interval);
    }
  }, [showChat, user?.id, orderCode, fetchChatMessages]);

  /** Gửi tin nhắn hỗ trợ hoặc khiếu nại mới từ khách hàng tới API `/api/support`. */
  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatText.trim() || !user) return;

    setIsSendingChat(true);
    try {
      const customerName = user.fullName || user.username || order?.customerName || 'Khách hàng';
      const userId = user.id || order?.userId;

      const res = await fetch('/api/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderCode,
          userId,
          senderRole: 'customer',
          senderName: customerName,
          message: chatText.trim(),
          isComplaint,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setChatText('');
        setIsComplaint(false);
        fetchChatMessages();
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsSendingChat(false);
    }
  };

  /**
   * Kiểm tra dữ liệu và gửi đánh giá sao + nhận xét cho một món ăn trong đơn hàng.
   * Yêu cầu nhận xét tối thiểu 5 ký tự và gửi kèm header xác thực.
   */
  const handleItemReview = async (productId: number, productName: string) => {
    const rating = reviewRatings[productId] || 5;
    const comment = reviewComments[productId] || '';

    if (comment.trim().length < 5) {
      alert('Vui lòng nhập lời nhận xét có ít nhất 5 ký tự');
      return;
    }

    setReviewSubmitting((prev) => ({ ...prev, [productId]: true }));
    try {
      const customerName = user?.fullName || user?.username || order?.customerName || 'Khách hàng';
      const userId = user?.id || order?.userId;

      const authHeaders = getAuthHeader ? getAuthHeader() : {};
      const res = await fetch('/api/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          productId,
          userId,
          customerName,
          rating,
          comment: comment.trim(),
          orderCode,
        }),
      });

      const data = await res.json();
      if (data.success && data.data) {
        setExistingReviews((prev) => ({ ...prev, [productId]: data.data }));
        setEditingItem((prev) => ({ ...prev, [productId]: false }));
      } else {
        alert(data.message || 'Không thể gửi đánh giá');
      }
    } catch (e) {
      console.error(e);
      alert('Có lỗi xảy ra khi gửi đánh giá');
    } finally {
      setReviewSubmitting((prev) => ({ ...prev, [productId]: false }));
    }
  };

  /**
   * Gửi yêu cầu hủy đơn hàng chủ động từ khách hàng (`PATCH /api/orders/[orderCode]`).
   * Chỉ áp dụng khi đơn đang ở trạng thái `Pending` và cập nhật lại giao diện sau khi hủy thành công.
   */
  const handleCustomerCancelOrder = async () => {
    if (!order) return;
    setIsCancellingOrder(true);
    setCancelError('');
    try {
      const res = await fetch(`/api/orders/${order.orderCode}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify({
          status: 'Cancelled',
          action: 'cancel',
          cancelReason: cancelReasonInput.trim() || 'Khách hàng chủ động hủy đơn',
        }),
      });
      const data = await res.json();
      if (!data.success) {
        throw new Error(data.message || 'Không thể hủy đơn hàng này.');
      }
      setShowCancelModal(false);
      setCancelReasonInput('');
      fetchOrder();
    } catch (err: any) {
      setCancelError(err.message || 'Có lỗi xảy ra khi hủy đơn.');
    } finally {
      setIsCancellingOrder(false);
    }
  };

  // Hiển thị trạng thái đang tải dữ liệu hoặc đang kiểm tra đăng nhập
  if (loading || authLoading) {
    return (
      <div className="max-w-xl mx-auto px-4 py-24 text-center space-y-4">
        <Loader2 className="w-8 h-8 animate-spin text-[#A30029] mx-auto" />
        <p className="text-[14px] text-[#41454d]">Đang tải trạng thái đơn hàng...</p>
      </div>
    );
  }

  // Bảo vệ quyền riêng tư: yêu cầu đăng nhập mới được xem chi tiết đơn hàng
  if (!user) {
    return (
      <div className="max-w-xl mx-auto px-4 py-24 text-center space-y-4">
        <h2 className="text-xl font-bold text-[#181d26]">Vui lòng đăng nhập để xem đơn hàng</h2>
        <p className="text-[13px] text-[#41454d]">
          Để bảo vệ thông tin đơn hàng <strong>#{orderCode}</strong>, bạn cần đăng nhập bằng tài khoản đã đặt đơn.
        </p>
        <div className="flex items-center justify-center gap-3 pt-2">
          <Link
            href={`/login?redirect=${encodeURIComponent(`/orders/${orderCode}`)}`}
            className="px-5 py-2.5 bg-[#A30029] hover:bg-[#850021] text-white text-[13px] font-semibold rounded-[6px] transition"
          >
            Đăng nhập ngay
          </Link>
          <Link href="/orders" className="text-[13px] text-[#A30029] hover:underline">
            Quay lại danh sách đơn hàng
          </Link>
        </div>
      </div>
    );
  }

  // Trường hợp không tìm thấy đơn hàng hoặc không có quyền truy cập
  if (!order) {
    return (
      <div className="max-w-xl mx-auto px-4 py-24 text-center space-y-4">
        <h2 className="text-xl font-normal text-[#181d26]">Không tìm thấy đơn hàng</h2>
        <Link href="/orders" className="text-[13px] text-[#A30029] hover:underline">
          Quay lại danh sách đơn hàng
        </Link>
      </div>
    );
  }

  // Cấu hình 4 bước tiến trình xử lý đơn hàng hiển thị trên thanh trạng thái
  const steps = [
    { key: 'Pending', label: 'Tiếp nhận', icon: Clock, desc: 'Đã nhận đơn' },
    { key: 'Processing', label: 'Chế biến', icon: CookingPot, desc: 'Bếp đang nấu' },
    { key: 'Delivering', label: 'Đang giao', icon: Truck, desc: 'Shipper đang giao' },
    { key: 'Completed', label: 'Hoàn thành', icon: CheckCircle2, desc: 'Đã giao món' },
  ];

  /** Quy đổi trạng thái đơn hàng hiện tại thành chỉ số bước (0-3) trên thanh tiến trình. */
  const getStepIndex = (status: string) => {
    switch (status) {
      case 'Pending':
        return 0;
      case 'Processing':
        return 1;
      case 'Delivering':
        return 2;
      case 'Completed':
        return 3;
      default:
        return 0;
    }
  };

  const currentStep = getStepIndex(order.status);

  return (
    <div className="bg-white min-h-screen py-6 sm:py-10 pb-20 md:pb-10">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6 sm:space-y-8">
        {/* Phần đầu trang: mã đơn hàng, nhãn trạng thái thanh toán/đơn nhóm và các nút thao tác */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-[#dddddd] gap-4">
          <div className="flex items-start sm:items-center gap-3">
            <Link
              href="/orders"
              className="p-2 text-[#41454d] hover:text-[#A30029] bg-white border border-[#dddddd] rounded-[6px] transition shrink-0 mt-0.5 sm:mt-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-normal text-[#181d26]">
                  Đơn hàng <span className="text-[#A30029] font-bold">#{order.orderCode}</span>
                </h1>
                {order.status === 'Cancelled' ? (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-[4px] border bg-[#fff1f2] text-[#A30029] border-[#fecdd3]">
                    Đã hủy đơn
                  </span>
                ) : (
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-[4px] border ${
                      order.paymentStatus === 'Paid'
                        ? 'bg-[#f8fafc] text-[#006400] border-[#39bf45]'
                        : 'bg-[#fff1f2] text-[#A30029] border-[#fecdd3]'
                    }`}
                  >
                    {order.paymentStatus === 'Paid' ? 'Đã thanh toán' : 'Chưa thanh toán'}
                  </span>
                )}
                {order.groupCode && (
                  <Link
                    href={`/group/${order.groupCode}`}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-[4px] border bg-[#fee2e2] text-[#A30029] border-[#fecdd3] hover:bg-[#fecdd3] transition"
                  >
                    <Users className="w-3 h-3" /> Đơn nhóm #{order.groupCode}
                  </Link>
                )}
              </div>
              <p className="text-[12px] sm:text-[13px] text-[#41454d] mt-0.5">
                Thời gian đặt: {formatDate(order.createdAt)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Liên kết mở trang chat trực tiếp với quán kèm mã đơn hàng */}
            <Link
              href={`/contact?orderCode=${encodeURIComponent(order.orderCode)}`}
              className="h-9 sm:h-10 px-3 sm:px-3.5 bg-white border border-[#A30029] text-[#A30029] hover:bg-[#fff1f2] rounded-[6px] text-[12px] sm:text-[13px] font-semibold flex items-center gap-1.5 transition shadow-xs"
            >
              <MessageSquare className="w-4 h-4" />
              <span>Cần hỗ trợ? (Chat quán)</span>
            </Link>

            {/* Nút hủy đơn hàng (chỉ hiển thị khi bếp chưa chế biến và đúng chủ đơn nếu là đơn nhóm) */}
            {order.status === 'Pending' && (!order.groupCode || (user && order.userId === user.id)) && (
              <button
                type="button"
                onClick={() => {
                  setShowCancelModal(true);
                  setCancelReasonInput('');
                  setCancelError('');
                }}
                className="h-9 sm:h-10 px-3 sm:px-3.5 bg-white border border-gray-300 text-[#41454d] hover:text-[#A30029] hover:border-red-300 hover:bg-red-50 rounded-[6px] text-[12px] sm:text-[13px] font-semibold flex items-center gap-1.5 transition shadow-xs cursor-pointer"
              >
                <X className="w-4 h-4 text-red-500" />
                <span>Hủy đơn</span>
              </button>
            )}

            {order.status !== 'Cancelled' && order.paymentStatus === 'Unpaid' && order.paymentMethod === 'Sepay' && (
              <Link
                href={`/payment/${order.orderCode}`}
                className="h-9 sm:h-10 px-3.5 sm:px-4 bg-[#A30029] hover:bg-[#850021] active:bg-[#6e001b] text-white rounded-[6px] text-[12px] sm:text-[13px] font-semibold flex items-center gap-1.5 transition shadow-xs"
              >
                <QrCode className="w-4 h-4" />
                <span>Thanh toán VietQR</span>
              </Link>
            )}
          </div>
        </div>

        {/* Banner chúc mừng thanh toán VietQR thành công */}
        {showPaymentSuccessBanner && (
          <div className="bg-[#f0fdf4] border-2 border-[#86efac] rounded-[10px] p-4 sm:p-5 flex items-start justify-between gap-3 shadow-xs animate-in slide-in-from-top duration-300">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-[#16a34a] text-white flex items-center justify-center shrink-0 shadow-xs mt-0.5">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-[#15803d]">
                  🎉 Thanh toán VietQR thành công!
                </h3>
                <p className="text-[13px] text-[#166534]">
                  Hệ thống đã nhận được <strong>{formatVND(order.totalAmount)}</strong> cho đơn hàng <strong>#{order.orderCode}</strong>. Quán đã tiếp nhận và đang tiến hành chuẩn bị món ăn nóng hổi cho bạn!
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowPaymentSuccessBanner(false)}
              className="p-1.5 text-[#166534] hover:text-[#14532d] hover:bg-[#dcfce7] rounded-[6px] transition cursor-pointer shrink-0"
              title="Đóng thông báo"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Thanh tiến trình giao hàng thời gian thực hoặc thông báo hủy đơn & hoàn tiền */}
        {order.status === 'Cancelled' ? (
          <div className="bg-[#fff1f2] rounded-[10px] p-4 sm:p-8 border border-[#fecdd3] space-y-4 shadow-xs">
            <div className="flex items-start gap-3 sm:gap-4">
              <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-[8px] bg-[#A30029] text-white flex items-center justify-center shrink-0 shadow-xs">
                <AlertTriangle className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <div className="flex-1 space-y-1.5">
                <h2 className="text-base sm:text-lg font-bold text-[#A30029]">
                  Đơn hàng này đã bị hủy
                </h2>
                {order.cancelReason ? (
                  <p className="text-[13px] sm:text-[14px] text-[#181d26]">
                    <strong>Lý do từ quán:</strong> {order.cancelReason}
                  </p>
                ) : (
                  <p className="text-[12px] sm:text-[13px] text-[#41454d]">
                    Đơn hàng đã được hủy bởi nhà hàng hoặc theo yêu cầu của quý khách.
                  </p>
                )}

                {order.refundStatus === 'Refunded' && (
                  <div className="mt-3 p-3 bg-white rounded-[6px] border border-[#fecdd3] text-[12px] sm:text-[13px] text-[#166534] font-medium flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[#16a34a] shrink-0" />
                    <span>
                      Số tiền {formatVND(order.totalAmount + (order.walletAmountUsed || 0))} đã được hoàn trả 100% vào <strong>Số Dư Ví NooNee</strong> của bạn. Bạn có thể sử dụng trừ thẳng cho các đơn hàng tiếp theo!
                    </span>
                  </div>
                )}

                {order.couponCode && (
                  <p className="text-[12px] text-[#41454d] mt-1">
                    * Voucher ưu đãi <strong>{order.couponCode}</strong> đã được hoàn lại tài khoản của bạn.
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-white rounded-[10px] p-4 sm:p-8 border border-[#dddddd] space-y-5 sm:space-y-6 shadow-xs">
            <h2 className="text-[15px] sm:text-[16px] font-semibold text-[#181d26]">
              Tiến độ giao hàng thời gian thực
            </h2>

            <div className="grid grid-cols-4 gap-1 sm:gap-4 relative">
              {steps.map((s, idx) => {
                const Icon = s.icon;
                const isFinished = idx <= currentStep;
                const isCurrent = idx === currentStep;

                return (
                  <div key={s.key} className="flex flex-col items-center text-center space-y-1.5 sm:space-y-2">
                    <div
                      className={`w-9 h-9 sm:w-11 sm:h-11 rounded-[6px] flex items-center justify-center transition shadow-xs ${
                        isCurrent
                          ? 'bg-[#A30029] text-white animate-pulse'
                          : isFinished
                          ? 'bg-[#fff1f2] border border-[#fecdd3] text-[#A30029]'
                          : 'bg-[#f8fafc] border border-[#dddddd] text-[#9297a0]'
                      }`}
                    >
                      <Icon className="w-4 h-4 sm:w-5 sm:h-5" />
                    </div>
                    <div>
                      <h4
                        className={`text-[11px] sm:text-[13px] font-medium leading-tight ${
                          isCurrent
                            ? 'text-[#A30029] font-bold'
                            : isFinished
                            ? 'text-[#181d26]'
                            : 'text-[#9297a0]'
                        }`}
                      >
                        {s.label}
                      </h4>
                      <p className="text-[11px] text-[#9297a0] hidden sm:block mt-0.5">
                        {s.desc}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Lưới thông tin chi tiết: địa chỉ nhận món và thông tin thanh toán */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Thông tin người nhận và địa chỉ giao món */}
          <div className="bg-white rounded-[10px] p-6 border border-[#dddddd] space-y-4 text-[13px] shadow-xs">
            <h3 className="text-[14px] font-semibold text-[#181d26] flex items-center gap-2 pb-2 border-b border-[#dddddd]">
              <MapPin className="w-4 h-4 text-[#A30029]" />
              <span>Địa chỉ nhận món</span>
            </h3>
            <div className="space-y-2 text-[#41454d]">
              <div>
                <span className="text-[#9297a0] text-[12px] block">Người nhận:</span>
                <strong className="text-[#181d26] font-semibold">{order.customerName}</strong>
              </div>
              <div>
                <span className="text-[#9297a0] text-[12px] block">Số điện thoại:</span>
                <strong className="text-[#181d26] font-semibold">{order.customerPhone}</strong>
              </div>
              <div>
                <span className="text-[#9297a0] text-[12px] block">Địa chỉ giao:</span>
                <span className="text-[#181d26]">{order.deliveryAddress}</span>
              </div>
              {order.notes && (
                <div>
                  <span className="text-[#9297a0] text-[12px] block">Ghi chú của khách:</span>
                  <span className="text-[#A30029] bg-[#fff1f2] p-2 rounded-[4px] block border border-[#fecdd3] mt-1 font-medium">
                    {order.notes}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Thông tin phương thức, tạm tính, phí giao hàng, ưu đãi và số dư ví */}
          <div className="bg-white rounded-[10px] p-6 border border-[#dddddd] space-y-4 text-[13px] shadow-xs">
            <h3 className="text-[14px] font-semibold text-[#181d26] flex items-center gap-2 pb-2 border-b border-[#dddddd]">
              <FileText className="w-4 h-4 text-[#A30029]" />
              <span>Thông tin thanh toán</span>
            </h3>
            <div className="space-y-2.5 text-[#41454d]">
              <div className="flex justify-between">
                <span>Phương thức:</span>
                <strong className="text-[#181d26] font-semibold">
                  {order.paymentMethod === 'Sepay' 
                    ? 'Chuyển khoản Ngân hàng (Mã VietQR)' 
                    : order.paymentMethod === 'Wallet'
                    ? 'Ví số dư NooNee'
                    : 'Tiền mặt khi nhận hàng (COD)'}
                </strong>
              </div>
              <div className="flex justify-between">
                <span>Trạng thái:</span>
                <strong className={order.paymentStatus === 'Paid' ? 'text-[#006400] font-semibold' : 'text-[#A30029] font-semibold'}>
                  {order.paymentStatus === 'Paid' ? 'Đã thanh toán thành công' : 'Chưa thanh toán'}
                </strong>
              </div>
              {(() => {
                // Tính tổng tiền món ăn từ danh sách chi tiết hoặc suy ngược khi không có items
                const itemsSubtotal = (order.items && order.items.length > 0)
                  ? order.items.reduce((sum, it) => sum + (Number(it.total) || (Number(it.price) * Number(it.quantity)) || 0), 0)
                  : (order.totalAmount + (order.discountAmount || 0));

                // Ưu tiên phí ship lưu rõ trong đơn; nếu thiếu thì suy ra từ tổng thanh toán + ví + giảm giá - tiền món
                const hasExplicitShipping = order.shippingFee !== undefined && order.shippingFee !== null;
                const rawShippingFee = hasExplicitShipping
                  ? Number(order.shippingFee)
                  : Math.max(0, order.totalAmount + (order.walletAmountUsed || 0) + (order.discountAmount || 0) - itemsSubtotal);

                const isFreeshipCoupon = order.couponCode === 'FREESHIP';
                const isFreeShip = rawShippingFee === 0 || isFreeshipCoupon;

                return (
                  <>
                    <div className="flex justify-between">
                      <span>Tạm tính món:</span>
                      <span className="text-[#181d26] font-medium">{formatVND(itemsSubtotal)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Phí giao hàng:</span>
                      {isFreeShip ? (
                        <span className="text-[#16a34a] font-semibold">0₫ (Miễn phí)</span>
                      ) : (
                        <span className="text-[#181d26] font-medium">+ {formatVND(rawShippingFee)}</span>
                      )}
                    </div>
                    {order.discountAmount && order.discountAmount > 0 && !isFreeshipCoupon ? (
                      <div className="flex justify-between text-[#A30029]">
                        <span>Ưu đãi ({order.couponCode || 'Giảm giá'}):</span>
                        <span className="font-semibold">- {formatVND(order.discountAmount)}</span>
                      </div>
                    ) : null}
                  </>
                );
              })()}
              {order.walletAmountUsed && order.walletAmountUsed > 0 ? (
                <div className="flex justify-between text-[#2563eb]">
                  <span>Đã trừ từ số dư ví:</span>
                  <span className="font-semibold">- {formatVND(order.walletAmountUsed)}</span>
                </div>
              ) : null}
              <div className="flex justify-between text-[15px] font-bold text-[#181d26] pt-3 border-t border-[#dddddd]">
                <span>Tổng thanh toán:</span>
                <span className="text-[#A30029] text-lg">{formatVND(order.totalAmount)}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Bảng danh sách món ăn, topping và ghi chú bếp trong đơn hàng */}
        <div className="bg-white rounded-[10px] p-6 sm:p-8 border border-[#dddddd] space-y-4 shadow-xs">
          <h3 className="text-[14px] font-semibold text-[#181d26]">
            Danh sách món ăn trong đơn
          </h3>
          <div className="divide-y divide-[#dddddd] text-[13px]">
            {order.items?.map((item, idx) => (
              <div key={idx} className="py-3.5 first:pt-0 flex justify-between items-start gap-4">
                <div className="space-y-1">
                  <span className="font-semibold text-[#181d26] block text-[14px]">{item.productName}</span>

                  {item.toppings && (
                    <div className="text-[12px] text-[#41454d] flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-[#A30029]">Món thêm:</span>
                      <span className="bg-[#fff1f2] px-2 py-0.5 rounded border border-[#fecdd3] text-[#A30029]">
                        {item.toppings}
                      </span>
                    </div>
                  )}

                  {item.note && (
                    <div className="text-[12px] text-amber-800 bg-amber-50 px-2.5 py-0.5 rounded border border-amber-200 inline-block">
                      <strong>Ghi chú bếp:</strong> &ldquo;{item.note}&rdquo;
                    </div>
                  )}

                  <span className="text-[#9297a0] block text-[12px]">
                    Đơn giá: {formatVND(item.price)}
                  </span>
                </div>

                <div className="text-right shrink-0">
                  <span className="text-[#41454d] mr-4 text-[13px]">x{item.quantity}</span>
                  <span className="font-bold text-[#A30029] text-[15px]">
                    {formatVND(item.total || item.price * item.quantity)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Khu vực đánh giá và chấm sao từng món ăn sau khi giao hàng thành công */}
        <div className="bg-white rounded-[10px] p-6 sm:p-8 border border-[#dddddd] space-y-6 shadow-xs">
          <div className="border-b border-[#dddddd] pb-4">
            <h3 className="text-[16px] font-semibold text-[#181d26] flex items-center gap-2">
              <Star className="w-5 h-5 text-amber-400 fill-amber-400" />
              <span>Đánh giá món ăn sau khi nhận hàng</span>
            </h3>
            <p className="text-[13px] text-[#41454d] mt-1">
              {order.status === 'Completed'
                ? 'Bạn thấy món ăn như thế nào? Hãy chia sẻ số sao và cảm nhận của bạn để giúp quán phục vụ tốt hơn nhé!'
                : 'Mục đánh giá sẽ được mở sau khi đơn hàng được giao thành công.'}
            </p>
          </div>

          {order.status !== 'Completed' ? (
            <div className="p-6 bg-[#f8fafc] rounded-[8px] border border-[#dddddd] text-center space-y-2">
              <Clock className="w-8 h-8 text-[#9297a0] mx-auto opacity-70" />
              <h4 className="text-[14px] font-semibold text-[#181d26]">
                Đơn hàng đang được thực hiện
              </h4>
              <p className="text-[12px] text-[#41454d] max-w-md mx-auto">
                Hiện tại đơn hàng đang ở trạng thái{' '}
                <strong>
                  {order.status === 'Pending'
                    ? 'Chờ tiếp nhận'
                    : order.status === 'Processing'
                    ? 'Đang nấu'
                    : 'Đang giao hàng'}
                </strong>
                . Bạn vui lòng chờ nhận món thành công để gửi đánh giá nhé!
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#dddddd] space-y-6">
              {uniqueReviewableItems.map((item) => {
                const existing = existingReviews[item.productId];
                const isEditing = editingItem[item.productId];
                const currentRating = reviewRatings[item.productId] || 5;
                const currentComment = reviewComments[item.productId] || '';
                const isSubmitting = reviewSubmitting[item.productId];

                return (
                  <div key={item.productId} className="pt-6 first:pt-0 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3.5 bg-[#f8fafc] rounded-[8px] border border-[#dddddd]">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-[6px] bg-[#fff1f2] border border-[#fecdd3] flex items-center justify-center text-[#A30029] shrink-0">
                          <CookingPot className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="text-[11px] font-medium text-[#9297a0] uppercase tracking-wider">Món ăn cần đánh giá</div>
                          <span className="font-semibold text-[#181d26] text-[15px]">
                            {item.productName}
                          </span>
                        </div>
                      </div>
                      {existing && !isEditing ? (
                        <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#006400] bg-[#f0fdf4] border border-[#bbf7d0] px-3 py-1 rounded-[4px] self-start sm:self-auto">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Đã đánh giá
                        </span>
                      ) : null}
                    </div>

                    {existing && !isEditing ? (
                      <div className="bg-[#f8fafc] p-4 rounded-[8px] border border-[#dddddd] space-y-2">
                        <div className="flex items-center gap-1">
                          {[1, 2, 3, 4, 5].map((s) => (
                            <Star
                              key={s}
                              className={`w-4 h-4 ${
                                s <= existing.rating
                                  ? 'fill-amber-400 text-amber-400'
                                  : 'text-gray-300'
                              }`}
                            />
                          ))}
                          <span className="text-[12px] font-bold text-[#A30029] ml-2">
                            {existing.rating} / 5 sao
                          </span>
                        </div>
                        <p className="text-[13px] text-[#181d26] italic">
                          &ldquo;{existing.comment}&rdquo;
                        </p>
                        <div className="pt-2 flex items-center justify-between">
                          <span className="text-[11px] text-[#9297a0]">
                            {formatDate(existing.createdAt)}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setReviewRatings((prev) => ({
                                ...prev,
                                [item.productId]: existing.rating,
                              }));
                              setReviewComments((prev) => ({
                                ...prev,
                                [item.productId]: existing.comment,
                              }));
                              setEditingItem((prev) => ({
                                ...prev,
                                [item.productId]: true,
                              }));
                            }}
                            className="h-7 px-3 bg-white border border-[#dddddd] hover:border-[#A30029] text-[12px] font-medium text-[#181d26] rounded-[4px] transition flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5 text-[#A30029]" />
                            <span>Sửa đánh giá</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3 bg-[#f8fafc] p-4 rounded-[8px] border border-[#dddddd]">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[12px] font-medium text-[#181d26]">Số sao:</span>
                          {[1, 2, 3, 4, 5].map((s) => (
                            <button
                              key={s}
                              type="button"
                              onClick={() =>
                                setReviewRatings((prev) => ({
                                  ...prev,
                                  [item.productId]: s,
                                }))
                              }
                              className="p-1 hover:scale-110 transition cursor-pointer"
                            >
                              <Star
                                className={`w-5 h-5 ${
                                  currentRating >= s
                                    ? 'fill-amber-400 text-amber-400'
                                    : 'text-gray-300'
                                }`}
                              />
                            </button>
                          ))}
                          <span className="text-[12px] font-semibold text-[#A30029] ml-2">
                            {currentRating} sao
                          </span>
                        </div>

                        <textarea
                          rows={2}
                          placeholder={`Nhận xét về chất lượng món ${item.productName}...`}
                          value={currentComment}
                          onChange={(e) =>
                            setReviewComments((prev) => ({
                              ...prev,
                              [item.productId]: e.target.value,
                            }))
                          }
                          className="w-full p-2.5 bg-white border border-[#dddddd] rounded-[6px] text-[13px] text-[#181d26] focus:outline-none focus:border-[#A30029]"
                        />

                        <div className="flex gap-2 justify-end">
                          {existing && (
                            <button
                              type="button"
                              onClick={() =>
                                setEditingItem((prev) => ({
                                  ...prev,
                                  [item.productId]: false,
                                }))
                              }
                              className="h-8 px-3 bg-white border border-[#dddddd] text-[#41454d] text-[12px] font-medium rounded-[4px] cursor-pointer"
                            >
                              Hủy
                            </button>
                          )}
                          <button
                            onClick={() => handleItemReview(item.productId, item.productName)}
                            disabled={isSubmitting}
                            className="h-8 px-4 bg-[#A30029] hover:bg-[#850021] text-white text-[12px] font-medium rounded-[4px] transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            {isSubmitting ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Send className="w-3.5 h-3.5" />
                            )}
                            <span>{existing ? 'Lưu cập nhật đánh giá' : 'Gửi nhận xét'}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Hộp thoại chat hỗ trợ và gửi khiếu nại trực tiếp với quán */}
      {showChat && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className="bg-white w-full max-w-lg rounded-[12px] shadow-2xl border border-[#dddddd] overflow-hidden flex flex-col h-[560px]">
            {/* Đầu hộp thoại hỗ trợ */}
            <div className="p-4 border-b border-[#dddddd] bg-[#f8fafc] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-5 h-5 text-[#A30029]" />
                <div>
                  <h3 className="text-[15px] font-semibold text-[#181d26]">
                    Hỗ trợ & Khiếu nại đơn #{order.orderCode}
                  </h3>
                  <span className="text-[11px] text-[#41454d]">Trao đổi trực tiếp với quản lý quán NooNee</span>
                </div>
              </div>
              <button
                onClick={() => setShowChat(false)}
                className="p-1.5 text-[#9297a0] hover:text-[#181d26] rounded-[6px] hover:bg-[#dddddd]/40 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Danh sách nội dung tin nhắn trao đổi */}
            <div className="flex-1 p-4 overflow-y-auto space-y-3">
              {chatMessages.length === 0 ? (
                <div className="text-center py-12 text-[#9297a0] text-[13px] space-y-2">
                  <ShieldAlert className="w-8 h-8 text-[#9297a0] mx-auto opacity-50" />
                  <p className="font-medium text-[#181d26]">Chưa có tin nhắn nào</p>
                  <p className="text-[12px] max-w-xs mx-auto">
                    Nếu bạn có thắc mắc hoặc gặp sự cố về món ăn/giao hàng, hãy gửi tin nhắn ngay để quán hỗ trợ bạn.
                  </p>
                </div>
              ) : (
                chatMessages.map((msg) => {
                  const isCustomer = msg.senderRole === 'customer';
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isCustomer ? 'items-end' : 'items-start'}`}
                    >
                      <div className="flex items-center gap-1.5 mb-0.5 text-[11px] text-[#9297a0]">
                        <span className="font-semibold text-[#181d26]">{msg.senderName}</span>
                        <span>•</span>
                        <span>{formatDate(msg.createdAt)}</span>
                      </div>
                      <div
                        className={`max-w-[85%] p-3 rounded-[10px] text-[13px] leading-relaxed ${
                          isCustomer
                            ? msg.isComplaint
                              ? 'bg-[#fff1f2] border border-[#fecdd3] text-[#181d26] rounded-tr-xs'
                              : 'bg-[#A30029] text-white rounded-tr-xs'
                            : 'bg-[#f8fafc] border border-[#dddddd] text-[#181d26] rounded-tl-xs'
                        }`}
                      >
                        {msg.isComplaint && (
                          <div className="text-[11px] font-bold text-[#A30029] mb-1 flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" /> NỘI DUNG KHIẾU NẠI:
                          </div>
                        )}
                        <p>{msg.message}</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Biểu mẫu nhập tin nhắn và đánh dấu khiếu nại */}
            <form onSubmit={handleSendChat} className="p-4 border-t border-[#dddddd] bg-[#f8fafc] space-y-2.5">
              <label className="flex items-center gap-2 text-[12px] text-[#A30029] font-semibold cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={isComplaint}
                  onChange={(e) => setIsComplaint(e.target.checked)}
                  className="rounded text-[#A30029] focus:ring-[#A30029]"
                />
                <span>Đánh dấu đây là Khiếu nại món ăn (Bếp & Quán sẽ ưu tiên xử lý khẩn cấp)</span>
              </label>

              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  placeholder={isComplaint ? "Mô tả chi tiết vấn đề bạn đang khiếu nại..." : "Nhập câu hỏi hoặc yêu cầu hỗ trợ..."}
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  className="flex-1 h-10 px-3 bg-white border border-[#dddddd] rounded-[6px] text-[13px] text-[#181d26] focus:outline-none focus:border-[#A30029]"
                />
                <button
                  type="submit"
                  disabled={isSendingChat || !chatText.trim()}
                  className="h-10 px-4 bg-[#A30029] hover:bg-[#850021] text-white text-[13px] font-semibold rounded-[6px] transition flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                >
                  {isSendingChat ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span>Gửi</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Hộp thoại xác nhận hủy đơn hàng dành cho khách hàng */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-[12px] w-full max-w-md shadow-2xl border border-[#dddddd] p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#dddddd]">
              <div className="flex items-center gap-2 text-[#A30029] font-bold text-[16px]">
                <AlertTriangle className="w-5 h-5" />
                <span>Xác nhận hủy đơn #{order.orderCode}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="p-1 text-gray-400 hover:text-gray-600 rounded-md hover:bg-gray-100 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-[13px] text-[#41454d]">
              <p>
                Đơn hàng đang ở trạng thái <strong>Chờ tiếp nhận</strong> (bếp chưa nấu). Bạn có thể hủy đơn này ngay lập tức.
              </p>
              {order.paymentStatus === 'Paid' && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-[6px] text-emerald-800 text-[12px]">
                  ✓ Số tiền đã thanh toán ({formatVND(order.totalAmount + (order.walletAmountUsed || 0))}) sẽ được <strong>hoàn trả 100%</strong> vào Số Dư Ví NooNee của bạn để đặt lại món khác.
                </div>
              )}
              <div>
                <label className="block text-[12px] font-semibold text-[#181d26] mb-1">
                  Lý do hủy đơn (Không bắt buộc):
                </label>
                <textarea
                  rows={2}
                  value={cancelReasonInput}
                  onChange={(e) => setCancelReasonInput(e.target.value)}
                  placeholder="VD: Đổi ý muốn đặt món khác, đặt nhầm địa chỉ..."
                  className="w-full p-2.5 text-[13px] text-[#181d26] bg-white border border-[#dddddd] rounded-[6px] focus:outline-none focus:border-[#A30029]"
                />
              </div>
            </div>

            {cancelError && (
              <p className="text-[12px] text-red-600 font-medium">{cancelError}</p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#dddddd]">
              <button
                type="button"
                disabled={isCancellingOrder}
                onClick={() => setShowCancelModal(false)}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-[#181d26] text-[13px] font-semibold rounded-[6px] transition cursor-pointer"
              >
                Giữ lại đơn
              </button>
              <button
                type="button"
                disabled={isCancellingOrder}
                onClick={handleCustomerCancelOrder}
                className="px-4 py-2 bg-[#A30029] hover:bg-[#850021] text-white text-[13px] font-semibold rounded-[6px] transition flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
              >
                {isCancellingOrder ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                <span>Đồng ý hủy đơn</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
