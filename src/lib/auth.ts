/**
 * Thư viện xác thực và phân quyền phía máy chủ (Server-side Authentication & Authorization) của NooNee Food.
 * Chức năng chính:
 * - Ký và xác thực JWT token cho phiên đăng nhập (hỗ trợ header Authorization Bearer và HttpOnly cookie).
 * - Kiểm tra quyền đăng nhập (`requireAuth`), quyền Tổng quản lý (`requireAdmin`) và vai trò cổng quản trị (`isPortalRole`).
 * - Truy xuất bản ghi người dùng trực tiếp từ SQL Server (`resolveLiveUser`, `resolveLiveAdmin`) để chặn tài khoản bị khóa hoặc thu hồi phiên qua `tokenVersion`.
 */
import jwt from 'jsonwebtoken';
import { NextRequest } from 'next/server';
import { User, UserRole } from '@/types';
import { getUserById } from '@/lib/db';
import { AuthError, resolveLiveUserWithFetcher, shouldClearAuthCookieOnStatus } from '@/lib/authHelpers';

export { AuthError, shouldClearAuthCookieOnStatus };

/** Thời hạn hiệu lực của JWT token đăng nhập */
const JWT_EXPIRES_IN = '7d';

/** Lấy khóa bí mật ký JWT từ biến môi trường; bắt buộc phải cấu hình ở môi trường production */
function getJwtSecret(): string {
  const secret = (process.env.JWT_SECRET || '').trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be configured in production');
  }
  return 'noonee-development-only-secret';
}

/** Dữ liệu payload lưu bên trong JWT token */
export interface JwtPayload {
  userId: number;
  username: string;
  role: UserRole;
  branchId?: number | null;
  tokenVersion?: number;
}

/** Kiểm tra vai trò có được phép truy cập cổng quản trị (Tổng quản lý, Quản lý cơ sở hoặc Nhân viên) hay không */
export function isPortalRole(role?: string | null): boolean {
  return role === 'admin' || role === 'manager' || role === 'staff';
}

/**
 * Tạo JWT token cho người dùng (bao gồm vai trò, cơ sở phụ trách và `tokenVersion` để hỗ trợ thu hồi phiên)
 */
export function generateToken(user: User): string {
  const payload: JwtPayload = {
    userId: user.id,
    username: user.username,
    role: user.role,
    branchId: user.branchId ?? null,
    tokenVersion: user.tokenVersion ?? 1,
  };
  return jwt.sign(payload, getJwtSecret(), { expiresIn: JWT_EXPIRES_IN });
}

/**
 * Giải mã và kiểm tra chữ ký/hạn dùng của JWT token; trả về `null` nếu token không hợp lệ
 */
export function verifyToken(token: string): JwtPayload | null {
  try {
    return jwt.verify(token, getJwtSecret()) as JwtPayload;
  } catch {
    return null;
  }
}

/**
 * Trích xuất JWT token từ header `Authorization` hoặc Cookie của request.
 * Hỗ trợ dạng `"Bearer <token>"`, token thô, hoặc cookie `auth_token` / `token`.
 */
function extractToken(request: NextRequest): string | null {
  const authHeader = request.headers.get('authorization');
  if (authHeader) {
    if (authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7).trim();
    }
    return authHeader.trim();
  }
  const cookieToken = request.cookies.get('auth_token')?.value || request.cookies.get('token')?.value;
  if (cookieToken) {
    return cookieToken.trim();
  }
  return null;
}

/**
 * Xác thực request — trả về payload người dùng nếu token hợp lệ hoặc `null` nếu chưa đăng nhập
 */
export function authenticateRequest(request: NextRequest): JwtPayload | null {
  const token = extractToken(request);
  if (!token) return null;
  return verifyToken(token);
}

/**
 * Yêu cầu người dùng đã đăng nhập — trả về payload hoặc ném `AuthError(401)` nếu chưa xác thực
 */
export function requireAuth(request: NextRequest): JwtPayload {
  const payload = authenticateRequest(request);
  if (!payload) {
    throw new AuthError('Vui lòng đăng nhập để thực hiện thao tác này', 401);
  }
  return payload;
}

/**
 * Yêu cầu quyền Tổng quản lý (`admin`) dựa trên JWT payload — ném `AuthError(403)` nếu không đủ quyền
 */
export function requireAdmin(request: NextRequest): JwtPayload {
  const payload = requireAuth(request);
  if (payload.role !== 'admin') {
    throw new AuthError('Bạn không có quyền truy cập chức năng này (yêu cầu quyền Tổng quản lý)', 403);
  }
  return payload;
}

/**
 * Truy vấn bản ghi người dùng mới nhất từ cơ sở dữ liệu
 * (đảm bảo tài khoản chưa bị khóa/xóa, khớp `tokenVersion`, đồng thời cập nhật `role` và `branchId` mới nhất)
 */
export async function resolveLiveUser(request: NextRequest): Promise<User> {
  const payload = requireAuth(request);
  return resolveLiveUserWithFetcher(payload, getUserById);
}

/**
 * Truy vấn người dùng Tổng quản lý (`admin`) trực tiếp từ DB (kiểm tra cả `isActive` và thu hồi phiên qua `tokenVersion`)
 */
export async function resolveLiveAdmin(request: NextRequest): Promise<User> {
  const liveUser = await resolveLiveUser(request);
  if (liveUser.role !== 'admin') {
    throw new AuthError('Bạn không có quyền truy cập chức năng này (yêu cầu quyền Tổng quản lý)', 403);
  }
  return liveUser;
}
