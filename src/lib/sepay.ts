/**
 * Tiện ích tích hợp thanh toán chuyển khoản VietQR & SePay cho NooNee Food
 * - Kiểm tra chế độ mô phỏng thanh toán (Sandbox) hay thực tế (Live)
 * - Trả về cấu hình hiển thị tài khoản ngân hàng công khai
 * - Tạo URL ảnh mã QR VietQR và trích xuất mã đơn hàng từ nội dung chuyển khoản
 */

/** Thông tin đầu vào để tạo ảnh mã QR VietQR */
export interface VietQRConfig {
  bankId: string;
  accountNo: string;
  accountName: string;
  amount: number;
  memo: string;
}

/** Thông tin cấu hình thanh toán công khai trả về cho client */
export interface PublicPaymentConfig {
  configured: boolean;
  webhookConfigured: boolean;
  bankName: string;
  accountNo: string;
  accountName: string;
  simulationEnabled: boolean;
  mode: 'Sandbox / Simulation' | 'Live';
}

/**
 * Kiểm tra thống nhất xem chế độ mô phỏng thanh toán Sandbox có đang được bật hay không.
 * Luôn tắt ở môi trường production; ở môi trường không phải production sẽ phụ thuộc vào
 * biến môi trường NEXT_PUBLIC_ENABLE_PAYMENT_SIMULATION=true
 * (và bị chặn nếu biến cũ DISABLE_PAYMENT_SIMULATION=true được thiết lập).
 */
export function isPaymentSimulationEnabled(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return false;
  }
  if (process.env.DISABLE_PAYMENT_SIMULATION === 'true') {
    return false;
  }
  return process.env.NEXT_PUBLIC_ENABLE_PAYMENT_SIMULATION === 'true';
}

/**
 * Hàm chạy phía server chỉ trả về metadata hiển thị VietQR công khai
 * (tuyệt đối không để lộ SEPAY_API_TOKEN ra ngoài).
 */
export function getPublicPaymentConfig(): PublicPaymentConfig {
  const bankName = (process.env.SEPAY_BANK_NAME || '').trim();
  const accountNo = (process.env.SEPAY_BANK_ACCOUNT || '').trim();
  const accountName = (process.env.SEPAY_ACCOUNT_NAME || '').trim();
  const token = (process.env.SEPAY_API_TOKEN || '').trim();
  const simulationEnabled = isPaymentSimulationEnabled();

  return {
    configured: Boolean(bankName && accountNo),
    // Chỉ coi là đã cấu hình webhook thật nếu token khác giá trị demo mặc định
    webhookConfigured: Boolean(token && token !== 'demo_sepay_token'),
    bankName,
    accountNo,
    accountName,
    simulationEnabled,
    mode: simulationEnabled ? 'Sandbox / Simulation' : 'Live',
  };
}

/**
 * Tạo đường dẫn hình ảnh QR VietQR QuickLink theo thông tin tài khoản, số tiền và nội dung chuyển khoản
 */
export function getVietQRImageUrl(config: VietQRConfig): string {
  const bank = (config.bankId || '').trim();
  const acc = (config.accountNo || '').trim();
  const name = encodeURIComponent((config.accountName || '').trim());
  const memo = encodeURIComponent(config.memo);
  const amount = Math.round(config.amount);

  if (!bank || !acc) {
    return '';
  }

  // Endpoint tạo ảnh QuickLink chuẩn của VietQR
  return `https://api.vietqr.io/image/${bank}-${acc}-compact2.jpg?amount=${amount}&addInfo=${memo}&accountName=${name}`;
}

/**
 * Trích xuất mã đơn hàng từ nội dung (memo) giao dịch chuyển khoản ngân hàng do SePay webhook gửi về
 */
export function parseOrderCodeFromMemo(memo: string): string | null {
  if (!memo) return null;
  const upper = memo.toUpperCase();

  // 1. Khớp định dạng NOONEE nối liền chữ số/ký tự chữ-số (ví dụ: NOONEE12345678)
  const matchDirect = upper.match(/NOONEE[0-9A-Z]{6,12}/);
  if (matchDirect) return matchDirect[0];

  // 2. Khớp định dạng cũ có dấu gạch dưới: NOONEE_... (ví dụ: NOONEE_12345678)
  const matchUnderscore = upper.match(/NOONEE_[0-9A-Z]{6,12}/);
  if (matchUnderscore) return matchUnderscore[0];

  // 3. Khớp trường hợp ngân hàng tự tách khoảng trắng: NOONEE 12345678 -> NOONEE12345678
  const matchSpaced = upper.match(/NOONEE\s+([0-9A-Z]{6,12})/);
  if (matchSpaced) return `NOONEE${matchSpaced[1]}`;

  // 4. Khớp định dạng mã đơn hàng cũ: DH...
  const matchLegacy = upper.match(/DH[0-9A-Z]+/);
  if (matchLegacy) return matchLegacy[0];

  return null;
}
