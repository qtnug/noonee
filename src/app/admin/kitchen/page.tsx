'use client';

/**
 * Màn hình Điều phối Bếp (KDS - Kitchen Display System) của NooNee Food.
 * Chức năng dành riêng cho nhân viên bếp: Tiếp nhận phiếu món mới (Pending -> Processing),
 * chế biến và báo xong món ra quầy bàn giao cho phục vụ / shipper (Processing -> Delivering).
 * Không bao gồm nghiệp vụ thu tiền hay xác nhận giao hoàn tất cho khách (thuộc trang Quản lý đơn hàng).
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import Link from 'next/link';
import {
  CiRedo as RefreshCw,
  CiClock2 as Clock,
  CiCircleCheck as CheckCircle2,
  CiCircleChevRight as ArrowRight,
} from 'react-icons/ci';
import { useAdminBranch } from '@/context/AdminBranchContext';
import type { Order } from '@/types';

/** Trạng thái bếp được phép chuyển đổi từ màn hình KDS */
type KitchenNextStatus = 'Processing' | 'Delivering';

/**
 * Tính số phút đã trôi qua kể từ thời điểm tạo đơn (`iso`) đến hiện tại.
 */
function minutesSince(iso: string): number {
  const ms = Date.now() - new Date(iso).getTime();
  return Math.max(0, Math.floor(ms / 60000));
}

/**
 * Component màn hình KDS chuyên biệt cho nhân viên bếp theo dõi và báo ra món theo thời gian thực.
 */
export default function AdminKitchenPage() {
  const { adminBranch } = useAdminBranch();
  const [orders, setOrders] = useState<Order[]>([]);
  const [soundOn, setSoundOn] = useState(true);
  const [filterType, setFilterType] = useState<'all' | 'dinein' | 'online'>('all');
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const knownPendingCodes = useRef<Set<string>>(new Set());
  const initialized = useRef(false);

  /**
   * Phát tiếng chuông 2 nốt bằng Web Audio API khi có phiếu món mới vào bếp.
   */
  const playBeep = () => {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.setValueAtTime(1174, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.14, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.42);
    } catch {}
  };

  /**
   * Lấy danh sách các đơn đang hoạt động trong quy trình bếp (loại bỏ đơn đã hoàn thành hoặc đã hủy).
   */
  const fetchOrders = useCallback(async () => {
    try {
      const q = new URLSearchParams({ limit: '60', includeItems: '1' });
      if (adminBranch !== 'all') q.set('branch', String(adminBranch));
      if (filterType !== 'all') q.set('orderType', filterType);

      const res = await fetch(`/api/orders?${q.toString()}`);
      const data = await res.json();
      if (data.success) {
        const list: Order[] = (data.data || []).filter(
          (o: Order) => o.status !== 'Cancelled' && o.status !== 'Completed'
        );
        const pendingCodes = list.filter((o) => o.status === 'Pending').map((o) => o.orderCode);
        if (
          initialized.current &&
          soundOn &&
          pendingCodes.some((code) => !knownPendingCodes.current.has(code))
        ) {
          playBeep();
        }
        knownPendingCodes.current = new Set(pendingCodes);
        initialized.current = true;
        setOrders(list);
      }
    } catch (e) {
      console.error(e);
    }
  }, [adminBranch, filterType, soundOn]);

  useEffect(() => {
    fetchOrders();
    const id = setInterval(fetchOrders, 4000);
    return () => clearInterval(id);
  }, [fetchOrders]);

  /**
   * Bếp chỉ thực hiện 2 bước trong phạm vi nhà bếp:
   * - `Pending` -> `Processing` (Nhận phiếu bắt đầu nấu)
   * - `Processing` -> `Delivering` (Nấu xong, đặt tại quầy ra món cho phục vụ hoặc đóng gói giao Shipper)
   */
  const advanceKitchenStatus = async (order: Order, nextStatus: KitchenNextStatus) => {
    if (order.status !== 'Pending' && order.status !== 'Processing') return;
    setBusyCode(order.orderCode);
    try {
      await fetch(`/api/orders/${order.orderCode}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      await fetchOrders();
    } finally {
      setBusyCode(null);
    }
  };

  const pendingList = orders.filter((o) => o.status === 'Pending');
  const cookingList = orders.filter((o) => o.status === 'Processing');
  const readyList = orders.filter((o) => o.status === 'Delivering');

  /**
   * Render phiếu chế biến (kitchen ticket) tập trung vào món ăn, số lượng, topping, ghi chú và thời gian chờ.
   */
  const renderCard = (o: Order) => {
    const mins = minutesSince(o.createdAt);
    const isDineIn = o.orderType === 'dinein';
    const totalPortions = (o.items || []).reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);

    const nextAction =
      o.status === 'Pending'
        ? {
            next: 'Processing' as KitchenNextStatus,
            label: 'Nhận vào bếp',
            cls: 'bg-[#A30029] hover:bg-[#850021]',
          }
        : o.status === 'Processing'
          ? {
              next: 'Delivering' as KitchenNextStatus,
              label: isDineIn ? 'Xong món · Gọi phục vụ' : 'Xong món · Bàn giao Ship',
              cls: 'bg-[#2563eb] hover:bg-[#1d4ed8]',
            }
          : null;

    return (
      <div
        key={o.orderCode}
        className={`bg-white rounded-[10px] border p-3.5 space-y-3 shadow-xs ${
          o.status === 'Pending' ? 'border-2 border-[#A30029]' : 'border-[#dddddd]'
        }`}
      >
        {/* Mã phiếu, kênh phục vụ (Tại bàn / Mang đi) và đồng hồ đếm thời gian chờ */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-mono font-bold text-[15px] text-[#181d26]">#{o.orderCode}</span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                  isDineIn
                    ? 'bg-[#f3e8ff] text-[#6b21a8] border-[#e9d5ff]'
                    : 'bg-[#eff6ff] text-[#2563eb] border-[#bfdbfe]'
                }`}
              >
                {isDineIn ? `TẠI BÀN · ${o.tableName || 'QR'}` : 'ĐÓNG GÓI · ONLINE'}
              </span>
            </div>
            <div className="text-[12px] text-[#64748b] mt-0.5">{o.customerName}</div>
          </div>

          <span
            className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded ${
              mins >= 15 ? 'bg-[#fff1f2] text-[#A30029]' : 'bg-[#f8fafc] text-[#41454d]'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            {mins === 0 ? 'Vừa xong' : `${mins}p`}
          </span>
        </div>

        {/* Danh sách món ăn, định lượng, topping và lưu ý khẩu vị */}
        <ul className="space-y-1.5 border-t border-b border-[#f1f5f9] py-2.5 text-[13px]">
          {(o.items || []).length === 0 ? (
            <li className="text-[#9297a0] text-[12px]">Đang đồng bộ danh sách món...</li>
          ) : (
            (o.items || []).map((it, idx) => (
              <li key={idx} className="space-y-0.5">
                <div className="font-semibold text-[#181d26]">
                  <span className="text-[#A30029] font-bold mr-1.5">{it.quantity}×</span>
                  {it.productName}
                </div>
                {it.toppings && <div className="text-[11px] text-[#41454d] pl-5">+ {it.toppings}</div>}
                {it.note && <div className="text-[11px] text-[#A30029] italic pl-5">Lưu ý: {it.note}</div>}
              </li>
            ))
          )}
        </ul>

        {o.notes && (
          <div className="text-[12px] bg-[#fffbeb] border border-[#fde68a] text-[#92400e] px-2.5 py-1.5 rounded-[6px]">
            Ghi chú phiếu: {o.notes}
          </div>
        )}

        {/* Chân phiếu bếp: Tổng số phần ăn cần ra và nút thao tác bếp (hoặc trạng thái đã bàn giao tại quầy) */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="text-[12px] text-[#41454d]">
            Tổng: <strong className="text-[#181d26]">{totalPortions} phần</strong>
          </div>

          {nextAction ? (
            <button
              type="button"
              disabled={busyCode === o.orderCode}
              onClick={() => advanceKitchenStatus(o, nextAction.next)}
              className={`h-8 px-3 text-white text-[12px] font-semibold rounded-[6px] disabled:opacity-50 cursor-pointer ${nextAction.cls}`}
            >
              {busyCode === o.orderCode ? '...' : nextAction.label}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-[6px] bg-[#f0fdf4] text-[#15803d] border border-[#bbf7d0]">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{isDineIn ? 'Đã ra quầy · Chờ bưng bàn' : 'Đã đóng gói · Chờ Shipper'}</span>
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Thanh tiêu đề KDS và các nút lọc kênh, bật/tắt chuông báo, làm mới thủ công */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-normal text-[#181d26]">Màn hình Điều phối Bếp (KDS)</h1>
          <p className="text-[13px] text-[#41454d] mt-1">
            Tiếp nhận phiếu món, chế biến và báo ra quầy theo thời gian thực (4s). Thu tiền &amp; xác nhận hoàn tất đơn thực hiện tại{' '}
            <Link href="/admin/orders" className="text-[#A30029] font-semibold hover:underline inline-flex items-center gap-0.5">
              <span>Quản lý đơn hàng</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {([
            { k: 'all' as const, l: 'Tất cả phiếu' },
            { k: 'dinein' as const, l: 'Ăn tại bàn' },
            { k: 'online' as const, l: 'Đóng gói Online' },
          ]).map((t) => (
            <button
              key={t.k}
              type="button"
              onClick={() => setFilterType(t.k)}
              className={`h-9 px-3 rounded-[6px] text-[12px] font-semibold border cursor-pointer ${
                filterType === t.k
                  ? 'bg-[#181d26] text-white border-[#181d26]'
                  : 'bg-white text-[#41454d] border-[#dddddd]'
              }`}
            >
              {t.l}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setSoundOn((s) => !s)}
            className={`h-9 px-3 rounded-[6px] text-[12px] font-semibold border cursor-pointer ${
              soundOn
                ? 'bg-[#f0fdf4] text-[#16a34a] border-[#bbf7d0]'
                : 'bg-white text-[#64748b] border-[#dddddd]'
            }`}
          >
            {soundOn ? 'Chuông báo: BẬT' : 'Chuông báo: TẮT'}
          </button>
          <button
            type="button"
            onClick={fetchOrders}
            className="h-9 px-3 bg-white border border-[#dddddd] rounded-[6px] text-[#41454d] hover:bg-[#f8fafc] cursor-pointer"
            title="Làm mới ngay"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Bảng KDS 3 giai đoạn trong nhà bếp: Chờ bếp nhận -> Đang chế biến -> Đã xong món (Chờ phục vụ / Ship) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        <div className="bg-[#f8fafc] border border-[#dddddd] rounded-[10px] p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-bold uppercase tracking-wider text-[#A30029]">
              1. Chờ bếp nhận ({pendingList.length})
            </h2>
          </div>
          {pendingList.length === 0 ? (
            <p className="text-[12px] text-[#9297a0] py-8 text-center">Không có phiếu món mới</p>
          ) : (
            pendingList.map(renderCard)
          )}
        </div>

        <div className="bg-[#f8fafc] border border-[#dddddd] rounded-[10px] p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-bold uppercase tracking-wider text-[#2563eb]">
              2. Đang chế biến ({cookingList.length})
            </h2>
          </div>
          {cookingList.length === 0 ? (
            <p className="text-[12px] text-[#9297a0] py-8 text-center">Bếp đang trống</p>
          ) : (
            cookingList.map(renderCard)
          )}
        </div>

        <div className="bg-[#f8fafc] border border-[#dddddd] rounded-[10px] p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-bold uppercase tracking-wider text-[#16a34a]">
              3. Đã xong món · Chờ lấy ({readyList.length})
            </h2>
          </div>
          {readyList.length === 0 ? (
            <p className="text-[12px] text-[#9297a0] py-8 text-center">Chưa có món chờ phục vụ / giao Ship</p>
          ) : (
            readyList.map(renderCard)
          )}
        </div>
      </div>
    </div>
  );
}
