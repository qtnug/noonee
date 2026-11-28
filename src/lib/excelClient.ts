'use client';

import writeXlsxFile, { type Sheet, type SheetData, type CellObject } from 'write-excel-file/browser';
import { readSheet } from 'read-excel-file/browser';

export interface ExcelSheetInput {
  name: string;
  rows: Record<string, unknown>[];
  columnWidths?: number[];
}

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

function buildSheetData(rows: Record<string, unknown>[]): SheetData {
  if (!rows || rows.length === 0) return [[]];
  const headers = Object.keys(rows[0]);
  const headerRow = headers.map((h) => ({ type: String, value: h, fontWeight: 'bold' as const }));
  const bodyRows = rows.map((row) => headers.map((h) => toCellObject(row[h])));
  return [headerRow, ...bodyRows];
}

/**
 * Export one or more object arrays into an .xlsx download without SheetJS.
 */
export async function exportSheetsToXlsx(sheets: ExcelSheetInput[], fileName: string): Promise<void> {
  const nonEmptySheets = sheets.filter((s) => s.rows.length > 0);
  if (nonEmptySheets.length === 0) return;

  const payload: Sheet<File | Blob | ArrayBuffer>[] = nonEmptySheets.map((s) => ({
    sheet: s.name.slice(0, 31),
    data: buildSheetData(s.rows),
    ...(s.columnWidths ? { columns: s.columnWidths.map((width) => ({ width })) } : {}),
  }));

  await writeXlsxFile(payload).toFile(fileName);
}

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
 * Parse an uploaded .xlsx or .csv file into an array of header-keyed objects.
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
