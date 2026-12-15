'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { hashPassword, verifyPassword, validatePasswordComplexity, isLegacyPasswordHash } from '@/lib/crypto';
import { createSessionToken, SESSION_COOKIE_NAME, SESSION_MAX_AGE } from '@/lib/session';

// 简单的内存级失败次数限制（Serverless 多实例环境下只作基础防护）
const failedAttempts = new Map<string, { count: number; lockedUntil: number }>();
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

function getLockRemaining(username: string): number {
  const record = failedAttempts.get(username);
  if (!record) return 0;
  if (record.lockedUntil > Date.now()) return record.lockedUntil - Date.now();
  if (record.lockedUntil !== 0 && record.lockedUntil <= Date.now()) {
    failedAttempts.delete(username);
  }
  return 0;
}

function recordFailure(username: string) {
  const record = failedAttempts.get(username) || { count: 0, lockedUntil: 0 };
  record.count += 1;
  if (record.count >= MAX_FAILED_ATTEMPTS) {
    record.lockedUntil = Date.now() + LOCK_DURATION_MS;
    record.count = 0;
  }
  failedAttempts.set(username, record);
}

async function verifyCredentials(username: string, password: string) {
  const user = await prisma.user.findUnique({ where: { username } });
  if (!user || !verifyPassword(password, user.password)) return null;
  return user;
}

// 用户名不存在时也执行一次哈希校验耗时，降低枚举风险
function dummyVerify() {
  verifyPassword('dummy-password', hashPassword('dummy-password'));
}

export async function login(prevState: any, formData: FormData) {
  try {
    const username = String(formData.get('username') || '').trim();
    const password = String(formData.get('password') || '');
    const newPassword = String(formData.get('newPassword') || '');

    if (!username || !password) {
      return { success: false, error: '请输入用户名和密码' };
    }

    const locked = getLockRemaining(username);
    if (locked > 0) {
      const minutes = Math.ceil(locked / 60000);
      return { success: false, error: `登录失败次数过多，请 ${minutes} 分钟后再试` };
    }

    const user = await verifyCredentials(username, password);
    if (!user) {
      dummyVerify();
      recordFailure(username);
      return { success: false, error: '用户名或密码错误' };
    }

    if (!user.isActive) {
      return { success: false, error: '账号已被禁用，请联系管理员' };
    }

    // 首次登录强制设置新密码
    if (user.isFirstLogin) {
      if (!newPassword) {
        return { success: false, requireChange: true, message: '首次登录，请设置新密码' };
      }
      if (!validatePasswordComplexity(newPassword)) {
        return { success: false, requireChange: true, error: '密码需超过8位，且包含大小写字母和特殊字符' };
      }
      await prisma.user.update({
        where: { id: user.id },
        data: {
          password: hashPassword(newPassword),
          isFirstLogin: false,
          lastLogin: new Date(),
        },
      });
    } else {
      // 旧版无盐 SHA-256 哈希在登录成功后自动升级为 scrypt
      if (isLegacyPasswordHash(user.password)) {
        await prisma.user.update({
          where: { id: user.id },
          data: { password: hashPassword(password) },
        });
      }
      await prisma.user.update({
        where: { id: user.id },
        data: { lastLogin: new Date() },
      });
    }

    let token: string;
    try {
      token = await createSessionToken(user.username);
    } catch (error) {
      console.error('Session token creation failed:', error);
      return { success: false, error: '服务器会话配置缺失（SESSION_SECRET），暂时无法登录' };
    }

    const cookieStore = await cookies();
    cookieStore.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: SESSION_MAX_AGE,
      path: '/',
    });

    failedAttempts.delete(username);
    return { success: true };
  } catch (error) {
    console.error('Login failed:', error);
    return { success: false, error: '登录失败，请稍后重试' };
  }
}

export async function logout() {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
  redirect('/login');
}
