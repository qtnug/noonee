/**
 * Bộ tiện ích bảo mật web toàn diện cho hệ thống NooNee Food
 * - Xác thực trường bẫy chống bot (Honeypot)
 * - Phát hiện mối đe dọa WAF (SQL Injection, Path Traversal, XSS)
 * - Phát hiện công cụ rà quét lỗ hổng và bot thu thập dữ liệu độc hại
 * - Làm sạch (sanitize) dữ liệu đầu vào từ người dùng
 */

import { blacklistIp } from './rateLimit.ts';

/** Kết quả kiểm tra bẫy Honeypot cho biểu mẫu gửi lên */
export interface HoneypotResult {
  isBot: boolean;
  reason?: string;
}

/**
 * Trình kiểm tra biểu mẫu Honeypot đa năng
 * Kiểm tra các trường ẩn (honeypot) bị bot tự động điền
 * và kiểm tra ngưỡng thời gian gửi biểu mẫu (bot thường gửi trong < 800ms)
 */
export function verifyHoneypot(
  body: any,
  options?: { minTimeSeconds?: number; clientIp?: string }
): HoneypotResult {
  if (!body || typeof body !== 'object') {
    return { isBot: false };
  }

  // 1. Kiểm tra các trường mồi honeypot (người dùng thật sẽ luôn để trống các trường ẩn này)
  const honeypotFields = [
    'hp_bot_trap',
    'hp_code',
    'honeypot',
    'website_url_hp',
    'fax_hp',
    'confirm_email_hp',
  ];

  for (const field of honeypotFields) {
    if (body[field] !== undefined && body[field] !== null && String(body[field]).trim() !== '') {
      // Đưa IP vào danh sách đen tạm thời (12 giờ) nếu phát hiện bot điền vào trường bẫy
      if (options?.clientIp) {
        blacklistIp(options.clientIp, `Honeypot field '${field}' filled by automated bot`, 12 * 60 * 60 * 1000);
      }
      return {
        isBot: true,
        reason: `Phát hiện bot tự động qua trường bẫy honeypot (${field})`,
      };
    }
  }

  // 2. Tuỳ chọn: Kiểm tra thời gian thao tác gửi biểu mẫu (nếu client gửi kèm hp_timestamp)
  if (body.hp_timestamp) {
    const renderTime = Number(body.hp_timestamp);
    if (!isNaN(renderTime) && renderTime > 0) {
      const elapsedMs = Date.now() - renderTime;
      const minMs = (options?.minTimeSeconds || 0.8) * 1000;
      // Nếu thời gian gửi quá nhanh (dưới 800ms mặc định) so với thao tác của người thật
      if (elapsedMs > 0 && elapsedMs < minMs) {
        return {
          isBot: true,
          reason: 'Biểu mẫu được gửi quá nhanh một cách bất thường (nghi vấn bot tự động)',
        };
      }
    }
  }

  return { isBot: false };
}

/**
 * Danh sách User-Agent của các công cụ rà quét lỗ hổng tự động và trình thu thập dữ liệu tấn công phổ biến
 */
const KNOWN_ATTACK_AGENTS = [
  'sqlmap',
  'nikto',
  'wpscan',
  'masscan',
  'zgrab',
  'nmap',
  'dirbuster',
  'gobuster',
  'acunetix',
  'havij',
  'netsparker',
];

/**
 * Kiểm tra xem chuỗi User-Agent có thuộc về công cụ tấn công hoặc máy quét lỗ hổng đã biết hay không
 */
export function isMaliciousTool(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  const ua = userAgent.toLowerCase();
  return KNOWN_ATTACK_AGENTS.some((tool) => ua.includes(tool));
}

/**
 * Các mẫu nhận diện tấn công: SQL Injection, Path Traversal và XSS
 */
const SQLI_PATTERNS = [
  /(\bunion\b\s+.*\bselect\b)/i,
  /(\bselect\b\s+.*\bfrom\b\s+information_schema)/i,
  /(\bexec\b\s*\(|\bxp_\w+)/i,
  /(\bwaitfor\b\s+\bdelay\b)/i,
  /(;\s*drop\s+table)/i,
  /('|\%27)\s*(\bor\b|\band\b)\s*('?1'?\s*=\s*'?1'|\d+\s*=\s*\d+)/i,
  /(\s--\s|\/\*[\s\S]*\*\/)/,
];

/** Các mẫu nhận diện tấn công dò đường dẫn (Path Traversal) */
const PATH_TRAVERSAL_PATTERNS = [
  /(\.\.\/|\.\.\\)/,
  /(\.\.%2f|\.\.%5c)/i,
  /(%2e%2e%2f|%2e%2e%5c)/i,
  /(\/etc\/passwd|win\.ini|boot\.ini)/i,
];

/** Các mẫu nhận diện chèn mã độc XSS (Cross-Site Scripting) */
const XSS_PATTERNS = [
  /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/i,
  /javascript\s*:/i,
  /onerror\s*=/i,
  /onload\s*=/i,
  /<svg[^>]*onload/i,
  /<img[^>]*onerror/i,
];

/**
 * Kiểm tra chuỗi đầu vào hoặc URL để phát hiện dấu hiệu tấn công (SQLi, Path Traversal, XSS)
 */
export function inspectThreat(text: string): { dangerous: boolean; type?: string; match?: string } {
  if (!text || typeof text !== 'string') return { dangerous: false };

  // Giải mã URI an toàn trước khi đối chiếu các biểu thức chính quy
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    // Bỏ qua nếu chuỗi mã hóa URI không hợp lệ
  }

  for (const pattern of SQLI_PATTERNS) {
    if (pattern.test(decoded)) {
      return { dangerous: true, type: 'SQL_INJECTION', match: pattern.source };
    }
  }

  for (const pattern of PATH_TRAVERSAL_PATTERNS) {
    if (pattern.test(decoded)) {
      return { dangerous: true, type: 'PATH_TRAVERSAL', match: pattern.source };
    }
  }

  for (const pattern of XSS_PATTERNS) {
    if (pattern.test(decoded)) {
      return { dangerous: true, type: 'XSS', match: pattern.source };
    }
  }

  return { dangerous: false };
}

/**
 * Làm sạch và chuẩn hóa chuỗi văn bản do người dùng nhập vào
 * - Loại bỏ toàn bộ thẻ HTML
 * - Loại bỏ liên kết giao thức javascript:
 * - Chuẩn hóa khoảng trắng và giới hạn độ dài tối đa
 */
export function sanitizeText(val: any, maxLength: number = 2000): string {
  if (val === null || val === undefined) return '';
  let str = String(val).trim();

  // Loại bỏ các thẻ HTML
  str = str.replace(/<[^>]*>?/gm, '');

  // Loại bỏ liên kết chứa mã script/javascript:
  str = str.replace(/javascript:/gi, '');

  // Chuẩn hóa các khoảng trắng liên tiếp thành một dấu cách
  str = str.replace(/\s+/g, ' ');

  // Giới hạn độ dài tối đa của chuỗi
  if (str.length > maxLength) {
    str = str.substring(0, maxLength);
  }

  return str.trim();
}

/** Tái xuất hàm kiểm tra magic bytes của tệp ảnh hợp lệ từ imageValidation */
export { hasValidImageMagicBytes } from './imageValidation.ts';
