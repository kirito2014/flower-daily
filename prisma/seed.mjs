import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';

try {
  process.loadEnvFile('.env');
} catch {
  // .env 不存在时依赖外部注入的环境变量
}

const prisma = new PrismaClient();

const ALL_PERMISSIONS = ['flowers', 'users', 'roles', 'settings', 'config'];
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, 64, SCRYPT_OPTIONS);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function validatePasswordComplexity(password) {
  const minLength = 9;
  const hasUpperCase = /[A-Z]/.test(password);
  const hasLowerCase = /[a-z]/.test(password);
  const hasSpecialChar = /[!@#$%^&*(),.?":{}|<>]/.test(password);
  return password.length >= minLength && hasUpperCase && hasLowerCase && hasSpecialChar;
}

async function ensureAdminRole() {
  const permissions = JSON.stringify(ALL_PERMISSIONS);
  const existing = await prisma.role.findUnique({ where: { code: 'admin' } });
  if (existing) {
    return prisma.role.update({
      where: { id: existing.id },
      data: { permissions },
    });
  }

  const nameTaken = await prisma.role.findUnique({ where: { name: '超级管理员' } });
  if (nameTaken) {
    return prisma.role.update({
      where: { id: nameTaken.id },
      data: { code: 'admin', permissions },
    });
  }

  return prisma.role.create({
    data: {
      name: '超级管理员',
      code: 'admin',
      description: '系统超级管理员',
      permissions,
    },
  });
}

async function main() {
  const username = (process.env.ADMIN_USERNAME || '').trim();
  const password = process.env.ADMIN_PASSWORD || '';

  if (!username) {
    throw new Error('请在 .env 中配置 ADMIN_USERNAME');
  }
  if (!password) {
    throw new Error('请在 .env 中配置 ADMIN_PASSWORD');
  }
  if (!validatePasswordComplexity(password)) {
    throw new Error('ADMIN_PASSWORD 需至少 9 位，且包含大写字母、小写字母和特殊字符');
  }

  const role = await ensureAdminRole();

  const user = await prisma.user.upsert({
    where: { username },
    update: {
      password: hashPassword(password),
      roleId: role.id,
      isActive: true,
      isFirstLogin: false,
    },
    create: {
      username,
      password: hashPassword(password),
      roleId: role.id,
      isActive: true,
      isFirstLogin: false,
    },
  });

  console.log(`管理员账号 ${user.username} 已初始化/更新（角色：${role.name}）`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
