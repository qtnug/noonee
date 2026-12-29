'use client';

/**
 * Trang Nhật ký thao tác Admin (Audit Logs) của NooNee Food.
 * Hỗ trợ tìm kiếm từ khóa, lọc đa tiêu chí (đối tượng, thao tác, vai trò nhân sự, khoảng ngày, cơ sở),
 * phân trang danh sách và tải dữ liệu xuống định dạng Excel (.xlsx) hoặc CSV (.csv).
 */

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  CiSearch as Search,
  CiRedo as RefreshCw,
  CiSaveDown1 as Download,
  CiCircleRemove as X,
  CiUndo as RotateCcw,
} from 'react-icons/ci';
import { useAdminBranch } from '@/context/AdminBranchContext';
import { exportSheetsToXlsx } from '@/lib/excelClient';
import AdminPagination from '@/components/AdminPagination';
import type { AdminLog } from '@/types';

const ACTION_LABELS: Record<string, { label: string; cls: string }> = {
  UPDATE_ORDER_STATUS: { label: 'Cập nhật đơn', cls: 'bg-[#eff6ff] text-[#2563eb] border-[#bfdbfe]' },
  CANCEL_ORDER: { label: 'Hủy đơn', cls: 'bg-[#fff1f2] text-[#A30029] border-[#fecdd3]' },
  CREATE_DINEIN_ORDER: { label: 'Order tại bàn', cls: 'bg-[#f3e8ff] text-[#6b21a8] border-[#e9d5ff]' },
  CREATE_TABLE: { label: 'Thêm bàn', cls: 'bg-[#f0fdf4] text-[#16a34a] border-[#bbf7d0]' },
  UPDATE_TABLE: { label: 'Sửa bàn', cls: 'bg-[#f8fafc] text-[#333840] border-[#dddddd]' },
  LOCK_TABLE: { label: 'Khóa bàn', cls: 'bg-[#fff1f2] text-[#A30029] border-[#fecdd3]' },
  UNLOCK_TABLE: { label: 'Mở bàn', cls: 'bg-[#f0fdf4] text-[#16a34a] border-[#bbf7d0]' },
  REGENERATE_TABLE_QR: { label: 'Đổi mã QR', cls: 'bg-[#fefce8] text-[#a16207] border-[#fde047]' },
  DELETE_TABLE: { label: 'Xóa bàn', cls: 'bg-[#fff1f2] text-[#A30029] border-[#fecdd3]' },
  CREATE_PRODUCT: { label: 'Thêm món', cls: 'bg-[#f0fdf4] text-[#16a34a] border-[#bbf7d0]' },
  UPDATE_PRODUCT: { label: 'Sửa món', cls: 'bg-[#eff6ff] text-[#2563eb] border-[#bfdbfe]' },
  DELETE_PRODUCT: { label: 'Xóa món', cls: 'bg-[#fff1f2] text-[#A30029] border-[#fecdd3]' },
};

const ROLE_LABELS: Record<string, string> = {
  admin: 'Tổng quản lý',
  manager: 'Quản lý',
  staff: 'Nhân viên',
};

function formatBranchLabel(branchId?: number | null): string {
  if (branchId === 2) return 'CS2 · Cầu Giấy';
  if (branchId === 1) return 'CS1 · Yên Lãng';
  return 'Toàn hệ thống';
}

function escapeCsvCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export default function AdminLogsPage() {
  const { adminBranch } = useAdminBranch();
  const [logs, setLogs] = useState<AdminLog[]>([]);
  const [loading, setLoading] = useState(true);

  // Trạng thái bộ lọc & tìm kiếm
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'Order' | 'Table' | 'Product'>('all');
  const [actionFilter, setActionFilter] = useState<string>('all');
  const [roleFilter, setRoleFilter] = useState<'all' | 'admin' | 'manager' | 'staff'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Phân trang danh sách nhật ký
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ branchId: String(adminBranch), limit: '1000' });
      if (typeFilter !== 'all') params.set('targetType', typeFilter);
      if (actionFilter !== 'all') params.set('action', actionFilter);
      if (roleFilter !== 'all') params.set('role', roleFilter);
      if (dateFrom) params.set('from', dateFrom);
      if (dateTo) params.set('to', dateTo);

      const res = await fetch(`/api/admin/logs?${params.toString()}`);
      const data = await res.json();
      if (data.success) setLogs(data.data || []);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [adminBranch, typeFilter, actionFilter, roleFilter, dateFrom, dateTo]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  // Đưa về trang 1 khi thay đổi bất kỳ bộ lọc hoặc từ khóa nào
  useEffect(() => {
    setCurrentPage(1);
  }, [adminBranch, search, typeFilter, actionFilter, roleFilter, dateFrom, dateTo]);

  // Lọc tức thì phía client kết hợp đối chiếu nhãn thao tác tiếng Việt
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (typeFilter !== 'all' && l.targetType !== typeFilter) return false;
      if (actionFilter !== 'all' && l.action !== actionFilter) return false;
      if (roleFilter !== 'all' && (l.adminRole || '').toLowerCase() !== roleFilter) return false;
      const dayStr = l.createdAt ? new Date(l.createdAt).toLocaleDateString('sv-SE') : '';
      if (dateFrom && dayStr && dayStr < dateFrom) return false;
      if (dateTo && dayStr && dayStr > dateTo) return false;

      if (!q) return true;
      const actionLabel = (ACTION_LABELS[l.action]?.label || '').toLowerCase();
      return (
        l.adminName.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        actionLabel.includes(q) ||
        (l.targetId || '').toLowerCase().includes(q) ||
        (l.details || '').toLowerCase().includes(q)
      );
    });
  }, [logs, typeFilter, actionFilter, roleFilter, dateFrom, dateTo, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedLogs = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const hasActiveFilter =
    Boolean(search.trim()) ||
    typeFilter !== 'all' ||
    actionFilter !== 'all' ||
    roleFilter !== 'all' ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const resetFilters = () => {
    setSearch('');
    setTypeFilter('all');
    setActionFilter('all');
    setRoleFilter('all');
    setDateFrom('');
    setDateTo('');
    setCurrentPage(1);
  };

  /** Chuẩn bị dữ liệu bảng chuẩn tiếng Việt phục vụ xuất Excel & CSV */
  const buildExportRows = () =>
    filtered.map((log) => ({
      'Mã Log': log.id,
      'Thời gian': new Date(log.createdAt).toLocaleString('vi-VN'),
      'Nhân sự': log.adminName,
      'Vai trò': ROLE_LABELS[log.adminRole] || log.adminRole,
      'Cơ sở': formatBranchLabel(log.branchId),
      'Nhóm đối tượng': log.targetType,
      'Mã đối tượng': log.targetId || '',
      'Thao tác': ACTION_LABELS[log.action]?.label || log.action,
      'Mã hành động': log.action,
      'Chi tiết': log.details || '',
    }));

  const handleExportExcel = async () => {
    if (filtered.length === 0) return;
    const rows = buildExportRows();
    const dateStamp = new Date().toISOString().slice(0, 10);
    await exportSheetsToXlsx(
      [
        {
          name: 'NhatKyAdmin',
          rows,
          columnWidths: [10, 22, 22, 16, 18, 15, 16, 18, 24, 48],
        },
      ],
      `NooNee_AdminLogs_${dateStamp}.xlsx`
    );
  };

  const handleExportCsv = () => {
    if (filtered.length === 0) return;
    const rows = buildExportRows();
    const headers = Object.keys(rows[0]);
    const csvLines = [
      headers.map(escapeCsvCell).join(','),
      ...rows.map((r) => headers.map((h) => escapeCsvCell((r as Record<string, unknown>)[h])).join(',')),
    ];
    // Đính kèm UTF-8 BOM để Microsoft Excel đọc đúng tiếng Việt có dấu
    const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `NooNee_AdminLogs_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Tiêu đề trang và cụm nút Tải dữ liệu xuống (Excel / CSV) + Làm mới */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-normal text-[#181d26]">Nhật ký thao tác Admin</h1>
          <p className="text-[13px] text-[#41454d] mt-1">
            Theo dõi, lọc tra cứu và kết xuất lịch sử duyệt/hủy đơn, bàn QR và thực đơn ({filtered.length} bản ghi).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filtered.length === 0}
            className="h-9 px-3.5 bg-white hover:bg-[#f0fdf4] text-[#15803d] border border-[#bbf7d0] text-[13px] font-medium rounded-[6px] inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition"
            title="Tải xuống dữ liệu đang lọc định dạng Excel (.xlsx)"
          >
            <Download className="w-4 h-4" />
            <span>Xuất Excel</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="h-9 px-3.5 bg-white hover:bg-[#eff6ff] text-[#2563eb] border border-[#bfdbfe] text-[13px] font-medium rounded-[6px] inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition"
            title="Tải xuống dữ liệu đang lọc định dạng CSV (.csv)"
          >
            <Download className="w-4 h-4" />
            <span>Tải CSV</span>
          </button>

          <button
            type="button"
            onClick={fetchLogs}
            className="h-9 px-3.5 bg-white border border-[#dddddd] hover:bg-[#f8fafc] text-[#181d26] text-[13px] font-medium rounded-[6px] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 text-[#9297a0] ${loading ? 'animate-spin' : ''}`} />
            <span>Làm mới</span>
          </button>
        </div>
      </div>

      {/* Khung tìm kiếm và bộ lọc nâng cao */}
      <div className="bg-white p-3.5 sm:p-4 rounded-[10px] border border-[#dddddd] space-y-3 shadow-2xs">
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[#9297a0] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm nhân sự, thao tác, mã đơn/bàn/món, chi tiết..."
              className="w-full h-10 pl-10 pr-9 text-[13px] border border-[#dddddd] rounded-[6px] focus:outline-none focus:border-[#A30029]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-100 cursor-pointer"
                title="Xóa từ khóa"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto">
            {[
              { k: 'all' as const, l: 'Tất cả nhóm' },
              { k: 'Order' as const, l: 'Đơn hàng' },
              { k: 'Table' as const, l: 'Bàn & QR' },
              { k: 'Product' as const, l: 'Thực đơn' },
            ].map((t) => (
              <button
                key={t.k}
                type="button"
                onClick={() => setTypeFilter(t.k)}
                className={`h-9 px-3 rounded-[6px] text-[12px] font-medium border whitespace-nowrap cursor-pointer ${
                  typeFilter === t.k
                    ? 'bg-[#A30029] text-white border-[#A30029]'
                    : 'bg-white text-[#41454d] border-[#dddddd] hover:bg-[#f8fafc]'
                }`}
              >
                {t.l}
              </button>
            ))}
          </div>
        </div>

        {/* Hàng lọc chi tiết: Loại hành động, Vai trò, Từ ngày - Đến ngày */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="h-9 px-3 text-[12px] sm:text-[13px] bg-white border border-[#dddddd] rounded-[6px] text-[#181d26] focus:outline-none focus:border-[#A30029] cursor-pointer"
          >
            <option value="all">Tất cả thao tác</option>
            {Object.entries(ACTION_LABELS).map(([code, meta]) => (
              <option key={code} value={code}>
                {meta.label} ({code})
              </option>
            ))}
          </select>

          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as any)}
            className="h-9 px-3 text-[12px] sm:text-[13px] bg-white border border-[#dddddd] rounded-[6px] text-[#181d26] focus:outline-none focus:border-[#A30029] cursor-pointer"
          >
            <option value="all">Tất cả vai trò nhân sự</option>
            <option value="admin">Tổng quản lý (Admin)</option>
            <option value="manager">Quản lý cơ sở (Manager)</option>
            <option value="staff">Nhân viên (Staff)</option>
          </select>

          <div className="flex items-center gap-2">
            <span className="text-[12px] text-[#64748b] shrink-0">Từ:</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full h-9 px-2.5 text-[12px] sm:text-[13px] bg-white border border-[#dddddd] rounded-[6px] text-[#181d26] focus:outline-none focus:border-[#A30029]"
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[12px] text-[#64748b] shrink-0">Đến:</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full h-9 px-2.5 text-[12px] sm:text-[13px] bg-white border border-[#dddddd] rounded-[6px] text-[#181d26] focus:outline-none focus:border-[#A30029]"
            />
          </div>
        </div>

        {hasActiveFilter && (
          <div className="pt-2 border-t border-[#f1f5f9] flex items-center justify-between text-[12px] text-[#64748b]">
            <span>
              Tìm thấy <strong className="text-[#A30029]">{filtered.length}</strong> bản ghi khớp điều kiện lọc
            </span>
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 text-[#A30029] hover:underline font-semibold cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Đặt lại bộ lọc</span>
            </button>
          </div>
        )}
      </div>

      {/* Bảng hiển thị danh sách nhật ký thao tác kèm phân trang */}
      <div className="bg-white rounded-[10px] border border-[#dddddd] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] text-left min-w-[740px]">
            <thead className="bg-[#f8fafc] border-b border-[#dddddd] text-[#9297a0] font-medium uppercase tracking-wider text-[11px]">
              <tr>
                <th className="px-4 py-3">Thời gian</th>
                <th className="px-4 py-3">Nhân sự</th>
                <th className="px-4 py-3">Cơ sở</th>
                <th className="px-4 py-3">Thao tác</th>
                <th className="px-4 py-3">Đối tượng</th>
                <th className="px-4 py-3">Chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#dddddd]">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[#9297a0]">
                    Đang tải nhật ký...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[#41454d]">
                    Chưa có bản ghi thao tác nào phù hợp với bộ lọc hiện tại.
                  </td>
                </tr>
              ) : (
                paginatedLogs.map((log) => {
                  const meta = ACTION_LABELS[log.action] || {
                    label: log.action,
                    cls: 'bg-[#f8fafc] text-[#333840] border-[#dddddd]',
                  };
                  return (
                    <tr key={log.id} className="hover:bg-[#f8fafc]">
                      <td className="px-4 py-3 text-[12px] text-[#64748b] whitespace-nowrap">
                        {new Date(log.createdAt).toLocaleString('vi-VN')}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="font-semibold text-[#181d26]">{log.adminName}</span>
                        <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-[#f8fafc] border border-[#dddddd] text-[#41454d] uppercase">
                          {log.adminRole}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[12px] text-[#41454d] whitespace-nowrap">
                        {formatBranchLabel(log.branchId)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${meta.cls}`}>
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[12px] font-mono text-[#41454d] whitespace-nowrap">
                        {log.targetId ? `${log.targetType} #${log.targetId}` : log.targetType}
                      </td>
                      <td className="px-4 py-3 text-[#181d26]">{log.details}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <AdminPagination
          currentPage={safePage}
          totalItems={filtered.length}
          pageSize={pageSize}
          unitLabel="bản ghi nhật ký"
          onPageChange={setCurrentPage}
        />
      </div>
    </div>
  );
}
