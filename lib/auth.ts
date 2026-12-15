import { cookies } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/session';

export const ADMIN_PERMISSIONS = ['flowers', 'users', 'roles', 'settings', 'config'] as const;
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

type PermissionUser = {
  username: string;
  role?: { code: string; permissions: string } | null;
};

export async function getSessionUser() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(token);
  if (!session) return null;

  const user = await prisma.user.findUnique({
    where: { username: session.username },
    include: { role: true },
  });
  if (!user || !user.isActive) return null;
  return user;
}

export function isSuperAdmin(user: PermissionUser): boolean {
  return user.role?.code === 'admin';
}

export function getUserPermissions(user: PermissionUser): AdminPermission[] {
  if (isSuperAdmin(user)) return [...ADMIN_PERMISSIONS];

  try {
    const parsed: unknown = JSON.parse(user.role?.permissions || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is AdminPermission =>
        typeof item === 'string' &&
        (ADMIN_PERMISSIONS as readonly string[]).includes(item)
    );
  } catch {
    return [];
  }
}

export async function requireUser() {
  const user = await getSessionUser();
  if (!user) throw new Error('未登录或会话已过期');
  return user;
}

export async function requirePermission(permission: AdminPermission) {
  const user = await requireUser();
  if (!getUserPermissions(user).includes(permission)) {
    throw new Error('没有执行该操作的权限');
  }
  return user;
}
