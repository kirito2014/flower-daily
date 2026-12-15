'use server';

import { prisma } from '@/lib/prisma';
import { revalidatePath } from 'next/cache';
import { ADMIN_PERMISSIONS, isSuperAdmin, requirePermission } from '@/lib/auth';

function sanitizePermissions(formData: FormData): string {
  const permissions = formData
    .getAll('permissions')
    .map((item) => String(item))
    .filter((item) => (ADMIN_PERMISSIONS as readonly string[]).includes(item));
  return JSON.stringify([...new Set(permissions)]);
}

// 获取所有角色
export async function getRoles() {
  await requirePermission('roles');
  return await prisma.role.findMany({ orderBy: { createdAt: 'desc' } });
}

// 创建角色
export async function createRole(formData: FormData) {
  await requirePermission('roles');

  const name = String(formData.get('name') || '').trim();
  const code = String(formData.get('code') || '').trim();
  const description = String(formData.get('description') || '').trim();

  if (!name || !code) throw new Error('角色名称和代号不能为空');
  if (code === 'admin') throw new Error('admin 为保留角色代号');

  const permissions = sanitizePermissions(formData);

  await prisma.role.create({
    data: { name, code, description, permissions },
  });
  revalidatePath('/admin/roles');
}

// 更新角色
export async function updateRole(id: string, formData: FormData) {
  const actor = await requirePermission('roles');

  const role = await prisma.role.findUnique({ where: { id } });
  if (!role) throw new Error('角色不存在');
  if (role.code === 'admin' && !isSuperAdmin(actor)) {
    throw new Error('只有超级管理员可以修改管理员角色');
  }

  const name = String(formData.get('name') || '').trim();
  const description = String(formData.get('description') || '').trim();
  if (!name) throw new Error('角色名称不能为空');

  const permissions = sanitizePermissions(formData);

  await prisma.role.update({
    where: { id },
    data: { name, description, permissions },
  });
  revalidatePath('/admin/roles');
}

// 删除角色
export async function deleteRole(id: string) {
  await requirePermission('roles');

  const role = await prisma.role.findUnique({ where: { id } });
  if (!role) throw new Error('角色不存在');
  if (role.code === 'admin') throw new Error('管理员角色不可删除');

  const count = await prisma.user.count({ where: { roleId: id } });
  if (count > 0) {
    throw new Error('该角色下尚有用户，无法删除');
  }
  await prisma.role.delete({ where: { id } });
  revalidatePath('/admin/roles');
}
