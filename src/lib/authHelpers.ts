/**
 * Các hàm trợ giúp thuần túy cho luồng xác thực, quản lý phiên đăng nhập và xử lý lỗi Auth
 * trong ứng dụng NooNee Food (tách khỏi phụ thuộc DB để dễ tái sử dụng và kiểm thử).
 * Chức năng chính:
 * - Định nghĩa lớp lỗi `AuthError` kèm HTTP status.
 * - Làm sạch đường dẫn chuyển hướng (`sanitizeRedirectPath`) chống lỗ hổng Open Redirect và truy cập nhầm `/admin`.
 * - Phân giải trạng thái phiên (`resolveSessionState`) và kiểm tra tài khoản trực tiếp (`resolveLiveUserWithFetcher`).
 * - Nhận diện lỗi gián đoạn kết nối SQL Server (`isDatabaseFailureError`) để trả mã 503 phù hợp.
 */
import type { User } from '../types';

/** Lớp lỗi xác thực/phân quyền kèm mã trạng thái HTTP tương ứng (401, 403, 503...) */
export class AuthError extends Error {
  status: number;
  constructor(message: string, status: number = 401) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
  }
}

/** Xác định có cần xóa cookie xác thực ở client khi gặp mã lỗi HTTP 401 hoặc 403 hay không */
export function shouldClearAuthCookieOnStatus(status: number): boolean {
  return status === 401 || status === 403;
}

/**
 * Làm sạch và kiểm tra tính hợp lệ của đường dẫn chuyển hướng sau đăng nhập.
 * Chặn ký tự điều khiển, dấu `\`, URL ngoài domain (`//...`, `http://...`) và chặn chuyển hướng vào `/admin`.
 */
export function sanitizeRedirectPath(rawRedirect: string | null | undefined): string {
  if (typeof rawRedirect !== 'string' || !rawRedirect) return '';
  // Chặn ký tự backslash hoặc ký tự điều khiển ASCII
  if (/[\\\x00-\x1f\x7f]/.test(rawRedirect)) {
    return '';
  }

  const trimmed = rawRedirect.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return '';
  }

  // Kiểm tra phần pathname trước dấu ?/# và sau khi decode URL để chống bypass bằng %5c
  const pathPart = trimmed.split(/[?#]/)[0];
  if (/%5c/i.test(pathPart)) {
    return '';
  }
  try {
    const decodedPath = decodeURIComponent(pathPart);
    if (
      /[\\\x00-\x1f\x7f]/.test(decodedPath) ||
      decodedPath.startsWith('//') ||
      decodedPath.startsWith('/\\') ||
      /^\/admin(\/|$)/i.test(decodedPath)
    ) {
      return '';
    }
  } catch {
    return '';
  }

  // Phân tích lại bằng URL chuẩn trên origin giả định để đảm bảo đường dẫn nội bộ an toàn
  try {
    const url = new URL(trimmed, 'https://noonee.local');
    if (url.origin !== 'https://noonee.local') {
      return '';
    }
    if (!url.pathname.startsWith('/') || url.pathname.startsWith('//')) {
      return '';
    }
    if (/[\\\x00-\x1f\x7f]/.test(url.pathname)) {
      return '';
    }
    if (/^\/admin(\/|$)/i.test(url.pathname)) {
      return '';
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return '';
  }
}

/** Kết quả chuẩn hóa trạng thái phiên đăng nhập trả về cho endpoint `/api/auth/me` */
export interface SessionResolution {
  status: number;
  body: {
    success: boolean;
    authenticated?: boolean;
    user?: Omit<User, 'password'> | null;
    message?: string;
  };
  clearAuthCookies: boolean;
}

/**
 * Phân giải trạng thái phiên đăng nhập từ JWT payload và dữ liệu người dùng mới nhất trong DB.
 * - Trả về `authenticated: false` nếu chưa có token hoặc token bị thu hồi/tài khoản bị khóa.
 * - Trả về HTTP 503 (không xóa cookie) nếu CSDL tạm thời mất kết nối để tránh đăng xuất nhầm người dùng.
 */
export async function resolveSessionState(params: {
  payload: { userId: number; tokenVersion?: number } | null;
  hasAnyAuthCookie: boolean;
  fetchUserById: (id: number) => Promise<User | null>;
}): Promise<SessionResolution> {
  const { payload, hasAnyAuthCookie, fetchUserById } = params;
  if (!payload) {
    return {
      status: 200,
      body: {
        success: true,
        authenticated: false,
        user: null,
      },
      clearAuthCookies: hasAnyAuthCookie,
    };
  }

  try {
    const liveUser = await resolveLiveUserWithFetcher(payload, fetchUserById);
    // Loại bỏ trường password trước khi trả thông tin người dùng về client
    const safeUser = { ...liveUser } as User & { password?: unknown };
    delete safeUser.password;
    return {
      status: 200,
      body: {
        success: true,
        authenticated: true,
        user: safeUser,
      },
      clearAuthCookies: false,
    };
  } catch (authErr) {
    if (authErr instanceof AuthError) {
      if (authErr.status === 503) {
        return {
          status: 503,
          body: {
            success: false,
            message: authErr.message,
          },
          clearAuthCookies: false,
        };
      }
      return {
        status: 200,
        body: {
          success: true,
          authenticated: false,
          user: null,
        },
        clearAuthCookies: shouldClearAuthCookieOnStatus(authErr.status),
      };
    }
    throw authErr;
  }
}

/**
 * Kiểm tra lỗi ngoại lệ có phải do mất kết nối hoặc gián đoạn SQL Server hay không
 * (dựa trên tên lỗi, status 503 hoặc các mã lỗi socket/driver phổ biến)
 */
export function isDatabaseFailureError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as {
    name?: string;
    status?: number;
    code?: string;
    message?: string;
    originalError?: { code?: string };
  };
  if (anyErr.name === 'DatabaseUnavailableError' || anyErr.status === 503) {
    return true;
  }
  if (anyErr.name === 'ConnectionError') {
    return true;
  }
  const code = String(anyErr.code || anyErr.originalError?.code || '').toUpperCase();
  return [
    'ETIMEOUT',
    'ETIMEDOUT',
    'ESOCKET',
    'ECONNRESET',
    'ECONNREFUSED',
    'ECONNABORTED',
    'ECONNCLOSED',
    'EPIPE',
    'ENOTOPEN',
    'EABORT',
    'ELOGIN',
  ].includes(code);
}

/**
 * Lấy bản ghi người dùng từ DB bằng hàm `fetchUserById` truyền vào và xác minh tính hợp lệ của phiên:
 * kiểm tra tồn tại tài khoản, trạng thái hoạt động (`isActive`) và khớp `tokenVersion`.
 */
export async function resolveLiveUserWithFetcher(
  payload: { userId: number; tokenVersion?: number },
  fetchUserById: (id: number) => Promise<User | null>
): Promise<User> {
  let liveUser: User | null;
  try {
    liveUser = await fetchUserById(payload.userId);
  } catch (err) {
    if (isDatabaseFailureError(err)) {
      throw new AuthError(
        'Hệ thống cơ sở dữ liệu tạm thời gián đoạn, vui lòng thử lại sau ít phút',
        503
      );
    }
    throw err;
  }

  if (!liveUser) {
    throw new AuthError('Tài khoản không còn tồn tại trong hệ thống', 401);
  }
  if (liveUser.isActive === false) {
    throw new AuthError('Tài khoản của bạn hiện đang bị tạm khóa', 403);
  }
  const tokenVer = payload.tokenVersion ?? 1;
  const liveVer = liveUser.tokenVersion ?? 1;
  if (tokenVer !== liveVer) {
    throw new AuthError('Phiên đăng nhập đã hết hiệu lực, vui lòng đăng nhập lại', 401);
  }
  return liveUser;
}
