import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { SESSION_COOKIE_NAME, verifySessionToken } from './lib/session';

export async function proxy(request: NextRequest) {
  const adminSession = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(adminSession);
  const isLoginPage = request.nextUrl.pathname.startsWith('/login');
  const isAdminPage = request.nextUrl.pathname.startsWith('/admin');

  // 1. 保护后台：签名校验失败或没有会话 -> 强制去登录
  if (isAdminPage && !session) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  // 2. 优化体验：如果已登录 且 访问 /login -> 强制回后台 (提示已登录)
  if (isLoginPage && session) {
    return NextResponse.redirect(new URL('/admin/flowers', request.url));
  }

  // 3. 把当前路径传给后台 Layout，用于页面级权限校验
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-pathname', request.nextUrl.pathname);
  return NextResponse.next({ request: { headers: requestHeaders } });
}

// 匹配规则：拦截 /admin 和 /login 相关路径
export const config = {
  matcher: ['/admin/:path*', '/login'],
};
