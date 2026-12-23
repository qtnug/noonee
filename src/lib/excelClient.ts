'use client';

/**
 * Tiện ích xử lý file Excel (.xlsx) và CSV phía trình duyệt cho trang quản trị NooNee Food.
 * Hỗ trợ xuất báo cáo/dữ liệu nhiều sheet ra tệp .xlsx và đọc dữ liệu import từ tệp .xlsx/.csv
 * mà không phụ thuộc vào thư viện SheetJS.
 */

import writeXlsxFile, { type Sheet, type SheetData, type CellObject } from 'write-excel-file/browser';
import { readSheet } from 'read-excel-file/browser';

/** Định nghĩa dữ liệu đầu vào cho một sheet khi xuất file Excel */
export interface ExcelSheetInput {
  name: string;
  rows: Record<string, unknown>[];
  columnWidths?: number[];
}

/**
 * Chuyển đổi giá trị JS bất kỳ thành đối tượng ô (CellObject) đúng kiểu cho `write-excel-file`.
 */
function toCellObject(val: unknown): CellObject {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return { type: Number, value: val };
  }
  if (typeof val === 'boolean') {
    return { type: Boolean, value: val };
  }
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return { type: Date, value: val };
  }
  return { type: String, value: val === null || val === undefined ? '' : String(val) };
}

/**
 * Xây dựng mảng dữ liệu 2 chiều (dòng tiêu đề in đậm + các dòng dữ liệu) cho một sheet Excel.
 */
function buildSheetData(rows: Record<string, unknown>[]): SheetData {
  if (!rows || rows.length === 0) return [[]];
  const headers = Object.keys(rows[0]);
  const headerRow = headers.map((h) => ({ type: String, value: h, fontWeight: 'bold' as const }));
  const bodyRows = rows.map((row) => headers.map((h) => toCellObject(row[h])));
  return [headerRow, ...bodyRows];
}

/**
 * Xuất một hoặc nhiều mảng đối tượng thành tệp .xlsx tải về trực tiếp trên trình duyệt (không dùng SheetJS).
 */
export async function exportSheetsToXlsx(sheets: ExcelSheetInput[], fileName: string): Promise<void> {
  const nonEmptySheets = sheets.filter((s) => s.rows.length > 0);
  if (nonEmptySheets.length === 0) return;

  // Tên sheet trong Excel giới hạn tối đa 31 ký tự
  const payload: Sheet<File | Blob | ArrayBuffer>[] = nonEmptySheets.map((s) => ({
    sheet: s.name.slice(0, 31),
    data: buildSheetData(s.rows),
    ...(s.columnWidths ? { columns: s.columnWidths.map((width) => ({ width })) } : {}),
  }));

  await writeXlsxFile(payload).toFile(fileName);
}

/**
 * Bộ phân tích cú pháp CSV thủ công, hỗ trợ BOM UTF-8, dấu ngoặc kép thoát (`""`) và xuống dòng trong ô.
 */
function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * Đọc tệp .xlsx hoặc .csv người dùng tải lên và chuyển thành mảng đối tượng lấy dòng đầu tiên làm khóa (header).
 */
export async function parseSpreadsheetFile(file: File): Promise<Record<string, unknown>[]> {
  const lower = file.name.toLowerCase();
  const rawRows: unknown[][] = lower.endsWith('.csv')
    ? parseCsvRows(await file.text())
    : await readSheet(file);

  if (!rawRows || rawRows.length < 2) return [];
  const headers = rawRows[0].map((h) => String(h ?? '').trim());
  const out: Record<string, unknown>[] = [];

  for (let i = 1; i < rawRows.length; i++) {
    const cells = rawRows[i];
    // Bỏ qua các dòng hoàn toàn trống
    if (!cells || cells.every((c) => c === null || c === undefined || String(c).trim() === '')) {
      continue;
    }
    const obj: Record<string, unknown> = {};
    let hasValue = false;
    for (let j = 0; j < headers.length; j++) {
      const key = headers[j];
      if (!key) continue;
      const val = cells[j];
      if (val !== null && val !== undefined && String(val).trim() !== '') {
        hasValue = true;
      }
      obj[key] = val ?? '';
    }
    if (hasValue) out.push(obj);
  }

  return out;
}
