'use client';

/**
 * Thanh điều khiển phân trang dùng chung cho các bảng và lưới danh sách trong khu vực Quản trị (Admin).
 */

import React from 'react';

interface AdminPaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  unitLabel?: string;
  onPageChange: (page: number) => void;
  standalone?: boolean;
  compact?: boolean;
}

export default function AdminPagination({
  currentPage,
  totalItems,
  pageSize,
  unitLabel = 'mục',
  onPageChange,
  standalone = false,
  compact = false,
}: AdminPaginationProps) {
  if (totalItems <= 0) return null;

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = Math.min((safePage - 1) * pageSize + 1, totalItems);
  const endIdx = Math.min(safePage * pageSize, totalItems);

  const visiblePages = Array.from({ length: totalPages }, (_, i) => i + 1).filter(
    (p) => p === 1 || p === totalPages || Math.abs(p - safePage) <= 1
  );

  return (
    <div
      className={`${
        compact ? 'px-3.5 py-2.5 text-[12px]' : 'px-4 sm:px-6 py-3.5 text-[13px]'
      } ${
        standalone
          ? 'bg-white rounded-[10px] border border-[#dddddd]'
          : 'border-t border-[#dddddd] bg-[#f8fafc]'
      } flex flex-col sm:flex-row items-center justify-between gap-2.5 text-[#41454d]`}
    >
      <div>
        Hiển thị <strong>{startIdx}</strong> - <strong>{endIdx}</strong> /{' '}
        <strong>{totalItems}</strong> {unitLabel}
      </div>

      <div className="flex items-center gap-1.5 flex-wrap justify-center">
        <button
          type="button"
          onClick={() => onPageChange(Math.max(1, safePage - 1))}
          disabled={safePage === 1}
          className="px-2.5 py-1.5 bg-white border border-[#dddddd] rounded-lg text-xs font-semibold hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
        >
          Trước
        </button>

        {visiblePages.map((page, idx, arr) => {
          const prevPage = arr[idx - 1];
          return (
            <React.Fragment key={page}>
              {prevPage && page - prevPage > 1 && <span className="px-1 text-[#9297a0]">...</span>}
              <button
                type="button"
                onClick={() => onPageChange(page)}
                className={`w-8 h-8 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  safePage === page
                    ? 'bg-[#A30029] text-white'
                    : 'bg-white border border-[#dddddd] text-[#181d26] hover:bg-gray-50'
                }`}
              >
                {page}
              </button>
            </React.Fragment>
          );
        })}

        <button
          type="button"
          onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
          disabled={safePage === totalPages}
          className="px-2.5 py-1.5 bg-white border border-[#dddddd] rounded-lg text-xs font-semibold hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
        >
          Sau
        </button>
      </div>
    </div>
  );
}
