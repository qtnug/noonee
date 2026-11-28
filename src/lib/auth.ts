import jwt from 'jsonwebtoken';
import { NextRequest } from 'next/server';
import { User, UserRole } from '@/types';
import { getUserById } from '@/lib/db';
import { AuthError, resolveLiveUserWithFetcher, shouldClearAuthCookieOnStatus } from '@/lib/authHelpers';

export { AuthError, shouldClearAuthCookieOnStatus };

const JWT_EXPIRES_IN = '7d';

function getJwtSecret(): string {
  const secret = (process.env.JWT_SECRET || '').trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be configured in production');
  }
  return 'noonee-development-only-secret';
}

export interface JwtPayload {
  userId: number;
  username: string;
  role: UserRole;
  branchId?: number | null;
  tokenVersion?: number;
}

export function isPortalRole(role?: string | null): boolean {
  return role === 'admin' || role === 'manager' || role === 'staff';
}

/**
 * Generate a JWT token for a user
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
 * Verify and decode a JWT token
 */
export function verifyToken(token: string): JwtPayload | null {
  try {
    return jwt.verify(token, getJwtSecret()) as JwtPayload;
  } catch {
    return null;
  }
}

/**
 * Extract JWT token from request Authorization header or Cookie
 * Supports: "Bearer <token>", raw token, or auth_token / token cookie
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
 * Authenticate request - returns user payload or null
 */
export function authenticateRequest(request: NextRequest): JwtPayload | null {
  const token = extractToken(request);
  if (!token) return null;
  return verifyToken(token);
}

/**
 * Require authenticated user - returns user payload or throws
 */
export function requireAuth(request: NextRequest): JwtPayload {
  const payload = authenticateRequest(request);
  if (!payload) {
    throw new AuthError('Vui lòng đăng nhập để thực hiện thao tác này', 401);
  }
  return payload;
}

/**
 * Require Super Admin (Tổng quản lý) role - returns user payload or throws
 */
export function requireAdmin(request: NextRequest): JwtPayload {
  const payload = requireAuth(request);
  if (payload.role !== 'admin') {
    throw new AuthError('Bạn không có quyền truy cập chức năng này (yêu cầu quyền Tổng quản lý)', 403);
  }
  return payload;
}

/**
 * Resolve live user record from DB (ensuring account is not locked/deleted, tokenVersion matches, and role/branchId are fresh)
 */
export async function resolveLiveUser(request: NextRequest): Promise<User> {
  const payload = requireAuth(request);
  return resolveLiveUserWithFetcher(payload, getUserById);
}

/**
 * Resolve live Super Admin user from DB (enforces isActive and tokenVersion revocation)
 */
export async function resolveLiveAdmin(request: NextRequest): Promise<User> {
  const liveUser = await resolveLiveUser(request);
  if (liveUser.role !== 'admin') {
    throw new AuthError('Bạn không có quyền truy cập chức năng này (yêu cầu quyền Tổng quản lý)', 403);
  }
  return liveUser;
}
