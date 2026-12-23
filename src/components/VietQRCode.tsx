'use client';

/**
 * Component hiển thị mã QR thanh toán chuyển khoản ngân hàng qua VietQR / SePay của NooNee Food.
 * Hỗ trợ sao chép số tài khoản và nội dung chuyển khoản (mã đơn hàng), hiển thị trạng thái
 * thanh toán thành công và cung cấp nút giả lập thanh toán Sandbox khi máy chủ bật chế độ thử nghiệm.
 */

import React, { useState } from 'react';
import Link from 'next/link';
import {
  CiReceipt as Copy,
  CiCircleCheck as Check,
  CiBarcode as QrCode,
  CiCircleAlert as AlertCircle,
  CiRedo as RefreshCw,
  CiCircleCheck as CheckCircle2,
} from 'react-icons/ci';
import { formatVND } from '@/lib/utils';
import { getVietQRImageUrl } from '@/lib/sepay';

/** Props cấu hình hiển thị mã thanh toán VietQR cho một đơn hàng. */
interface VietQRCodeProps {
  orderCode: string;
  amount: number;
  bankName?: string;
  accountNo?: string;
  accountName?: string;
  simulationEnabled?: boolean;
  loadingConfig?: boolean;
  isPaid?: boolean;
  onPaymentSuccess?: () => void;
}

/**
 * Khung thanh toán chuyển khoản VietQR kèm thông tin tài khoản nhận và tùy chọn giả lập Sandbox.
 */
export default function VietQRCode({
  orderCode,
  amount,
  bankName = '',
  accountNo = '',
  accountName = '',
  simulationEnabled = false,
  loadingConfig = false,
  isPaid = false,
  onPaymentSuccess,
}: VietQRCodeProps) {
  const [copiedAcc, setCopiedAcc] = useState(false);
  const [copiedMemo, setCopiedMemo] = useState(false);
  const [isSimulating, setIsSimulating] = useState(false);
  const [internalIsPaid, setInternalIsPaid] = useState(false);
  const [simulateError, setSimulateError] = useState('');

  // Hợp nhất trạng thái đã thanh toán từ prop bên ngoài hoặc từ giả lập nội bộ
  const isPaymentDone = Boolean(isPaid || internalIsPaid);
  // Kiểm tra cấu hình ngân hàng bắt buộc đã được thiết lập đầy đủ chưa
  const isBankConfigured = Boolean(bankName.trim() && accountNo.trim());

  // Tạo URL ảnh QR VietQR kèm sẵn số tiền và nội dung chuyển khoản là mã đơn hàng
  const qrImageUrl = isBankConfigured
    ? getVietQRImageUrl({
        bankId: bankName,
        accountNo,
        accountName,
        amount,
        memo: orderCode,
      })
    : '';

  // Sao chép số tài khoản ngân hàng vào clipboard
  const handleCopyAcc = () => {
    if (!accountNo) return;
    navigator.clipboard.writeText(accountNo);
    setCopiedAcc(true);
    setTimeout(() => setCopiedAcc(false), 2000);
  };

  // Sao chép nội dung chuyển khoản (mã đơn hàng) để khách dán khi chuyển tiền
  const handleCopyMemo = () => {
    navigator.clipboard.writeText(orderCode);
    setCopiedMemo(true);
    setTimeout(() => setCopiedMemo(false), 2000);
  };

  // Gọi API giả lập webhook SePay để đánh dấu đơn đã thanh toán trong môi trường Sandbox
  const handleSimulatePayment = async () => {
    setIsSimulating(true);
    setSimulateError('');
    try {
      const res = await fetch('/api/sepay/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderCode,
          amount,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setInternalIsPaid(true);
        if (onPaymentSuccess) {
          onPaymentSuccess();
        }
      } else {
        setSimulateError(data.message || 'Không thể thực hiện giả lập thanh toán');
      }
    } catch (e: any) {
      console.error('Simulation error:', e);
      setSimulateError('Lỗi kết nối giả lập thanh toán: ' + (e.message || 'Vui lòng thử lại'));
    } finally {
      setIsSimulating(false);
    }
  };

  // Giao diện xác nhận khi đơn hàng đã thanh toán thành công
  if (isPaymentDone) {
    return (
      <div className="bg-white border border-[#dddddd] rounded-[10px] p-6 text-center space-y-3 shadow-xs">
        <div className="w-12 h-12 bg-emerald-50 border border-emerald-200 text-emerald-600 rounded-full flex items-center justify-center mx-auto">
          <CheckCircle2 className="w-6 h-6" />
        </div>
        <h3 className="text-lg font-bold text-[#181d26]">Thanh toán thành công!</h3>
        <p className="text-[13px] text-[#41454d]">
          Đơn hàng <span className="font-mono font-bold text-[#181d26]">#{orderCode}</span> đã được chuyển vào bếp.
        </p>
        <div className="pt-1">
          <Link
            href={`/orders/${orderCode}?paymentSuccess=true`}
            className="inline-flex items-center justify-center bg-[#A30029] hover:bg-[#850021] text-white text-[13px] font-semibold px-5 py-2.5 rounded-[6px] shadow-xs transition"
          >
            Theo dõi đơn hàng
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white border border-[#dddddd] rounded-[12px] p-6 sm:p-8 space-y-6 shadow-xs">
      <div className="text-center space-y-2">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[4px] bg-[#fff1f2] text-[#A30029] text-[12px] font-bold border border-[#fecdd3]">
          <QrCode className="w-3.5 h-3.5" />
          <span>Thanh toán Chuyển khoản VietQR</span>
        </div>
        <h3 className="text-2xl font-semibold text-[#181d26]">Quét mã QR để thanh toán</h3>
        <p className="text-[13px] text-[#41454d]">
          Mở ứng dụng ngân hàng bất kỳ (Vietcombank, MB, Techcombank, VPBank...) để quét mã
        </p>
      </div>

      {/* Khu vực hiển thị ảnh mã QR hoặc trạng thái cấu hình ngân hàng */}
      {loadingConfig ? (
        <div className="flex flex-col items-center justify-center py-10 space-y-2 text-[#41454d]">
          <RefreshCw className="w-6 h-6 animate-spin text-[#A30029]" />
          <span className="text-[13px]">Đang tải cấu hình thanh toán VietQR...</span>
        </div>
      ) : !isBankConfigured ? (
        <div className="bg-amber-50 border border-amber-200 rounded-[10px] p-5 text-center space-y-2">
          <AlertCircle className="w-7 h-7 text-amber-600 mx-auto" />
          <h4 className="text-[14px] font-semibold text-amber-900">
            Chưa cấu hình tài khoản ngân hàng VietQR
          </h4>
          <p className="text-[12px] text-amber-800 leading-relaxed">
            Vui lòng cấu hình <code className="font-mono font-semibold">SEPAY_BANK_NAME</code>,{' '}
            <code className="font-mono font-semibold">SEPAY_BANK_ACCOUNT</code> và{' '}
            <code className="font-mono font-semibold">SEPAY_ACCOUNT_NAME</code> trong file{' '}
            <code className="font-mono font-semibold">.env.local</code> rồi khởi động lại server.
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-col items-center justify-center">
            <div className="p-4 bg-white border-2 border-[#fecdd3] rounded-[10px] relative shadow-xs">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrImageUrl}
                alt="Mã VietQR thanh toán"
                className="w-56 h-56 sm:w-64 sm:h-64 object-contain rounded-[6px]"
              />
              <div className="absolute inset-x-0 -bottom-3 flex justify-center">
                <span className="bg-[#A30029] text-white text-[11px] font-bold px-3 py-0.5 rounded-full shadow-xs">
                  Khớp lệnh tự động sau 3 giây
                </span>
              </div>
            </div>
          </div>

          {/* Bảng thông tin chuyển khoản ngân hàng chi tiết */}
          <div className="bg-[#f8fafc] rounded-[10px] p-4 sm:p-5 border border-[#dddddd] space-y-3 text-[13px]">
            <div className="flex justify-between items-center py-1.5 border-b border-[#dddddd]">
              <span className="text-[#41454d]">Ngân hàng nhận:</span>
              <span className="font-semibold text-[#181d26]">{bankName}</span>
            </div>

            <div className="flex justify-between items-center py-1.5 border-b border-[#dddddd]">
              <span className="text-[#41454d]">Số tài khoản:</span>
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold text-[#A30029] text-[15px]">{accountNo}</span>
                <button
                  onClick={handleCopyAcc}
                  className="p-1 text-[#9297a0] hover:text-[#A30029] hover:bg-white rounded-[4px] border border-transparent hover:border-[#dddddd] transition"
                  title="Sao chép số tài khoản"
                >
                  {copiedAcc ? <Check className="w-3.5 h-3.5 text-[#006400]" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            {accountName && (
              <div className="flex justify-between items-center py-1.5 border-b border-[#dddddd]">
                <span className="text-[#41454d]">Chủ tài khoản:</span>
                <span className="font-semibold text-[#181d26]">{accountName}</span>
              </div>
            )}

            <div className="flex justify-between items-center py-1.5 border-b border-[#dddddd]">
              <span className="text-[#41454d]">Số tiền cần thanh toán:</span>
              <span className="font-bold text-[#A30029] text-[16px]">{formatVND(amount)}</span>
            </div>

            <div className="flex justify-between items-center py-2 bg-white p-3 rounded-[6px] border border-[#fecdd3]">
              <div className="space-y-0.5">
                <span className="text-[#181d26] font-semibold block">Nội dung chuyển khoản (bắt buộc):</span>
                <span className="text-[11px] text-[#9297a0]">Giữ nguyên mã đơn để hệ thống tự động xác nhận</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold text-[#A30029] text-[15px] bg-[#fff1f2] px-2.5 py-1 rounded-[4px] border border-[#fecdd3]">
                  {orderCode}
                </span>
                <button
                  onClick={handleCopyMemo}
                  className="p-1.5 bg-white text-[#41454d] hover:text-[#A30029] rounded-[4px] border border-[#dddddd] hover:bg-[#fff1f2] transition"
                  title="Sao chép nội dung"
                >
                  {copiedMemo ? <Check className="w-4 h-4 text-[#006400]" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          {/* Trạng thái kiểm tra giao dịch tự động theo thời gian thực */}
          <div className="flex items-center justify-center gap-2 text-[13px] text-[#41454d] pt-1">
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#A30029]" />
            <span>Hệ thống đang tự động kiểm tra giao dịch chuyển khoản...</span>
          </div>
        </>
      )}

      {/* Nút giả lập thanh toán thử nghiệm - Chỉ hiển thị khi máy chủ bật chế độ Sandbox */}
      {simulationEnabled && (
        <div className="pt-2 border-t border-[#dddddd] flex flex-col items-center justify-center gap-2">
          <div className="flex items-center justify-center gap-2">
            <span className="text-[11px] text-[#9297a0]">Thử nghiệm:</span>
            <button
              type="button"
              onClick={handleSimulatePayment}
              disabled={isSimulating}
              className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-[4px] text-[11px] font-medium transition cursor-pointer disabled:opacity-50"
              title="Giả lập chuyển khoản thành công để test đơn hàng"
            >
              {isSimulating ? (
                <>
                  <RefreshCw className="w-3 h-3 animate-spin text-amber-800" />
                  <span>Đang xử lý...</span>
                </>
              ) : (
                <span>⚡ Giả lập thanh toán (Sandbox)</span>
              )}
            </button>
          </div>
          {simulateError && (
            <p className="text-[12px] text-[#A30029] font-medium">{simulateError}</p>
          )}
        </div>
      )}
    </div>
  );
}
