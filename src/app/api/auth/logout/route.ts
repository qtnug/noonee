import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth';
import { incrementUserTokenVersion } from '@/lib/db';

export async function POST(request: NextRequest) {
  const authUser = authenticateRequest(request);
  if (authUser?.userId) {
    try {
      await incrementUserTokenVersion(authUser.userId);
    } catch {
      // ignore DB errors on logout
    }
  }

  const cookieOptions = {
    path: '/',
    maxAge: 0,
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
  };

  const response = NextResponse.json({ success: true });
  response.cookies.set('auth_token', '', cookieOptions);
  response.cookies.set('token', '', cookieOptions);
  return response;
}
