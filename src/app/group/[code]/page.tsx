'use client';

/**
 * Trang Phòng Đặt Đơn Nhóm (/group/[code]) của NooNee Food.
 * Cho phép trưởng nhóm và các thành viên cùng tham gia một phòng đặt món theo thời gian thực (polling),
 * chia sẻ mã phòng / link / mã QR, chọn món kèm topping và ghi chú vào phần của từng người,
 * theo dõi mức ưu đãi theo số lượng thành viên, khóa phòng và chuyển sang thanh toán đơn nhóm.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter, useParams } from 'next/navigation';
import Link from 'next/link';
import QRCode from 'qrcode';
import {
  CiUser as Users,
  CiReceipt as Copy,
  CiCircleCheck as Check,
  CiBarcode as QrIcon,
  CiCirclePlus as Plus,
  CiTrash as Trash2,
  CiLock as Lock,
  CiUnlock as Unlock,
  CiCreditCard2 as CreditCard,
  CiForkAndKnife as UtensilsCrossed,
  CiStar as Sparkles,
  CiCircleAlert as AlertCircle,
  CiShare2 as Share2,
  CiCircleRemove as X,
  CiSearch as Search,
  CiExport as ExternalLink,
  CiMedal as Crown,
  CiRedo as RefreshCw,
  CiUser as UserMinus,
  CiMapPin as MapPin,
} from 'react-icons/ci';
import { GroupOrder, Product, ProductTopping } from '@/types';
import { formatVND } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { useBranch } from '@/context/BranchContext';
import { useToast } from '@/context/ToastContext';
import { calculateGroupDiscount, MIN_GROUP_MEMBERS } from '@/lib/groupOrder';
import { formatToppingsText, isProductAvailableAtBranch } from '@/lib/cartUtils';
import { getBranchById } from '@/lib/branches';

/**
 * Component chính của trang phòng đặt đơn nhóm theo mã phòng `[code]`.
 * Quản lý trạng thái phòng, đồng bộ dữ liệu định kỳ, thao tác thành viên (tham gia, thêm/sửa/xóa món)
 * và quyền điều hành của trưởng nhóm (mời thành viên ra, khóa/mở khóa phòng, thanh toán).
 */
export default function GroupOrderRoomPage({
  params,
}: {
  params?: { code?: string };
}) {
  const router = useRouter();
  const routeParams = useParams();
  // Ưu tiên lấy mã phòng từ useParams ở client, fallback sang props params và chuẩn hóa chữ hoa
  const rawCode = (routeParams?.code as string) || params?.code || '';
  const code = rawCode.toUpperCase();
  const { user, getAuthHeader } = useAuth();
  const { currentBranch } = useBranch();
  const toast = useToast();

  // Trạng thái dữ liệu phòng nhóm, tải trang và cảnh báo kết nối khi polling
  const [group, setGroup] = useState<GroupOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState('');
  const [fatalStatus, setFatalStatus] = useState<number | null>(null);
  const [pollWarning, setPollWarning] = useState('');
  const [myMemberId, setMyMemberId] = useState<string>('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  // Đánh dấu đã tải thành công ít nhất 1 lần để lỗi polling tạm thời không che mất màn hình phòng
  const groupLoadedRef = useRef(false);

  // Trạng thái modal hiển thị mã QR tham gia phòng
  const [showQrModal, setShowQrModal] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  // Trạng thái modal tham gia nhóm (hiển thị khi người xem chưa có trong danh sách thành viên)
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [joinModalDismissed, setJoinModalDismissed] = useState(false);
  const [isJoining, setIsJoining] = useState(false);

  // Trạng thái modal chọn món ăn, topping, số lượng và ghi chú
  const [showFoodPicker, setShowFoodPicker] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [selectedToppings, setSelectedToppings] = useState<ProductTopping[]>([]);
  const [itemQuantity, setItemQuantity] = useState(1);
  const [itemNote, setItemNote] = useState('');
  const [isAddingItem, setIsAddingItem] = useState(false);

  // Trạng thái loading cho các thao tác khóa/mở khóa phòng của trưởng nhóm
  const [isActionLoading, setIsActionLoading] = useState(false);

  // Chi nhánh phục vụ của phòng nhóm (ưu tiên chi nhánh lưu trên đơn nhóm)
  const roomBranch = getBranchById(group?.branchId ?? currentBranch.id);

  /**
   * Tải dữ liệu phòng nhóm mới nhất từ `/api/group/[code]` (tắt cache).
   * Phân biệt lỗi nghiêm trọng lúc khởi tạo (`fatalError`) với cảnh báo gián đoạn tạm thời khi polling (`pollWarning`).
   */
  const fetchGroupData = useCallback(async (isInitial = false) => {
    if (!code) {
      setFatalError('Mã phòng nhóm không hợp lệ');
      setFatalStatus(400);
      if (isInitial) setLoading(false);
      return;
    }
    try {
      if (isInitial) setLoading(true);
      const res = await fetch(`/api/group/${code}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);

      if (res.status === 404) {
        setGroup(null);
        groupLoadedRef.current = false;
        setFatalStatus(404);
        setFatalError(data?.message || 'Không tìm thấy nhóm');
        setPollWarning('');
        return;
      }

      if (!res.ok || !data?.success || !data?.data) {
        const msg =
          data?.message ||
          (res.status === 503
            ? 'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, đang thử kết nối lại...'
            : 'Lỗi khi tải thông tin nhóm');
        if (!groupLoadedRef.current) {
          setFatalStatus(res.status || 500);
          setFatalError(msg);
        } else {
          setPollWarning(msg);
        }
        return;
      }

      setGroup(data.data);
      groupLoadedRef.current = true;
      setFatalError('');
      setFatalStatus(null);
      setPollWarning('');
    } catch (err: any) {
      const msg = err?.message || 'Không thể kết nối máy chủ, vui lòng kiểm tra mạng.';
      if (!groupLoadedRef.current) {
        setFatalStatus(503);
        setFatalError(msg);
      } else {
        setPollWarning('Kết nối tạm thời gián đoạn, đang tự động thử lại...');
      }
    } finally {
      if (isInitial) setLoading(false);
    }
  }, [code]);

  // Khôi phục memberId đã lưu trong localStorage khi mã phòng thay đổi
  useEffect(() => {
    setJoinModalDismissed(false);
    groupLoadedRef.current = false;
    if (typeof window !== 'undefined') {
      const storedId = localStorage.getItem(`noonee_group_member_${code}`);
      if (storedId) {
        setMyMemberId(storedId);
      } else {
        setMyMemberId('');
      }
    }
  }, [code]);

  // Tải dữ liệu phòng lần đầu ngay khi vào trang
  useEffect(() => {
    fetchGroupData(true);
  }, [fetchGroupData]);

  // Tự động đồng bộ dữ liệu phòng mỗi 2.5 giây; dừng polling khi đơn nhóm đã hoàn tất hoặc không tồn tại (404)
  useEffect(() => {
    if (group?.status === 'completed' || fatalStatus === 404) return;
    const interval = setInterval(() => {
      fetchGroupData(false);
    }, 2500);
    return () => clearInterval(interval);
  }, [fetchGroupData, group?.status, fatalStatus]);

  // Kiểm tra xem người dùng hiện tại đã nằm trong danh sách thành viên phòng nhóm hay chưa
  useEffect(() => {
    if (group && !loading) {
      // Không bật modal tham gia nếu đơn nhóm đã hoàn tất thanh toán
      if (group.status === 'completed') {
        setShowJoinModal(false);
        return;
      }

      // Nếu đã đăng nhập, đối chiếu userId hoặc quyền trưởng nhóm với danh sách thành viên để tự nhận diện
      if (user) {
        const myMem = group.members?.find(
          (m) => (m.userId && m.userId === user.id) || (m.isHost && group.hostUserId === user.id)
        );
        if (myMem) {
          setMyMemberId(myMem.id);
          if (typeof window !== 'undefined') {
            localStorage.setItem(`noonee_group_member_${code}`, myMem.id);
          }
          setShowJoinModal(false);
          return;
        }
      }

      if (myMemberId) {
        const exists = group.members?.some((m) => m.id === myMemberId);
        if (exists) {
          setShowJoinModal(false);
          return;
        }
      }

      if (!joinModalDismissed) {
        setShowJoinModal(true);
      }
    }
  }, [group, loading, myMemberId, user, code, joinModalDismissed]);

  // Tải danh sách món đang mở bán theo chi nhánh của phòng nhóm để hiển thị trong bộ chọn món
  useEffect(() => {
    fetch(`/api/products?branch=${roomBranch.id}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.success && Array.isArray(data.data)) {
          setProducts(data.data.filter((p: Product) => p.isAvailable));
        }
      })
      .catch(() => {});
  }, [roomBranch.id]);

  // Tạo ảnh mã QR dạng Data URL trỏ tới đường dẫn phòng nhóm khi mở modal QR
  useEffect(() => {
    if (showQrModal && typeof window !== 'undefined') {
      const joinUrl = `${window.location.origin}/group/${code}`;
      QRCode.toDataURL(joinUrl, {
        width: 320,
        margin: 2,
        color: {
          dark: '#181d26',
          light: '#ffffff',
        },
      })
        .then((url) => setQrDataUrl(url))
        .catch((err) => console.error('Error generating QR code:', err));
    }
  }, [showQrModal, code]);

  /** Sao chép mã phòng nhóm vào clipboard và hiển thị trạng thái đã sao chép trong 2 giây. */
  const handleCopyCode = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(code).catch(() => {});
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    }
  };

  /** Sao chép liên kết mời vào phòng nhóm vào clipboard. */
  const handleCopyLink = () => {
    if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && navigator.clipboard) {
      const link = `${window.location.origin}/group/${code}`;
      navigator.clipboard.writeText(link).catch(() => {});
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  /**
   * Xử lý tham gia phòng nhóm (yêu cầu người dùng đã đăng nhập).
   * Nếu chưa đăng nhập sẽ điều hướng sang `/login` kèm `returnUrl` về lại phòng nhóm.
   */
  const handleJoin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!user) {
      router.push(`/login?returnUrl=/group/${code}`);
      return;
    }

    const name = user.fullName || user.username;
    if (!name) return;

    setIsJoining(true);
    try {
      const storedMemberId =
        typeof window !== 'undefined' ? localStorage.getItem(`noonee_group_member_${code}`) : null;
      const res = await fetch(`/api/group/${code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify({
          name,
          ...(storedMemberId ? { memberId: storedMemberId } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || 'Không thể tham gia nhóm');
      }

      setGroup(data.data);
      if (data.member?.id) {
        setMyMemberId(data.member.id);
        localStorage.setItem(`noonee_group_member_${code}`, data.member.id);
        localStorage.setItem(`noonee_group_name_${code}`, name);
      }
      setShowJoinModal(false);
      toast.success('Đã tham gia phòng nhóm thành công!');
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi tham gia nhóm');
    } finally {
      setIsJoining(false);
    }
  };

  // Kiểm tra người dùng hiện tại có phải là trưởng nhóm của phòng hay không
  const isHost = Boolean(
    group &&
      group.members &&
      group.members.some((m) => m.id === myMemberId && m.isHost)
  );

  /**
   * Thêm món ăn đã chọn (kèm topping, số lượng và ghi chú) vào phần đặt của thành viên hiện tại.
   */
  const handleAddItemToPortion = async () => {
    if (!selectedProduct || !myMemberId) return;

    setIsAddingItem(true);
    try {
      const res = await fetch(`/api/group/${code}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify({
          memberId: myMemberId,
          requesterMemberId: myMemberId,
          action: 'add',
          item: {
            productId: selectedProduct.id,
            productName: selectedProduct.name,
            price: selectedProduct.price,
            quantity: itemQuantity,
            toppings: selectedToppings,
            note: itemNote.trim(),
          },
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || 'Lỗi khi thêm món');
      }

      setGroup(data.data);
      setShowFoodPicker(false);
      setSelectedProduct(null);
      setSelectedToppings([]);
      setItemQuantity(1);
      setItemNote('');
      toast.success(`Đã thêm "${selectedProduct.name}" vào phần của bạn`);
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi thêm món');
    } finally {
      setIsAddingItem(false);
    }
  };

  /**
   * Cập nhật số lượng hoặc xóa một món khỏi phần của thành viên.
   * Hỗ trợ truyền `targetMemberId` để trưởng nhóm có thể xóa món của thành viên khác.
   */
  const handleUpdateItem = async (
    action: 'update_qty' | 'remove',
    itemId: string,
    quantity?: number,
    targetMemberId?: string
  ) => {
    const memId = targetMemberId || myMemberId;
    if (!memId) return;
    try {
      const res = await fetch(`/api/group/${code}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify({
          memberId: memId,
          requesterMemberId: myMemberId,
          action,
          item: {
            itemId,
            quantity,
          },
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setGroup(data.data);
      } else {
        toast.error(data?.message || 'Lỗi khi cập nhật món');
      }
    } catch (err) {
      console.error('Error updating item:', err);
      toast.error('Không thể kết nối máy chủ khi cập nhật món');
    }
  };

  /**
   * Mời/xóa một thành viên và toàn bộ món của họ khỏi nhóm (chỉ dành cho trưởng nhóm).
   */
  const handleRemoveMember = async (memberIdToRemove: string, memberName: string) => {
    if (!confirm(`Bạn có chắc muốn xóa "${memberName}" và các món của thành viên này khỏi nhóm?`)) {
      return;
    }
    try {
      const res = await fetch(`/api/group/${code}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify({
          memberIdToRemove,
          requesterMemberId: myMemberId,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setGroup(data.data);
        toast.success(`Đã xóa "${memberName}" khỏi nhóm`);
      } else {
        toast.error(data?.message || 'Không thể xóa thành viên');
      }
    } catch (err) {
      console.error('Error removing member:', err);
      toast.error('Không thể kết nối máy chủ khi xóa thành viên');
    }
  };

  /**
   * Khóa phòng (chốt món trước khi thanh toán) hoặc mở khóa phòng để thành viên tiếp tục chọn món.
   */
  const handleToggleLock = async (action: 'lock' | 'unlock') => {
    setIsActionLoading(true);
    try {
      const res = await fetch(`/api/group/${code}/lock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify({
          action,
          requesterMemberId: myMemberId,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || 'Thao tác thất bại');
      }
      setGroup(data.data);
      toast.success(
        action === 'lock'
          ? 'Đã chốt món và khóa phòng nhóm'
          : 'Đã mở khóa phòng nhóm'
      );
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi thay đổi trạng thái phòng');
    } finally {
      setIsActionLoading(false);
    }
  };

  /**
   * Kiểm tra điều kiện tối thiểu (số thành viên >= MIN_GROUP_MEMBERS và có ít nhất 1 món)
   * rồi chuyển trưởng nhóm sang trang thanh toán `/checkout?groupCode=...`.
   */
  const handleProceedToCheckout = () => {
    if (!group) return;
    if (group.members.length < MIN_GROUP_MEMBERS) {
      toast.error(`Cần tối thiểu ${MIN_GROUP_MEMBERS} người để đặt đơn nhóm! Hãy chia sẻ mã nhóm cho bạn bè cùng đặt.`);
      return;
    }
    if ((group.totalQuantity || 0) === 0) {
      toast.error('Nhóm chưa chọn món ăn nào! Hãy thêm món trước khi thanh toán.');
      return;
    }

    // Chuyển hướng sang trang thanh toán kèm mã đơn nhóm
    router.push(`/checkout?groupCode=${group.code}`);
  };

  // Trạng thái đang tải dữ liệu phòng nhóm lần đầu
  if (loading) {
    return (
      <div className="min-h-screen bg-[#fcfbf9] flex flex-col items-center justify-center space-y-4 px-4">
        <div className="w-12 h-12 rounded-full border-4 border-[#A30029] border-t-transparent animate-spin" />
        <p className="text-[15px] font-medium text-[#41454d]">Đang kết nối vào phòng nhóm...</p>
      </div>
    );
  }

  // Màn hình báo lỗi khi phòng nhóm không tồn tại hoặc máy chủ gián đoạn
  if (fatalError || !group) {
    return (
      <div className="min-h-screen bg-[#fcfbf9] flex flex-col items-center justify-center space-y-5 px-4 text-center">
        <div className="w-16 h-16 rounded-full bg-[#fff1f2] text-[#A30029] flex items-center justify-center mx-auto border border-[#fecdd3]">
          <AlertCircle className="w-8 h-8" />
        </div>
        <h1 className="text-2xl font-bold text-[#181d26]">
          {fatalStatus === 503 ? 'Hệ thống tạm thời gián đoạn' : 'Không tìm thấy phòng nhóm'}
        </h1>
        <p className="text-[14px] text-[#555a64] max-w-md">
          {fatalError || 'Mã phòng đặt nhóm không tồn tại hoặc đã bị hủy.'}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          {fatalStatus !== 404 && (
            <button
              type="button"
              onClick={() => fetchGroupData(true)}
              className="px-5 py-3 bg-white border border-[#dddddd] text-[#181d26] font-medium rounded-[6px] hover:bg-[#f8fafc] transition cursor-pointer"
            >
              Thử lại
            </button>
          )}
          <Link
            href="/group"
            className="px-6 py-3 bg-[#A30029] text-white font-medium rounded-[6px] hover:bg-[#850021] transition"
          >
            Quay lại trang Đơn nhóm
          </Link>
        </div>
      </div>
    );
  }

  // Tính mức giảm giá hiện tại và mốc ưu đãi tiếp theo dựa trên số lượng thành viên
  const discountInfo = calculateGroupDiscount(group.members?.length || 0);

  return (
    <div className="bg-[#fcfbf9] min-h-screen pb-24">
      {/* Banner đầu trang: Thông báo trạng thái đơn nhóm (đã đặt, đã khóa, hoặc cảnh báo kết nối) */}
      {group.status === 'completed' && (
        <div className="bg-[#059669] text-white py-3.5 px-4 text-center shadow-md">
          <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-center gap-3 text-[14px] font-medium">
            <Sparkles className="w-5 h-5 animate-bounce" />
            <span>
              Đơn nhóm đã được trưởng nhóm đặt thành công! Mã đơn: <strong>#{group.orderCode}</strong>
            </span>
            {group.orderCode && (
              <Link
                href={`/orders/${group.orderCode}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-1 bg-white text-[#059669] rounded-lg font-semibold hover:bg-emerald-50 transition"
              >
                Xem chi tiết đơn hàng <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>
        </div>
      )}

      {group.status === 'locked' && (
        <div className="bg-[#b45309] text-white py-2.5 px-4 text-center text-[13px] font-medium flex items-center justify-center gap-2">
          <Lock className="w-4 h-4" />
          Phòng đang được chốt. Trưởng nhóm đang chuẩn bị tiến hành thanh toán...
        </div>
      )}

      {pollWarning && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 py-2 px-4 text-center text-[12px] font-medium flex items-center justify-center gap-2">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>{pollWarning}</span>
        </div>
      )}

      {/* Khung nội dung chính của phòng đặt nhóm */}
      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* Thẻ tiêu đề phòng nhóm & các nút chia sẻ */}
        <div className="bg-white rounded-3xl p-6 sm:p-7 border border-[#e5e7eb] shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#f3f4f6]">
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#fee2e2] text-[#A30029] text-xs font-bold uppercase tracking-wider">
                  <Users className="w-3.5 h-3.5" /> Đặt Đơn Nhóm
                </span>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#f8fafc] border border-[#e5e7eb] text-[#181d26] text-xs font-semibold">
                  <MapPin className="w-3.5 h-3.5 text-[#A30029]" />
                  {roomBranch.name}
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-[#181d26]">
                Nhóm của {group.hostName}
              </h1>
              <p className="text-[13px] text-[#555a64] mt-1">
                Tạo lúc {new Date(group.createdAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} • {group.members?.length || 0}/10 thành viên • Giao từ {roomBranch.shortName}
              </p>
            </div>

            {/* Mã phòng & các nút sao chép mã, chia sẻ link, tạo QR, làm mới */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center bg-[#f8fafc] border border-[#e5e7eb] rounded-2xl px-3 py-1.5">
                <span className="text-[11px] font-semibold text-[#717680] mr-2">MÃ PHÒNG:</span>
                <span className="font-mono font-bold text-base text-[#181d26] tracking-wider">{group.code}</span>
                <button
                  onClick={handleCopyCode}
                  title="Sao chép mã nhóm"
                  className="ml-2 p-1.5 hover:bg-white rounded-lg text-[#555a64] hover:text-[#A30029] transition"
                >
                  {copiedCode ? <Check className="w-4 h-4 text-[#059669]" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>

              <button
                onClick={handleCopyLink}
                className="flex items-center gap-1.5 px-3 py-2 bg-white border border-[#e5e7eb] rounded-2xl text-[13px] font-medium text-[#41454d] hover:text-[#A30029] hover:border-[#fecdd3] transition"
              >
                {copiedLink ? <Check className="w-4 h-4 text-[#059669]" /> : <Share2 className="w-4 h-4" />}
                {copiedLink ? 'Đã sao chép link' : 'Chia sẻ link'}
              </button>

              <button
                onClick={() => setShowQrModal(true)}
                className="flex items-center gap-1.5 px-3 py-2 bg-white border border-[#e5e7eb] rounded-2xl text-[13px] font-medium text-[#41454d] hover:text-[#A30029] hover:border-[#fecdd3] transition"
              >
                <QrIcon className="w-4 h-4 text-[#A30029]" />
                Mã QR
              </button>

              <button
                onClick={() => fetchGroupData()}
                title="Làm mới dữ liệu giỏ nhóm ngay lập tức"
                className="flex items-center gap-1.5 px-3 py-2 bg-white border border-[#e5e7eb] rounded-2xl text-[13px] font-medium text-[#41454d] hover:text-[#A30029] hover:border-[#fecdd3] transition"
              >
                <RefreshCw className="w-4 h-4 text-[#717680]" />
                Làm mới
              </button>
            </div>
          </div>

          {/* Thanh hiển thị mức ưu đãi giảm giá nhóm theo các mốc thành viên */}
          <div className="bg-[#fff1f2] border border-[#fecdd3] rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-[13px]">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#A30029] shrink-0" />
              <span className="font-bold text-[#181d26]">
                Ưu đãi nhóm: <span className="text-[#A30029]">Giảm {group.discountPercentage || 0}%</span>
              </span>
              <span className="text-[12px] text-[#555a64]">
                ({group.members?.length || 0}/10 người)
              </span>
              {discountInfo.nextTier && (
                <span className="text-[12px] text-[#A30029] font-semibold hidden md:inline">
                  • Thêm {discountInfo.nextTier.peopleNeeded} người nữa để -{discountInfo.nextTier.percentage}%!
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 text-[11px] font-semibold text-[#555a64]">
              <span className={group.members?.length >= 3 ? 'text-[#059669] font-bold' : ''}>3 người: -2%</span>
              <span>•</span>
              <span className={group.members?.length >= 5 ? 'text-[#059669] font-bold' : ''}>5 người: -5%</span>
              <span>•</span>
              <span className={group.members?.length >= 10 ? 'text-[#059669] font-bold' : ''}>10 người: -10%</span>
            </div>
          </div>
        </div>

        {/* Danh sách thành viên và các món đã chọn theo thời gian thực */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold text-[#181d26] flex items-center gap-2">
              <UtensilsCrossed className="w-5 h-5 text-[#A30029]" />
              Danh sách món từng thành viên ({group.members?.length || 0})
            </h2>

            {/* Nút thêm món nổi bật cho thành viên hiện tại khi phòng đang mở */}
            {group.status === 'active' && myMemberId && (
              <button
                type="button"
                onClick={() => setShowFoodPicker(true)}
                className="flex items-center gap-2 px-5 py-2.5 bg-[#A30029] hover:bg-[#850021] text-white font-bold text-[13px] sm:text-[14px] rounded-lg shadow-sm hover:shadow active:scale-95 transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span>Thêm món cho tôi</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3">
            {group.members?.map((member) => {
              const isMe = member.id === myMemberId;
              const memberTotal = member.items?.reduce((sum, it) => sum + it.price * it.quantity, 0) || 0;

              return (
                <div
                  key={member.id}
                  className={`bg-white rounded-xl p-3.5 sm:p-4 border transition ${
                    isMe
                      ? 'border-[#A30029] ring-1 ring-[#A30029]/20 shadow-xs'
                      : 'border-[#e5e7eb] shadow-2xs'
                  }`}
                >
                  {/* Tiêu đề thẻ thành viên và tổng tiền riêng */}
                  <div className="flex items-center justify-between pb-2 border-b border-[#f3f4f6]">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-full bg-[#f3f4f6] text-[#181d26] font-bold text-xs flex items-center justify-center">
                        {member.name.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-[13px] sm:text-[14px] text-[#181d26]">{member.name}</span>
                          {member.isHost && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-[#fef3c7] text-[#b45309] text-[10px] font-bold">
                              <Crown className="w-2.5 h-2.5 text-[#d97706]" /> Trưởng nhóm
                            </span>
                          )}
                          {isMe && (
                            <span className="px-1.5 py-0.2 rounded-full bg-[#fee2e2] text-[#A30029] text-[10px] font-bold">
                              Bạn
                            </span>
                          )}
                          {isHost && !member.isHost && group.status !== 'completed' && (
                            <button
                              onClick={() => handleRemoveMember(member.id, member.name)}
                              title="Xóa thành viên khỏi nhóm"
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-[#fee2e2] hover:bg-[#fca5a5] text-[#7a001e] text-[10px] font-medium transition cursor-pointer"
                            >
                              <UserMinus className="w-2.5 h-2.5" /> Mời ra
                            </button>
                          )}
                        </div>
                        <span className="text-[11px] text-[#717680]">
                          Đã chọn {member.items?.length || 0} món
                        </span>
                      </div>
                    </div>

                    <div className="text-right">
                      <span className="text-[10px] text-[#717680] block">Tiền phần này</span>
                      <span className="font-bold text-[13px] sm:text-[14px] text-[#181d26]">
                        {formatVND(memberTotal)}
                      </span>
                    </div>
                  </div>

                  {/* Danh sách món ăn trong phần của thành viên */}
                  {member.items && member.items.length > 0 && (
                    <div className="pt-2">
                      <div className="space-y-1.5">
                        {member.items.map((it) => (
                          <div
                            key={it.id}
                            className="flex items-center justify-between gap-2 text-[12px] bg-[#fcfbf9] px-2.5 py-2 rounded-lg border border-[#f3f4f6]"
                          >
                            <div className="flex-1 min-w-0">
                              <div className="font-semibold text-[#181d26] truncate flex items-center gap-1.5">
                                <span>{it.productName}</span>
                                <span className="text-[11px] text-[#717680] font-normal">x{it.quantity}</span>
                              </div>

                              {it.toppings && (
                                <p className="text-[11px] text-[#555a64] truncate">
                                  Topping: {formatToppingsText(it.toppings)}
                                </p>
                              )}

                              {it.note && (
                                <p className="text-[11px] text-amber-700 italic truncate">
                                  Ghi chú: {it.note}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-bold text-[12px] text-[#181d26]">
                                {formatVND(it.price * it.quantity)}
                              </span>

                              {/* Nút tăng/giảm/xóa cho chính thành viên hoặc nút xóa món của trưởng nhóm */}
                              {group.status === 'active' && (
                                <div className="flex items-center gap-1 ml-1">
                                  {isMe ? (
                                    <>
                                      <button
                                        onClick={() => handleUpdateItem('update_qty', it.id, it.quantity - 1)}
                                        className="w-5 h-5 rounded bg-white border border-[#dddddd] flex items-center justify-center text-[10px] font-bold hover:bg-[#fee2e2] hover:text-[#A30029] transition cursor-pointer"
                                      >
                                        -
                                      </button>
                                      <span className="text-[11px] font-bold w-3 text-center">{it.quantity}</span>
                                      <button
                                        onClick={() => handleUpdateItem('update_qty', it.id, it.quantity + 1)}
                                        className="w-5 h-5 rounded bg-white border border-[#dddddd] flex items-center justify-center text-[10px] font-bold hover:bg-[#fee2e2] hover:text-[#A30029] transition cursor-pointer"
                                      >
                                        +
                                      </button>
                                      <button
                                        onClick={() => handleUpdateItem('remove', it.id)}
                                        className="p-0.5 text-[#717680] hover:text-[#A30029] transition ml-0.5 cursor-pointer"
                                        title="Xóa món"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </>
                                  ) : isHost ? (
                                    <button
                                      onClick={() => handleUpdateItem('remove', it.id, undefined, member.id)}
                                      className="p-0.5 text-[#717680] hover:text-[#A30029] transition ml-0.5 cursor-pointer"
                                      title="Trưởng nhóm xóa món của thành viên này"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  ) : null}
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Bảng tổng kết hóa đơn nhóm và thanh thao tác của trưởng nhóm */}
        <div className="bg-white rounded-3xl p-6 border border-[#e5e7eb] shadow-xl space-y-4">
          <div className="space-y-2">
            <div className="flex justify-between text-[14px] text-[#555a64]">
              <span>Tạm tính ({group.totalQuantity || 0} món):</span>
              <span className="font-medium text-[#181d26]">{formatVND(group.subtotal || 0)}</span>
            </div>

            {(group.discountAmount || 0) > 0 && (
              <div className="flex justify-between text-[14px] text-[#059669] font-medium">
                <span className="flex items-center gap-1">
                  <Sparkles className="w-4 h-4" /> Giảm giá nhóm ({group.discountPercentage}%):
                </span>
                <span>-{formatVND(group.discountAmount || 0)}</span>
              </div>
            )}

            <div className="pt-3 border-t border-[#f3f4f6] flex justify-between items-baseline">
              <div>
                <span className="text-base font-bold text-[#181d26]">Tổng tiền cả nhóm:</span>
                <span className="block text-[12px] text-[#717680]">
                  (Trưởng nhóm sẽ đứng ra thanh toán toàn bộ)
                </span>
              </div>
              <span className="text-2xl font-black text-[#A30029]">
                {formatVND(group.finalTotal || 0)}
              </span>
            </div>
          </div>

          {/* Các nút hành động: Trưởng nhóm phải khóa phòng trước khi hiện nút thanh toán */}
          <div className="pt-3 flex flex-col sm:flex-row gap-3">
            {isHost ? (
              <>
                {group.status === 'active' ? (
                  <button
                    onClick={() => handleToggleLock('lock')}
                    disabled={isActionLoading}
                    className="w-full py-3.5 bg-[#181d26] hover:bg-black text-white font-bold text-[14px] rounded-[6px] transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-md"
                  >
                    <Lock className="w-4 h-4" />
                    Chốt món & Khóa phòng để thanh toán
                  </button>
                ) : group.status === 'locked' ? (
                  <div className="flex flex-col sm:flex-row gap-3 w-full">
                    <button
                      onClick={() => handleToggleLock('unlock')}
                      disabled={isActionLoading}
                      className="py-3.5 px-5 bg-white border border-[#dddddd] hover:bg-[#f8fafc] text-[#181d26] font-semibold text-[14px] rounded-[6px] transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      <Unlock className="w-4 h-4" />
                      Mở lại phòng
                    </button>
                    <button
                      onClick={handleProceedToCheckout}
                      className="flex-1 py-3.5 bg-[#A30029] hover:bg-[#850021] text-white font-bold text-[15px] rounded-[6px] shadow-lg hover:shadow-xl transition flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <CreditCard className="w-5 h-5" />
                      Thanh toán đơn nhóm ({formatVND(group.finalTotal || 0)})
                    </button>
                  </div>
                ) : null}
              </>
            ) : (
              <div className="w-full py-3 bg-[#f8fafc] rounded-xl border border-[#e5e7eb] text-center text-[13px] text-[#555a64]">
                {group.status === 'completed'
                  ? 'Đơn hàng đã được trưởng nhóm thanh toán thành công.'
                  : group.status === 'locked'
                  ? 'Trưởng nhóm đã chốt món, khóa phòng và đang tiến hành thanh toán.'
                  : 'Vui lòng chọn món ăn của bạn. Khi mọi người chọn xong, trưởng nhóm sẽ chốt món và thanh toán.'}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modal hiển thị mã QR mời bạn bè quét để vào phòng nhóm */}
      {showQrModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-sm w-full space-y-5 text-center relative shadow-2xl animate-in fade-in zoom-in duration-200">
            <button
              onClick={() => setShowQrModal(false)}
              className="absolute top-4 right-4 p-2 text-[#717680] hover:text-[#181d26] rounded-full hover:bg-[#f3f4f6] transition"
            >
              <X className="w-5 h-5" />
            </button>

            <div>
              <h3 className="text-xl font-bold text-[#181d26]">Quét mã QR vào nhóm</h3>
              <p className="text-[13px] text-[#555a64] mt-1">
                Bạn bè có thể mở camera điện thoại quét để vào phòng chọn món ngay.
              </p>
            </div>

            <div className="p-4 bg-[#f8fafc] rounded-2xl border border-[#e5e7eb] flex items-center justify-center">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="Mã QR tham gia nhóm"
                  className="w-64 h-64 rounded-xl shadow-xs"
                />
              ) : (
                <div className="w-64 h-64 flex items-center justify-center text-sm text-[#717680]">
                  Đang tạo mã QR...
                </div>
              )}
            </div>

            <div className="flex items-center justify-center gap-2">
              <span className="text-[13px] text-[#717680]">Mã nhóm:</span>
              <span className="font-mono font-bold text-lg text-[#A30029] tracking-wider">{group.code}</span>
            </div>

            <button
              onClick={() => setShowQrModal(false)}
              className="w-full py-3 bg-[#181d26] text-white font-semibold text-[14px] rounded-xl hover:bg-black transition"
            >
              Đóng
            </button>
          </div>
        </div>
      )}

      {/* Modal tham gia phòng nhóm (yêu cầu đăng nhập tài khoản NooNee) */}
      {showJoinModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-md w-full space-y-5 shadow-2xl relative animate-in fade-in zoom-in duration-200">
            <button
              type="button"
              onClick={() => {
                setJoinModalDismissed(true);
                setShowJoinModal(false);
              }}
              className="absolute top-4 right-4 p-2 text-[#717680] hover:text-[#181d26] rounded-full hover:bg-[#f3f4f6] transition cursor-pointer"
              aria-label="Đóng"
            >
              <X className="w-5 h-5" />
            </button>

            {group.status === 'locked' ? (
              <div className="text-center space-y-4">
                <div className="w-14 h-14 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center mx-auto shadow-xs">
                  <Lock className="w-7 h-7" />
                </div>
                <div className="space-y-2">
                  <h3 className="text-xl font-extrabold text-[#181d26]">
                    Phòng nhóm đã chốt món
                  </h3>
                  <p className="text-[13px] text-[#555a64] leading-relaxed">
                    Trưởng nhóm <strong>{group.hostName}</strong> đã khóa phòng để chuẩn bị thanh toán nên tạm thời không thể thêm thành viên mới.
                  </p>
                </div>

                <div className="pt-2 space-y-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setJoinModalDismissed(true);
                      setShowJoinModal(false);
                    }}
                    className="w-full py-3 bg-[#181d26] hover:bg-black text-white font-bold text-[14px] rounded-xl transition cursor-pointer"
                  >
                    Xem chỉ đọc
                  </button>
                  <Link
                    href="/group"
                    className="w-full py-3 bg-white border border-[#dddddd] hover:bg-[#f8fafc] text-[#181d26] font-semibold text-[14px] rounded-xl transition flex items-center justify-center"
                  >
                    Quay lại trang Đơn nhóm
                  </Link>
                </div>
              </div>
            ) : !user ? (
              <div className="text-center space-y-4">
                <div className="w-14 h-14 rounded-full bg-[#fee2e2] text-[#A30029] flex items-center justify-center mx-auto shadow-xs">
                  <Users className="w-7 h-7" />
                </div>
                <div className="space-y-2">
                  <h3 className="text-xl font-extrabold text-[#181d26]">
                    Đăng nhập để vào nhóm
                  </h3>
                  <p className="text-[13px] text-[#555a64] leading-relaxed">
                    Bạn cần đăng nhập tài khoản NooNee để tham gia nhóm của <strong>{group.hostName}</strong>.
                    <br />
                    Món ăn bạn đặt sẽ được <strong className="text-[#A30029]">tích lũy thăng hạng thành viên</strong> và ghi nhận là <strong>1 đơn của bản thân</strong>!
                  </p>
                </div>

                <div className="pt-2 space-y-2.5">
                  <Link
                    href={`/login?returnUrl=/group/${code}`}
                    className="w-full py-3.5 bg-[#A30029] hover:bg-[#850021] text-white font-bold text-[14px] rounded-xl shadow-md transition flex items-center justify-center gap-2 cursor-pointer"
                  >
                    Đăng nhập tài khoản NooNee
                  </Link>
                  <Link
                    href={`/login?mode=register&returnUrl=/group/${code}`}
                    className="w-full py-3 bg-white border border-[#dddddd] hover:bg-[#f8fafc] text-[#181d26] font-semibold text-[14px] rounded-xl transition flex items-center justify-center cursor-pointer"
                  >
                    Chưa có tài khoản? Đăng ký ngay
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setJoinModalDismissed(true);
                      setShowJoinModal(false);
                    }}
                    className="w-full py-2.5 text-[#717680] hover:text-[#181d26] text-[13px] font-medium transition cursor-pointer"
                  >
                    Xem chỉ đọc
                  </button>
                </div>
              </div>
            ) : (
              <div className="text-center space-y-4">
                <div className="w-14 h-14 rounded-full bg-[#fee2e2] text-[#A30029] flex items-center justify-center mx-auto">
                  <Users className="w-6 h-6" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-xl font-extrabold text-[#181d26]">
                    Vào nhóm của {group.hostName}
                  </h3>
                  <p className="text-[13px] text-[#555a64]">
                    Bạn đang tham gia với tài khoản:
                  </p>
                  <div className="inline-flex items-center gap-2 px-3 py-1 bg-[#f8fafc] border border-[#e5e7eb] rounded-xl text-[14px] font-bold text-[#181d26]">
                    {user.fullName || user.username}
                  </div>
                </div>

                <button
                  onClick={() => handleJoin()}
                  disabled={isJoining}
                  className="w-full py-3.5 bg-[#A30029] hover:bg-[#850021] text-white font-bold text-[14px] rounded-xl shadow-md transition disabled:opacity-50 cursor-pointer"
                >
                  {isJoining ? 'Đang vào nhóm...' : 'Vào nhóm chọn món ngay'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setJoinModalDismissed(true);
                    setShowJoinModal(false);
                  }}
                  className="w-full py-2 text-[#717680] hover:text-[#181d26] text-[13px] font-medium transition cursor-pointer"
                >
                  Xem chỉ đọc
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal chọn món ăn, topping, số lượng và ghi chú vào phần cá nhân */}
      {showFoodPicker && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-3xl max-w-xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in slide-in-from-bottom duration-200">
            {/* Đầu modal chọn món */}
            <div className="p-5 border-b border-[#f3f4f6] flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-[#181d26]">
                  {selectedProduct ? 'Tùy chỉnh món ăn' : 'Chọn món vào phần của bạn'}
                </h3>
                <p className="text-[12px] text-[#717680]">
                  {selectedProduct ? selectedProduct.name : 'Thực đơn NooNee nóng hổi chuẩn vị'}
                </p>
              </div>
              <button
                onClick={() => {
                  if (selectedProduct) setSelectedProduct(null);
                  else setShowFoodPicker(false);
                }}
                className="p-2 text-[#717680] hover:text-[#181d26] rounded-full hover:bg-[#f3f4f6] transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Thân modal: hiển thị danh sách tìm món hoặc form tùy chỉnh món đã chọn */}
            <div className="p-5 overflow-y-auto flex-1 space-y-4">
              {!selectedProduct ? (
                <>
                  {/* Thanh tìm kiếm món ăn */}
                  <div className="relative">
                    <Search className="w-4 h-4 text-[#717680] absolute left-3.5 top-3.5" />
                    <input
                      type="text"
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                      placeholder="Tìm món ăn, đồ uống..."
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#dddddd] text-[14px] focus:outline-none focus:border-[#A30029] transition"
                    />
                  </div>

                  {/* Danh sách sản phẩm khả dụng tại chi nhánh của phòng */}
                  <div className="space-y-3">
                    {products
                      .filter((p) => {
                        if (!isProductAvailableAtBranch(p, roomBranch.id)) {
                          return false;
                        }
                        return p.name.toLowerCase().includes(productSearch.toLowerCase());
                      })
                      .map((p) => (
                        <div
                          key={p.id}
                          onClick={() => {
                            setSelectedProduct(p);
                            setSelectedToppings([]);
                            setItemQuantity(1);
                            setItemNote('');
                          }}
                          className="flex items-center gap-3 p-3 rounded-2xl border border-[#e5e7eb] hover:border-[#A30029] hover:bg-[#fff1f2]/20 transition cursor-pointer"
                        >
                          <img
                            src={p.image}
                            alt={p.name}
                            className="w-16 h-16 rounded-xl object-cover"
                          />
                          <div className="flex-1 min-w-0">
                            <h4 className="font-bold text-[14px] text-[#181d26] truncate">{p.name}</h4>
                            <p className="text-[12px] text-[#717680] line-clamp-1">{p.description}</p>
                            <span className="font-bold text-[14px] text-[#A30029] mt-1 block">
                              {formatVND(p.price)}
                            </span>
                          </div>
                          <button className="px-3 py-1.5 bg-[#A30029] text-white text-[12px] font-semibold rounded-lg">
                            Chọn
                          </button>
                        </div>
                      ))}
                  </div>
                </>
              ) : (
                /* Form tùy chỉnh topping, ghi chú và số lượng cho món vừa chọn */
                <div className="space-y-5">
                  <div className="flex gap-4 items-center">
                    <img
                      src={selectedProduct.image}
                      alt={selectedProduct.name}
                      className="w-20 h-20 rounded-2xl object-cover"
                    />
                    <div>
                      <h4 className="font-bold text-lg text-[#181d26]">{selectedProduct.name}</h4>
                      <span className="text-base font-bold text-[#A30029]">
                        {formatVND(selectedProduct.price)}
                      </span>
                    </div>
                  </div>

                  {/* Danh sách chọn thêm topping */}
                  {selectedProduct.toppings && selectedProduct.toppings.length > 0 && (
                    <div className="space-y-2.5">
                      <label className="block text-[13px] font-bold text-[#181d26]">
                        Chọn thêm Topping:
                      </label>
                      <div className="space-y-2">
                        {selectedProduct.toppings.map((top) => {
                          const isChecked = selectedToppings.some((t) => t.id === top.id);
                          return (
                            <label
                              key={top.id}
                              className={`flex items-center justify-between p-3 rounded-xl border transition cursor-pointer ${
                                isChecked
                                  ? 'border-[#A30029] bg-[#fff1f2]/30'
                                  : 'border-[#e5e7eb] hover:border-[#dddddd]'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 text-[13px]">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setSelectedToppings([...selectedToppings, top]);
                                    } else {
                                      setSelectedToppings(selectedToppings.filter((t) => t.id !== top.id));
                                    }
                                  }}
                                  className="accent-[#A30029] w-4 h-4 rounded"
                                />
                                <span className="font-medium text-[#181d26]">{top.name}</span>
                              </div>
                              <span className="text-[13px] font-semibold text-[#555a64]">
                                +{formatVND(top.price)}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Ô nhập ghi chú riêng cho món */}
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between">
                      <label className="block text-[13px] font-bold text-[#181d26]">
                        Ghi chú cho món này (tùy chọn):
                      </label>
                      <span className="text-[11px] text-[#717680]">{itemNote.length}/150</span>
                    </div>
                    <input
                      type="text"
                      maxLength={150}
                      value={itemNote}
                      onChange={(e) => setItemNote(e.target.value)}
                      placeholder="Ví dụ: Ít cay, không hành, để riêng nước chấm..."
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#dddddd] text-[13px] text-[#181d26] focus:outline-none focus:border-[#A30029] transition"
                    />
                  </div>

                  {/* Bộ chọn số lượng món */}
                  <div className="flex items-center justify-between pt-2">
                    <span className="text-[14px] font-bold text-[#181d26]">Số lượng:</span>
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => setItemQuantity(Math.max(1, itemQuantity - 1))}
                        className="w-8 h-8 rounded-lg bg-[#f3f4f6] text-[#181d26] font-bold flex items-center justify-center hover:bg-[#fee2e2] transition"
                      >
                        -
                      </button>
                      <span className="font-bold text-base w-6 text-center">{itemQuantity}</span>
                      <button
                        onClick={() => setItemQuantity(itemQuantity + 1)}
                        className="w-8 h-8 rounded-lg bg-[#f3f4f6] text-[#181d26] font-bold flex items-center justify-center hover:bg-[#fee2e2] transition"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Chân modal: nút quay lại chọn món khác và nút xác nhận thêm vào phần cá nhân */}
            {selectedProduct && (
              <div className="p-4 border-t border-[#f3f4f6] flex gap-3">
                <button
                  onClick={() => setSelectedProduct(null)}
                  className="px-5 py-3 rounded-xl border border-[#dddddd] text-[13px] font-semibold text-[#555a64] hover:bg-[#f8fafc] transition"
                >
                  Chọn món khác
                </button>
                <button
                  onClick={handleAddItemToPortion}
                  disabled={isAddingItem}
                  className="flex-1 py-3 bg-[#A30029] hover:bg-[#850021] text-white font-bold text-[14px] rounded-xl shadow-md transition disabled:opacity-50 cursor-pointer"
                >
                  {isAddingItem ? 'Đang thêm...' : 'Thêm vào phần của tôi'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
