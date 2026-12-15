'use server';

import { prisma } from '@/lib/prisma';
import { hashPassword, validatePasswordComplexity } from '@/lib/crypto';
import { revalidatePath } from 'next/cache';
import { isSuperAdmin, requirePermission } from '@/lib/auth';

async function findManagedUser(id: string) {
  const user = await prisma.user.findUnique({ where: { id }, include: { role: true } });
  if (!user) throw new Error('用户不存在');
  return user;
}

async function ensureCanAssignRole(actor: Awaited<ReturnType<typeof requirePermission>>, roleId: string | null) {
  if (!roleId) return;
  const role = await prisma.role.findUnique({ where: { id: roleId } });
  if (!role) throw new Error('角色不存在');
  if (role.code === 'admin' && !isSuperAdmin(actor)) {
    throw new Error('只有超级管理员可以分配管理员角色');
  }
}

// 获取用户列表 (带角色信息，不返回密码哈希)
export async function getUsers() {
  await requirePermission('users');
  return await prisma.user.findMany({
    select: {
      id: true,
      username: true,
      isFirstLogin: true,
      lastLogin: true,
      isActive: true,
      roleId: true,
      createdAt: true,
      updatedAt: true,
      role: { select: { id: true, name: true, code: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
}

// 新增用户
export async function createUser(formData: FormData) {
  const actor = await requirePermission('users');

  const username = String(formData.get('username') || '').trim();
  const password = String(formData.get('password') || '');
  const roleId = String(formData.get('roleId') || '') || null;

  if (!username) throw new Error('用户名不能为空');
  if (!validatePasswordComplexity(password)) {
    throw new Error('密码复杂度不足');
  }
  await ensureCanAssignRole(actor, roleId);

  const exist = await prisma.user.findUnique({ where: { username } });
  if (exist) throw new Error('用户名已存在');

  await prisma.user.create({
    data: {
      username,
      password: hashPassword(password),
      roleId,
      isFirstLogin: true, // 新增用户默认需要改密码
    },
  });
  revalidatePath('/admin/users');
}

// 修改用户 (角色)
export async function updateUser(id: string, formData: FormData) {
  const actor = await requirePermission('users');

  const roleId = String(formData.get('roleId') || '') || null;
  const target = await findManagedUser(id);

  if (isSuperAdmin(target)) {
    throw new Error('超级管理员角色不可修改');
  }
  if (target.id === actor.id) {
    throw new Error('不能修改当前登录账号的角色');
  }
  await ensureCanAssignRole(actor, roleId);

  await prisma.user.update({
    where: { id },
    data: { roleId },
  });
  revalidatePath('/admin/users');
}

// 切换用户禁用状态
export async function toggleUserStatus(id: string, currentStatus: boolean) {
  const actor = await requirePermission('users');
  const target = await findManagedUser(id);

  if (isSuperAdmin(target)) throw new Error('超级管理员不可禁用');
  if (target.id === actor.id) throw new Error('不能禁用当前登录账号');

  await prisma.user.update({
    where: { id },
    data: { isActive: !target.isActive },
  });
  revalidatePath('/admin/users');
}

// 删除用户
export async function deleteUser(id: string) {
  const actor = await requirePermission('users');
  const target = await findManagedUser(id);

  if (isSuperAdmin(target)) throw new Error('超级管理员不可删除');
  if (target.id === actor.id) throw new Error('不能删除当前登录账号');

  await prisma.user.delete({ where: { id } });
  revalidatePath('/admin/users');
}

// 重置密码：由管理员输入临时密码，不再使用硬编码默认密码
export async function resetUserPassword(userId: string, newPassword: string) {
  await requirePermission('users');

  if (!validatePasswordComplexity(newPassword)) {
    throw new Error('密码复杂度不足：需超过8位，含大小写及特殊字符');
  }

  const target = await findManagedUser(userId);
  if (isSuperAdmin(target)) {
    throw new Error('超级管理员密码请通过 ADMIN_PASSWORD 环境变量和种子脚本重置');
  }

  await prisma.user.update({
    where: { id: userId },
    data: {
      password: hashPassword(newPassword),
      isFirstLogin: true,
    },
  });
  revalidatePath('/admin/users');
}

// 修改密码
export async function updateUserPassword(userId: string, newPassword: string) {
  await requirePermission('users');

  if (!validatePasswordComplexity(newPassword)) {
    throw new Error('密码复杂度不足：需超过8位，含大小写及特殊字符');
  }

  const target = await findManagedUser(userId);
  if (isSuperAdmin(target)) {
    throw new Error('超级管理员密码请通过 ADMIN_PASSWORD 环境变量和种子脚本重置');
  }

  await prisma.user.update({
    where: { id: userId },
    data: {
      password: hashPassword(newPassword),
      isFirstLogin: false,
    },
  });
  revalidatePath('/admin/users');
}
