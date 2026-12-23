/**
 * Các hàm tiện ích dùng chung trên toàn hệ thống NooNee Food
 * - Định dạng tiền tệ VND và ngày giờ tiếng Việt
 * - Tạo slug URL thân thiện từ tên tiếng Việt có dấu
 * - Sinh mã đơn hàng ngẫu nhiên và che ẩn số điện thoại khách hàng
 */

/** Định dạng số tiền sang chuẩn tiền tệ Việt Nam (VND), không hiển thị phần thập phân */
export function formatVND(amount: number | string): string {
  const num = typeof amount === 'string' ? parseFloat(amount) : amount;
  if (isNaN(num)) return '0 ₫';
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(num);
}

/** Định dạng chuỗi ngày hoặc đối tượng Date sang định dạng ngày/giờ Việt Nam (dd/MM/yyyy HH:mm) */
export function formatDate(dateStr: string | Date | undefined): string {
  if (!dateStr) return '';
  const date = typeof dateStr === 'string' ? new Date(dateStr) : dateStr;
  if (isNaN(date.getTime())) return String(dateStr);
  return new Intl.DateTimeFormat('vi-VN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/** Loại bỏ dấu thanh tiếng Việt và chuyển chữ đ/Đ thành d/D */
function removeVietnameseTones(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

/** Tạo slug URL chữ thường, nối bằng dấu gạch ngang từ tên sản phẩm hoặc danh mục */
export function generateSlug(name: string): string {
  return removeVietnameseTones(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Sinh mã đơn hàng duy nhất gồm tiền tố NOONEE và 8 chữ số ngẫu nhiên */
export function generateOrderCode(): string {
  let rand = 0;
  // Ưu tiên Web Crypto API để đảm bảo tính ngẫu nhiên an toàn hơn Math.random
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    globalThis.crypto.getRandomValues(arr);
    rand = arr[0];
  } else {
    rand = Math.floor(Math.random() * 90000000);
  }
  const random8Digits = (10000000 + (rand % 90000000)).toString();
  return `NOONEE${random8Digits}`;
}

/** Che bớt các chữ số ở giữa của số điện thoại để bảo vệ quyền riêng tư khi hiển thị công khai */
export function maskPhoneNumber(phone?: string | null): string {
  if (!phone) return '***';
  const cleaned = String(phone).trim();
  if (cleaned.length <= 4) return '****';
  if (cleaned.length <= 7) {
    return cleaned.slice(0, 2) + '***' + cleaned.slice(-2);
  }
  return cleaned.slice(0, 3) + '****' + cleaned.slice(-3);
}

