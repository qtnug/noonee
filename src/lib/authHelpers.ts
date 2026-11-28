import type { User } from '../types';

export class AuthError extends Error {
  status: number;
  constructor(message: string, status: number = 401) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
  }
}

export function shouldClearAuthCookieOnStatus(status: number): boolean {
  return status === 401 || status === 403;
}

export function sanitizeRedirectPath(rawRedirect: string | null | undefined): string {
  if (typeof rawRedirect !== 'string' || !rawRedirect) return '';
  if (/[\\\x00-\x1f\x7f]/.test(rawRedirect)) {
    return '';
  }

  const trimmed = rawRedirect.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return '';
  }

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
