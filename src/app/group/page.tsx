'use client';

/**
 * Trang Đặt đơn nhóm (Group Order Landing Page) của NooNee Food.
 *
 * Nghiệp vụ chính:
 * - Giới thiệu các bậc giảm giá theo quy mô nhóm (3–4 người giảm 2%, 5–9 người giảm 5%, đủ 10 người giảm 10%).
 * - Cho phép người dùng đã đăng nhập tạo phòng đặt đơn nhóm mới (chọn tên trưởng nhóm và cơ sở phục vụ)
 *   hoặc nhập mã nhóm để tham gia phòng có sẵn.
 * - Lưu `memberId` và tên hiển thị vào `localStorage` theo mã phòng để giữ định danh thành viên khi vào trang `/group/[code]`.
 */

import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  CiUser as Users,
  CiCirclePlus as PlusCircle,
  CiLogin as LogIn,
  CiCircleCheck as CheckCircle2,
  CiCircleChevRight as ArrowRight,
  CiCircleCheck as ShieldCheck,
  CiRedo as Loader2,
  CiMapPin as MapPin,
} from 'react-icons/ci';
import { useAuth } from '@/context/AuthContext';
import { useBranch } from '@/context/BranchContext';
import { BRANCHES } from '@/lib/branches';

/**
 * Component trang `/group`: điểm bắt đầu để tạo mới hoặc tham gia phòng đặt đơn nhóm.
 */
export default function GroupOrderLandingPage() {
  const router = useRouter();
  // Thông tin tài khoản đang đăng nhập và ngữ cảnh chi nhánh hiện tại
  const { user, isLoading, getAuthHeader } = useAuth();
  const { currentBranch, isBranchReady } = useBranch();

  // Trạng thái tab thao tác, biểu mẫu tạo/tham gia nhóm và thông báo lỗi
  const [activeTab, setActiveTab] = useState<'create' | 'join'>('create');
  const [hostName, setHostName] = useState(user?.fullName || '');
  const [selectedBranchId, setSelectedBranchId] = useState<number>(currentBranch?.id || 1);
  const [groupCode, setGroupCode] = useState('');
  const [joinName, setJoinName] = useState(user?.fullName || '');
  const [isCreating, setIsCreating] = useState(false);
  const [isJoining, setIsJoining] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  // Cờ đánh dấu người dùng đã tự tay đổi cơ sở trong form để tránh bị ghi đè khi BranchContext load xong
  const hasChosenBranchRef = useRef(false);

  // Đồng bộ cơ sở mặc định theo BranchContext nếu người dùng chưa chọn thủ công
  useEffect(() => {
    if (isBranchReady && !hasChosenBranchRef.current && currentBranch?.id) {
      setSelectedBranchId(currentBranch.id);
    }
  }, [isBranchReady, currentBranch?.id]);

  // Tự động điền tên hiển thị mặc định từ tài khoản đang đăng nhập khi ô nhập còn trống
  useEffect(() => {
    const fallbackName = user?.fullName || user?.username || '';
    if (!fallbackName) return;
    setHostName((prev) => (prev.trim() ? prev : fallbackName));
    setJoinName((prev) => (prev.trim() ? prev : fallbackName));
  }, [user?.fullName, user?.username]);

  /**
   * Xử lý tạo phòng đặt đơn nhóm mới.
   * Yêu cầu đã đăng nhập, gửi thông tin trưởng nhóm + cơ sở tới `/api/group/create` và chuyển sang phòng vừa tạo.
   */
  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!user) {
      setErrorMsg('Vui lòng đăng nhập tài khoản trước khi tạo phòng nhóm.');
      return;
    }
    const name = hostName.trim() || user?.fullName || 'Trưởng nhóm';

    setIsCreating(true);
    try {
      const res = await fetch('/api/group/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify({ hostName: name, branchId: selectedBranchId }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || 'Không thể tạo nhóm');
      }

      // Lưu mã thành viên và tên hiển thị vào localStorage cho phòng nhóm này
      if (typeof window !== 'undefined' && data.memberId) {
        localStorage.setItem(`noonee_group_member_${data.data.code}`, data.memberId);
        localStorage.setItem(`noonee_group_name_${data.data.code}`, name);
      }

      router.push(`/group/${data.data.code}`);
    } catch (err: any) {
      setErrorMsg(err.message || 'Đã có lỗi xảy ra');
    } finally {
      setIsCreating(false);
    }
  };

  /**
   * Xử lý tham gia phòng đặt đơn nhóm bằng mã code.
   * Kiểm tra đăng nhập, tái sử dụng `memberId` cũ trong localStorage (nếu có) và chuyển hướng vào phòng nhóm.
   */
  const handleJoinGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!user) {
      setErrorMsg('Vui lòng đăng nhập tài khoản trước khi tham gia phòng nhóm.');
      return;
    }
    const code = groupCode.trim().toUpperCase();
    const name = joinName.trim() || user?.fullName;

    if (!code) {
      setErrorMsg('Vui lòng nhập mã nhóm');
      return;
    }
    if (!name) {
      setErrorMsg('Vui lòng nhập tên của bạn để tham gia nhóm');
      return;
    }

    setIsJoining(true);
    try {
      // Lấy memberId đã lưu trước đó (nếu từng vào phòng này) để khôi phục đúng thành viên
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

      // Lưu mã thành viên và tên hiển thị vào localStorage
      if (typeof window !== 'undefined' && data.member?.id) {
        localStorage.setItem(`noonee_group_member_${code}`, data.member.id);
        localStorage.setItem(`noonee_group_name_${code}`, name);
      }

      router.push(`/group/${code}`);
    } catch (err: any) {
      setErrorMsg(err.message || 'Đã có lỗi xảy ra');
    } finally {
      setIsJoining(false);
    }
  };

  return (
    <div className="bg-[#fcfbf9] min-h-screen py-10">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-10">
        {/* Phần giới thiệu (Hero) tính năng đặt đơn nhóm */}
        <div className="text-center space-y-4 pt-4">
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold text-[#181d26] tracking-tight">
            Cùng Nhau Chọn Món, <span className="text-[#A30029]">Giảm Đến 10%</span>
          </h1>
          <p className="text-[15px] sm:text-[16px] text-[#41454d] max-w-2xl mx-auto">
            Không còn phải chuyền tay nhau điện thoại hay chụp màn hình hỏi từng người. Mọi người vào nhóm cùng chọn món, trưởng nhóm thanh toán 1 lần duy nhất với ưu đãi giảm trực tiếp!
          </p>
        </div>

        {/* Bảng các mốc ưu đãi giảm giá theo số lượng thành viên nhóm */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white rounded-2xl p-5 border border-[#e5e7eb] shadow-sm relative overflow-hidden flex flex-col justify-between">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#41454d] bg-[#f3f4f6] px-2.5 py-1 rounded-full">
                <Users className="w-3.5 h-3.5 text-[#A30029]" />
                Từ 3 - 4 người
              </div>
              <div className="text-3xl font-extrabold text-[#181d26]">
                Giảm 2%
              </div>
              <p className="text-[13px] text-[#555a64]">
                Giảm trực tiếp vào tổng hóa đơn, không cần nhập mã khuyến mại.
              </p>
            </div>
            <div className="mt-4 pt-3 border-t border-dashed border-[#e5e7eb] text-[12px] text-[#059669] font-medium flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> Thích hợp nhóm bạn thân
            </div>
          </div>

          <div className="bg-gradient-to-br from-[#fff1f2] to-white rounded-2xl p-5 border-2 border-[#A30029]/30 shadow-md relative overflow-hidden flex flex-col justify-between">
            <div className="absolute top-0 right-0 bg-[#A30029] text-white text-[11px] font-bold px-3 py-0.5 rounded-bl-lg uppercase tracking-wider">
              Phổ biến nhất
            </div>
            <div className="space-y-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#A30029] bg-[#fee2e2] px-2.5 py-1 rounded-full">
                <Users className="w-3.5 h-3.5 text-[#A30029]" />
                Từ 5 - 9 người
              </div>
              <div className="text-3xl font-extrabold text-[#A30029]">
                Giảm 5%
              </div>
              <p className="text-[13px] text-[#555a64]">
                Ưu đãi hoàn hảo cho phòng ban, team công sở đặt cơm trưa.
              </p>
            </div>
            <div className="mt-4 pt-3 border-t border-dashed border-[#fecdd3] text-[12px] text-[#A30029] font-medium flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> Tiết kiệm đáng kể cho cả nhóm
            </div>
          </div>

          <div className="bg-gradient-to-br from-[#fef3c7] to-white rounded-2xl p-5 border border-[#fde68a] shadow-sm relative overflow-hidden flex flex-col justify-between">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#b45309] bg-[#fef3c7] px-2.5 py-1 rounded-full">
                <Users className="w-3.5 h-3.5 text-[#d97706]" />
                Đủ 10 người (Tối đa)
              </div>
              <div className="text-3xl font-extrabold text-[#b45309]">
                Giảm 10%
              </div>
              <p className="text-[13px] text-[#555a64]">
                Mức giảm cao nhất cho bữa tiệc công ty hoặc họp mặt đông vui.
              </p>
            </div>
            <div className="mt-4 pt-3 border-t border-dashed border-[#fde68a] text-[12px] text-[#b45309] font-medium flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> Giảm kịch khung 10% bill
            </div>
          </div>
        </div>

        {/* Khu vực thao tác chính: Chuyển đổi giữa tạo phòng mới và tham gia bằng mã */}
        <div className="bg-white rounded-3xl p-6 sm:p-8 border border-[#e5e7eb] shadow-xl max-w-xl mx-auto">
          {/* Nhắc người dùng đăng nhập nếu chưa có phiên tài khoản */}
          {!isLoading && !user && (
            <div className="mb-6 p-4 rounded-2xl bg-[#fff1f2] border border-[#fecdd3] space-y-3">
              <div className="space-y-1">
                <p className="text-[14px] font-bold text-[#181d26]">
                  Đăng nhập tài khoản để tạo hoặc tham gia đơn nhóm
                </p>
                <p className="text-[12px] text-[#555a64]">
                  Đơn nhóm yêu cầu tài khoản NooNee để tích lũy hạng thành viên và bảo vệ phòng đặt món của bạn.
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <Link
                  href="/login?redirect=/group"
                  className="px-4 py-2 bg-[#A30029] hover:bg-[#850021] text-white text-[13px] font-semibold rounded-[6px] transition"
                >
                  Đăng nhập
                </Link>
                <Link
                  href="/login?mode=register&redirect=/group"
                  className="px-4 py-2 bg-white border border-[#dddddd] hover:bg-[#f8fafc] text-[#181d26] text-[13px] font-semibold rounded-[6px] transition"
                >
                  Đăng ký tài khoản mới
                </Link>
              </div>
            </div>
          )}

          {/* Thanh chuyển tab Tạo phòng mới / Tham gia bằng mã */}
          <div className="grid grid-cols-2 p-1.5 bg-[#f3f4f6] rounded-2xl mb-6">
            <button
              type="button"
              onClick={() => {
                setActiveTab('create');
                setErrorMsg('');
              }}
              className={`flex items-center justify-center gap-2 py-3 rounded-xl text-[14px] font-semibold transition ${
                activeTab === 'create'
                  ? 'bg-white text-[#181d26] shadow-sm'
                  : 'text-[#555a64] hover:text-[#181d26]'
              }`}
            >
              <PlusCircle className="w-4 h-4 text-[#A30029]" />
              Tạo phòng nhóm mới
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('join');
                setErrorMsg('');
              }}
              className={`flex items-center justify-center gap-2 py-3 rounded-xl text-[14px] font-semibold transition ${
                activeTab === 'join'
                  ? 'bg-white text-[#181d26] shadow-sm'
                  : 'text-[#555a64] hover:text-[#181d26]'
              }`}
            >
              <LogIn className="w-4 h-4 text-[#A30029]" />
              Tham gia bằng mã
            </button>
          </div>

          {errorMsg && (
            <div className="mb-5 p-3.5 rounded-xl bg-[#fff1f2] border border-[#fecdd3] text-[#A30029] text-[13px] font-medium">
              {errorMsg}
            </div>
          )}

          {/* Biểu mẫu tạo phòng đặt đơn nhóm mới */}
          {activeTab === 'create' && (
            <form onSubmit={handleCreateGroup} className="space-y-4">
              <div>
                <label className="block text-[13px] font-medium text-[#41454d] mb-1.5">
                  Tên của bạn (Trưởng nhóm)
                </label>
                <input
                  type="text"
                  value={hostName}
                  onChange={(e) => setHostName(e.target.value)}
                  placeholder="Ví dụ: Hoàng Anh (Trưởng phòng), Lan Hương..."
                  className="w-full px-4 py-3 rounded-xl border border-[#dddddd] text-[14px] focus:outline-none focus:border-[#A30029] transition"
                  required
                />
                <p className="text-[12px] text-[#717680] mt-1.5">
                  Tên này sẽ hiển thị để mọi người nhận biết trưởng nhóm và người đứng ra thanh toán.
                </p>
              </div>

              <div>
                <label className="block text-[13px] font-medium text-[#41454d] mb-1.5 flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-[#A30029]" />
                  <span>Cơ sở phục vụ đơn nhóm</span>
                </label>
                <select
                  value={selectedBranchId}
                  onChange={(e) => {
                    hasChosenBranchRef.current = true;
                    setSelectedBranchId(Number(e.target.value));
                  }}
                  className="w-full px-4 py-3 rounded-xl border border-[#dddddd] text-[14px] bg-white text-[#181d26] focus:outline-none focus:border-[#A30029] transition cursor-pointer"
                >
                  {BRANCHES.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name} ({branch.address})
                    </option>
                  ))}
                </select>
                <p className="text-[12px] text-[#717680] mt-1.5">
                  Tất cả thành viên trong nhóm sẽ chọn món từ thực đơn của cơ sở này.
                </p>
              </div>

              <div className="bg-[#f8fafc] rounded-xl p-4 text-[13px] text-[#41454d] space-y-2 border border-[#e5e7eb]">
                <div className="font-semibold text-[#181d26] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#059669]" />
                  Quy định đặt đơn nhóm NooNee:
                </div>
                <ul className="list-disc pl-5 space-y-1 text-[#555a64] text-[12px]">
                  <li>Số lượng thành viên: <strong>Tối thiểu 2 người, tối đa 10 người</strong>.</li>
                  <li>Trưởng nhóm là người chốt đơn và tiến hành thanh toán cho cả nhóm.</li>
                </ul>
              </div>

              <button
                type="submit"
                disabled={isCreating}
                className="w-full py-3.5 bg-[#A30029] hover:bg-[#850021] text-white font-semibold text-[15px] rounded-[6px] shadow-md transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isCreating ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    Đang tạo phòng nhóm...
                  </>
                ) : (
                  <>
                    Tạo phòng & Lấy link mời bạn bè
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {/* Biểu mẫu tham gia phòng nhóm có sẵn bằng mã code */}
          {activeTab === 'join' && (
            <form onSubmit={handleJoinGroup} className="space-y-4">
              <div>
                <label className="block text-[13px] font-medium text-[#41454d] mb-1.5">
                  Mã nhóm (Group Code)
                </label>
                <input
                  type="text"
                  value={groupCode}
                  onChange={(e) => setGroupCode(e.target.value.toUpperCase())}
                  placeholder="Ví dụ: NN-8392"
                  className="w-full px-4 py-3 rounded-xl border border-[#dddddd] text-[15px] font-mono uppercase tracking-wider focus:outline-none focus:border-[#A30029] transition"
                  required
                />
                <p className="text-[12px] text-[#717680] mt-1.5">
                  Nhập mã nhóm 6-8 ký tự do bạn bè hoặc trưởng nhóm chia sẻ.
                </p>
              </div>

              <div>
                <label className="block text-[13px] font-medium text-[#41454d] mb-1.5">
                  Tên hiển thị của bạn
                </label>
                <input
                  type="text"
                  value={joinName}
                  onChange={(e) => setJoinName(e.target.value)}
                  placeholder="Ví dụ: Tuấn Anh, Mai Chi..."
                  className="w-full px-4 py-3 rounded-xl border border-[#dddddd] text-[14px] focus:outline-none focus:border-[#A30029] transition"
                  required
                />
                <p className="text-[12px] text-[#717680] mt-1.5">
                  Để các bạn trong nhóm biết bạn đang chọn món gì.
                </p>
              </div>

              <button
                type="submit"
                disabled={isJoining}
                className="w-full py-3.5 bg-[#A30029] hover:bg-[#850021] text-white font-semibold text-[15px] rounded-[6px] shadow-md transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isJoining ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    Đang tham gia nhóm...
                  </>
                ) : (
                  <>
                    Vào phòng chọn món ngay
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        {/* Hướng dẫn 3 bước cách thức hoạt động của tính năng đặt đơn nhóm */}
        <div className="pt-8 border-t border-[#e5e7eb]">
          <h2 className="text-xl sm:text-2xl font-bold text-[#181d26] text-center mb-8">
            Cách thức hoạt động cực kỳ đơn giản
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-white p-5 rounded-2xl border border-[#e5e7eb] space-y-3">
              <div className="w-10 h-10 rounded-xl bg-[#fee2e2] text-[#A30029] font-bold flex items-center justify-center text-base">
                1
              </div>
              <h3 className="font-bold text-[#181d26] text-[15px]">Tạo phòng & Mời bạn</h3>
              <p className="text-[13px] text-[#555a64]">
                Tạo nhóm và chia sẻ link, mã code hoặc quét mã QR cho bạn bè, đồng nghiệp.
              </p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-[#e5e7eb] space-y-3">
              <div className="w-10 h-10 rounded-xl bg-[#fee2e2] text-[#A30029] font-bold flex items-center justify-center text-base">
                2
              </div>
              <h3 className="font-bold text-[#181d26] text-[15px]">Tự do chọn món</h3>
              <p className="text-[13px] text-[#555a64]">
                Mỗi người chọn món ăn, thêm topping và ghi chú riêng trên điện thoại của mình.
              </p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-[#e5e7eb] space-y-3">
              <div className="w-10 h-10 rounded-xl bg-[#fee2e2] text-[#A30029] font-bold flex items-center justify-center text-base">
                3
              </div>
              <h3 className="font-bold text-[#181d26] text-[15px]">Chốt đơn & Giảm giá</h3>
              <p className="text-[13px] text-[#555a64]">
                Trưởng nhóm thanh toán 1 lần duy nhất, nhận ngay ưu đãi giảm trực tiếp đến 10%!
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
