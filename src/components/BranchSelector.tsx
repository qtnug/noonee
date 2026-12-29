'use client';

/**
 * Component chọn cơ sở phục vụ (BranchSelector) của hệ thống NooNee Food.
 * Cho phép khách hàng xem chi nhánh đang được chọn và chuyển đổi nhanh giữa các cơ sở
 * thông qua popover dropdown có hiệu ứng đóng/mở mượt mà.
 */

import React, { useState, useRef, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useBranch } from '@/context/BranchContext';
import { CiLocationOn, CiCircleChevDown } from 'react-icons/ci';

/**
 * Thuộc tính đầu vào cho component BranchSelector.
 */
interface BranchSelectorProps {
  /** Kích thước thu gọn (dùng cho thanh điều hướng hoặc không gian hẹp). */
  compact?: boolean;
}

/**
 * Hiển thị nút chọn cơ sở hiện tại và danh sách chi nhánh trong dropdown.
 * Lấy trạng thái và hàm cập nhật chi nhánh từ `BranchContext`.
 */
export default function BranchSelector({ compact = false }: BranchSelectorProps) {
  const { currentBranch, allBranches, selectBranch } = useBranch();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Tự động đóng dropdown khi người dùng nhấn chuột ra ngoài vùng component
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <div className="relative inline-block text-left" ref={dropdownRef}>
      {/* Nút kích hoạt dropdown: hiển thị biểu tượng định vị và tên viết tắt cơ sở hiện tại */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={`flex items-center gap-1 sm:gap-1.5 rounded-lg border border-[#e2d5c8] bg-white/95 hover:bg-white hover:border-[#A30029] text-[#181d26] transition shadow-2xs group cursor-pointer ${
          compact ? 'px-2 py-1.5 sm:px-3 text-[11px] sm:text-[13px]' : 'px-3 py-1.5 text-[13px]'
        }`}
        title="Bấm để đổi cơ sở phục vụ"
      >
        <span className="w-4 h-4 sm:w-5 sm:h-5 rounded-full bg-red-50 text-[#A30029] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
          <CiLocationOn className="w-3 h-3 sm:w-3.5 sm:h-3.5 stroke-2 text-[#A30029]" />
        </span>
        <span className={`font-bold text-[#A30029] truncate ${compact ? 'max-w-[78px] sm:max-w-[150px]' : 'max-w-[130px] sm:max-w-[160px]'}`}>
          {currentBranch.shortName}
        </span>
        <CiCircleChevDown
          className={`w-3.5 h-3.5 text-gray-400 group-hover:text-[#A30029] shrink-0 transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-[#A30029]' : ''
          }`}
        />
      </button>

      {/* Hộp thoại thả xuống: hiển thị danh sách các cơ sở kèm địa chỉ chi tiết */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-[280px] sm:w-[320px] bg-white rounded-xl shadow-xl border border-gray-200 p-2 z-50 space-y-2"
          >
            {allBranches.map((branch) => {
              // Xác định chi nhánh đang được chọn để tô nổi bật đường viền và nền
              const isSelected = branch.id === currentBranch.id;

              return (
                <button
                  key={branch.id}
                  type="button"
                  onClick={() => {
                    // Cập nhật chi nhánh toàn cục và đóng dropdown ngay sau khi chọn
                    selectBranch(branch.id);
                    setIsOpen(false);
                  }}
                  className={`w-full p-2.5 rounded-lg text-left transition-all duration-150 cursor-pointer flex flex-col gap-0.5 active:scale-[0.99] ${
                    isSelected
                      ? 'border-2 border-[#A30029] bg-red-50/50 shadow-xs'
                      : 'border border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                  }`}
                >
                  <span className={`text-[13px] font-bold ${isSelected ? 'text-[#A30029]' : 'text-gray-900'}`}>
                    {branch.name}
                  </span>
                  <span className="text-[12px] text-gray-600 flex items-center gap-1">
                    <CiLocationOn className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                    <span className="truncate">{branch.address}</span>
                  </span>
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
