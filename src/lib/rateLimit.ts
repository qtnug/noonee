/**
 * Bộ giới hạn tần suất truy cập (Sliding Window Rate Limiter) và danh sách đen IP (IP Blacklist) trong bộ nhớ
 * cho hệ thống bảo vệ API và chống cào dữ liệu của NooNee Food.
 * Tương thích cả Node.js Runtime và Next.js Edge Runtime.
 */

/** Bản ghi lưu danh sách dấu thời gian (epoch ms) các request gần đây theo từng khóa */
interface RateLimitRecord {
  timestamps: number[];
}

/** Bản ghi lưu thông tin IP bị chặn tạm thời hoặc dài hạn */
interface BlacklistRecord {
  bannedAt: number;
  expiresAt: number;
  reason: string;
}

// shortcut: giới hạn tần suất & danh sách đen IP lưu trong bộ nhớ theo từng isolate (không chia sẻ giữa nhiều instance Vercel serverless), cần nâng cấp lên Redis/Upstash khi cần đồng bộ toàn cục
const rateLimitStore = new Map<string, RateLimitRecord>();
const blacklistStore = new Map<string, BlacklistRecord>();

// Dọn dẹp định kỳ các bản ghi rate-limit cũ và lệnh cấm IP đã hết hạn mỗi 2 phút
if (typeof setInterval !== 'undefined') {
  const cleanupTimer = setInterval(() => {
    const now = Date.now();

    // Xóa các mốc thời gian quá 2 phút và dọn khóa rỗng để tránh rò rỉ bộ nhớ
    rateLimitStore.forEach((record, key) => {
      record.timestamps = record.timestamps.filter((t) => now - t < 120000);
      if (record.timestamps.length === 0) {
        rateLimitStore.delete(key);
      }
    });

    // Gỡ bỏ các IP đã hết thời hạn cấm
    blacklistStore.forEach((record, ip) => {
      if (now > record.expiresAt) {
        blacklistStore.delete(ip);
      }
    });
  }, 120000);
  cleanupTimer.unref?.();
}

/**
 * Đưa một địa chỉ IP vào danh sách đen (cấm truy cập tạm thời).
 * @param ip Địa chỉ IP khách hàng
 * @param reason Lý do chặn (vd: kích hoạt bẫy Honeypot, phát hiện bot cào dữ liệu)
 * @param durationMs Thời gian cấm tính bằng mili-giây (mặc định: 24 giờ)
 */
export function blacklistIp(
  ip: string,
  reason: string = 'Hành vi tự động quét cào dữ liệu hoặc vi phạm bảo mật',
  durationMs: number = 24 * 60 * 60 * 1000
): void {
  const normalizedLower = (ip || '').trim().toLowerCase();
  if (
    !normalizedLower ||
    (process.env.NODE_ENV !== 'production' &&
      (normalizedLower === '127.0.0.1' ||
        normalizedLower === 'localhost' ||
        normalizedLower === '::1' ||
        normalizedLower === '::ffff:127.0.0.1'))
  ) {
    return; // Không cấm địa chỉ loopback khi đang chạy môi trường phát triển (dev)
  }

  const now = Date.now();
  blacklistStore.set(normalizedLower, {
    bannedAt: now,
    expiresAt: now + durationMs,
    reason,
  });

  console.warn(`[SECURITY ALERT] IP blacklisted: ${normalizedLower} | Reason: ${reason} | Duration: ${Math.round(durationMs / 60000)}m`);
}

/**
 * Kiểm tra một địa chỉ IP hiện có đang nằm trong danh sách đen hay không.
 */
export function isIpBlacklisted(ip: string): { blacklisted: boolean; reason?: string; remainingMs?: number } {
  const cleanIp = (ip || '').trim().toLowerCase();
  if (!cleanIp) {
    return { blacklisted: false };
  }
  const record = blacklistStore.get(cleanIp);
  if (!record) {
    return { blacklisted: false };
  }

  const now = Date.now();
  if (now > record.expiresAt) {
    blacklistStore.delete(cleanIp);
    return { blacklisted: false };
  }

  return {
    blacklisted: true,
    reason: record.reason,
    remainingMs: record.expiresAt - now,
  };
}

/** Kiểm tra chuỗi có phải địa chỉ IPv4 hợp lệ (4 octet từ 0..255, không có số 0 đứng đầu dư thừa) */
function isValidIpv4(candidate: string): boolean {
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(candidate)) return false;
  return candidate.split('.').every((octet) => {
    const n = Number(octet);
    return n >= 0 && n <= 255 && String(n) === octet;
  });
}

/** Kiểm tra chuỗi có khả năng là địa chỉ IPv4 hoặc IPv6 thuần (không kèm tiền tố route/action) */
function isLikelyBareIp(candidate: string): boolean {
  const s = candidate.trim();
  if (!s) return false;
  if (isValidIpv4(s)) return true;
  if (s.includes(':')) {
    const withoutZone = s.split('%')[0];
    if (/^[0-9a-fA-F:.]+$/.test(withoutZone)) {
      const colonCount = (withoutZone.match(/:/g) || []).length;
      if (colonCount >= 2 && colonCount <= 7) {
        if (withoutZone.includes('::')) {
          if (withoutZone.indexOf('::') === withoutZone.lastIndexOf('::')) {
            const [left, right] = withoutZone.split('::');
            const leftParts = left ? left.split(':') : [];
            const rightParts = right ? right.split(':') : [];
            const lastRight = rightParts[rightParts.length - 1] || '';
            const hasTrailingIpv4 = lastRight.includes('.');
            if (hasTrailingIpv4 && !isValidIpv4(lastRight)) return false;
            const hexGroups = [
              ...leftParts,
              ...(hasTrailingIpv4 ? rightParts.slice(0, -1) : rightParts),
            ];
            if (!hexGroups.every((g) => /^[0-9a-fA-F]{1,4}$/.test(g))) return false;
            const maxGroups = hasTrailingIpv4 ? 6 : 7;
            return hexGroups.length <= maxGroups;
          }
        } else {
          const parts = withoutZone.split(':');
          const lastPart = parts[parts.length - 1];
          const hasTrailingIpv4 = lastPart.includes('.');
          if (hasTrailingIpv4 && !isValidIpv4(lastPart)) return false;
          const hexGroups = hasTrailingIpv4 ? parts.slice(0, -1) : parts;
          if (!hexGroups.every((g) => /^[0-9a-fA-F]{1,4}$/.test(g))) return false;
          if ((parts.length === 8 && !hasTrailingIpv4) || (parts.length === 7 && hasTrailingIpv4)) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

/**
 * Tách địa chỉ IP an toàn cho Edge Runtime từ khóa rate-limit dạng `"login:2001:db8::1"`,
 * `"order:127.0.0.1"`, hoặc IP thuần như `"::1"`.
 */
export function extractIpFromRateLimitKey(identifier: string): string {
  const clean = (identifier || '').trim();
  if (!clean) return '';
  if (isLikelyBareIp(clean)) return clean.toLowerCase();
  const firstColon = clean.indexOf(':');
  if (firstColon === -1) return clean.toLowerCase();
  const prefix = clean.slice(0, firstColon);
  const candidate = clean.slice(firstColon + 1).trim();
  if (/[^0-9a-fA-F]/.test(prefix) || prefix.length > 4 || isLikelyBareIp(candidate)) {
    return (candidate || clean).toLowerCase();
  }
  return clean.toLowerCase();
}

/**
 * Kiểm tra một yêu cầu có vượt ngưỡng giới hạn tần suất (sliding window) hay không.
 * @param identifier Khóa định danh (ví dụ: IP khách hàng hoặc `endpoint:IP`)
 * @param limit Số yêu cầu tối đa cho phép trong cửa sổ thời gian
 * @param windowMs Độ dài cửa sổ thời gian tính bằng mili-giây (mặc định: 60.000ms = 1 phút)
 * @returns Trạng thái cho phép, số lượt còn lại, thời gian reset và cờ blacklist nếu IP đã bị cấm
 */
export function checkRateLimit(
  identifier: string,
  limit: number = 60,
  windowMs: number = 60000
): {
  allowed: boolean;
  remaining: number;
  resetMs: number;
  limit: number;
  blacklisted?: boolean;
  reason?: string;
} {
  // Kiểm tra trước xem IP tách từ khóa định danh có đang bị đưa vào blacklist hay không
  const rawIp = extractIpFromRateLimitKey(identifier);
  const blStatus = isIpBlacklisted(rawIp);
  if (blStatus.blacklisted) {
    return {
      allowed: false,
      remaining: 0,
      resetMs: blStatus.remainingMs || 3600000,
      limit,
      blacklisted: true,
      reason: blStatus.reason,
    };
  }

  const now = Date.now();
  const storeKey = (identifier || '').trim().toLowerCase();
  let record = rateLimitStore.get(storeKey);

  if (!record) {
    record = { timestamps: [] };
    rateLimitStore.set(storeKey, record);
  }

  // Loại bỏ các dấu thời gian đã nằm ngoài cửa sổ trượt hiện tại
  record.timestamps = record.timestamps.filter((t) => now - t < windowMs);

  if (record.timestamps.length >= limit) {
    const oldestTimestamp = record.timestamps[0];
    const resetMs = windowMs - (now - oldestTimestamp);
    return {
      allowed: false,
      remaining: 0,
      resetMs: Math.max(0, resetMs),
      limit,
    };
  }

  record.timestamps.push(now);
  const remaining = limit - record.timestamps.length;
  return {
    allowed: true,
    remaining,
    resetMs: windowMs,
    limit,
  };
}

/**
 * Tạo các HTTP Header chuẩn về giới hạn tần suất (`X-RateLimit-*` và `Retry-After`).
 */
export function getRateLimitHeaders(limit: number, remaining: number, resetMs: number): Record<string, string> {
  const resetSeconds = Math.max(1, Math.ceil(resetMs / 1000));
  return {
    'X-RateLimit-Limit': String(limit),
    'X-RateLimit-Remaining': String(Math.max(0, remaining)),
    'X-RateLimit-Reset': String(resetSeconds),
    'Retry-After': String(resetSeconds),
  };
}

/**
 * Trích xuất chính xác địa chỉ IP khách hàng từ header của Request/NextRequest.
 * Ngăn giả mạo header `cf-connecting-ip` khi ứng dụng không chạy sau Cloudflare Proxy được tin cậy.
 */
export function getClientIp(req: Request): string {
  const normalize = (val: string) => val.trim().slice(0, 64);

  // Chỉ tin cậy cf-connecting-ip khi bật cờ TRUST_CLOUDFLARE_PROXY=true
  if (process.env.TRUST_CLOUDFLARE_PROXY === 'true') {
    const cfConnectingIp = req.headers.get('cf-connecting-ip');
    if (cfConnectingIp) {
      return normalize(cfConnectingIp);
    }
  }

  const vercelForwarded = req.headers.get('x-vercel-forwarded-for');
  if (vercelForwarded) {
    const first = vercelForwarded.split(',')[0];
    if (first && first.trim()) return normalize(first);
  }

  const realIp = req.headers.get('x-real-ip');
  if (realIp && realIp.trim()) {
    return normalize(realIp);
  }

  // Với x-forwarded-for ở production, lấy phần tử cuối do proxy tin cậy gần nhất gắn vào để chống giả mạo phía client
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const parts = forwarded.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length > 0) {
      const chosen = process.env.NODE_ENV === 'production' ? parts[parts.length - 1] : parts[0];
      return normalize(chosen);
    }
  }

  return '127.0.0.1';
}
