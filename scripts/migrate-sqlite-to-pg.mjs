/**
 * 将本地 SQLite (prisma/dev.db) 中的数据迁移到 Neon PostgreSQL。
 *
 * 使用方式（先完成 prisma migrate deploy 建表）：
 *   node --env-file=.env scripts/migrate-sqlite-to-pg.mjs
 *
 * 可选环境变量：
 *   SQLITE_PATH=prisma/dev.db   本地 SQLite 文件路径
 *   SOURCE_ENCRYPTION_KEY=...   旧库加密 API Key 时使用的 ENCRYPTION_KEY。
 *                               如果与当前 ENCRYPTION_KEY 不同，迁移时会用新密钥重新加密。
 *
 * 注意：
 * - 需要 Node.js 22.5+（使用内置 node:sqlite）
 * - 已存在的记录会被跳过（按主键/唯一键去重）
 * - 如果旧库中保存了加密的 API Key，且新环境的 ENCRYPTION_KEY 与旧环境不同，
 *   又没有提供 SOURCE_ENCRYPTION_KEY，这些密文将无法解密。
 */
import { DatabaseSync } from 'node:sqlite';
import { PrismaClient } from '@prisma/client';
import { existsSync } from 'node:fs';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

try {
  process.loadEnvFile('.env');
} catch {
  // .env 不存在时依赖外部注入的环境变量
}

const sqlitePath = process.env.SQLITE_PATH || 'prisma/dev.db';
const databaseUrl = process.env.DATABASE_URL || '';

if (!databaseUrl) {
  console.error('缺少 DATABASE_URL，请在 .env 中配置 Neon PostgreSQL 连接串');
  process.exit(1);
}
if (databaseUrl.startsWith('file:')) {
  console.error('DATABASE_URL 仍是 SQLite 连接串，请改为 Neon PostgreSQL 连接串');
  process.exit(1);
}
if (!existsSync(sqlitePath)) {
  console.error(`找不到 SQLite 数据库文件: ${sqlitePath}`);
  process.exit(1);
}

const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });
const prisma = new PrismaClient();

const toDate = (value) => (value === null || value === undefined ? null : new Date(Number(value)));
const toBool = (value) => Boolean(value);
const CURRENT_ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || '';
const SOURCE_ENCRYPTION_KEY = process.env.SOURCE_ENCRYPTION_KEY || '';

function decryptValue(key, value) {
  const parts = value.split(':');
  if (parts.length < 2) return value;
  const iv = Buffer.from(parts.shift(), 'hex');
  const encrypted = Buffer.from(parts.join(':'), 'hex');
  const decipher = createDecipheriv('aes-256-cbc', Buffer.from(key, 'utf8'), iv);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

function encryptValue(key, value) {
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', Buffer.from(key, 'utf8'), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `${iv.toString('hex')}:${encrypted.toString('hex')}`;
}

function convertSecret(value) {
  if (!value) return value;
  if (!SOURCE_ENCRYPTION_KEY || SOURCE_ENCRYPTION_KEY === CURRENT_ENCRYPTION_KEY) return value;
  if (Buffer.byteLength(SOURCE_ENCRYPTION_KEY, 'utf8') !== 32) {
    throw new Error('SOURCE_ENCRYPTION_KEY 必须为 32 字节');
  }
  if (Buffer.byteLength(CURRENT_ENCRYPTION_KEY, 'utf8') !== 32) {
    throw new Error('ENCRYPTION_KEY 必须为 32 字节');
  }
  if (!value.includes(':')) return value;
  return encryptValue(CURRENT_ENCRYPTION_KEY, decryptValue(SOURCE_ENCRYPTION_KEY, value));
}
const hasTable = (name) =>
  Boolean(
    sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?").get(name)
  );

function readRows(table) {
  if (!hasTable(table)) return [];
  return sqlite.prepare(`SELECT * FROM "${table}"`).all();
}

async function createManySkippingDuplicates(model, data) {
  if (!data || data.length === 0) return 0;
  const result = await prisma[model].createMany({ data, skipDuplicates: true });
  return result.count;
}

async function main() {
  const summary = [];

  // 先建角色，再建用户（用户的外键引用角色）
  const roles = readRows('Role').map((row) => ({
    id: row.id,
    name: row.name,
    code: row.code,
    description: row.description,
    permissions: row.permissions,
    createdAt: toDate(row.createdAt),
    updatedAt: toDate(row.updatedAt),
  }));
  summary.push(['Role', await createManySkippingDuplicates('role', roles)]);

  const users = readRows('User').map((row) => ({
    id: row.id,
    username: row.username,
    password: row.password,
    isFirstLogin: toBool(row.isFirstLogin),
    lastLogin: toDate(row.lastLogin),
    isActive: toBool(row.isActive),
    roleId: row.roleId,
    createdAt: toDate(row.createdAt),
    updatedAt: toDate(row.updatedAt),
  }));
  summary.push(['User', await createManySkippingDuplicates('user', users)]);

  const flowers = readRows('Flower').map((row) => ({
    id: row.id,
    name: row.name,
    englishName: row.englishName,
    alias: row.alias,
    imageUrl: row.imageUrl,
    sourceUrl: row.sourceUrl,
    photographer: row.photographer,
    pgsourceUrl: row.pgsourceUrl,
    language: row.language,
    habit: row.habit,
    createdAt: toDate(row.createdAt),
    updatedAt: toDate(row.updatedAt),
  }));
  summary.push(['Flower', await createManySkippingDuplicates('flower', flowers)]);

  const appConfigs = readRows('AppConfig').map((row) => ({
    id: row.id,
    name: row.name,
    baseUrl: row.baseUrl,
    apiKey: convertSecret(row.apiKey),
    modelName: row.modelName,
    isActive: toBool(row.isActive),
    updatedAt: toDate(row.updatedAt),
  }));
  summary.push(['AppConfig', await createManySkippingDuplicates('appConfig', appConfigs)]);

  const imageConfigs = readRows('ImageConfig').map((row) => ({
    id: row.id,
    name: row.name,
    accessKey: convertSecret(row.accessKey),
    secretKey: convertSecret(row.secretKey),
    provider: row.provider,
    isActive: toBool(row.isActive),
    baseUrl: row.baseUrl,
    redirectUri: row.redirectUri,
    updatedAt: toDate(row.updatedAt),
  }));
  summary.push(['ImageConfig', await createManySkippingDuplicates('imageConfig', imageConfigs)]);

  const systemKeys = readRows('SystemKey').map((row) => ({
    id: row.id,
    key: row.key,
    updatedAt: toDate(row.updatedAt),
  }));
  summary.push(['SystemKey', await createManySkippingDuplicates('systemKey', systemKeys)]);

  const systemConfigs = readRows('SystemConfig').map((row) => ({
    id: row.id,
    configKey: row.configKey,
    configName: row.configName,
    configValue: row.configValue,
    description: row.description,
    createdAt: toDate(row.createdAt),
    updatedAt: toDate(row.updatedAt),
  }));
  summary.push(['SystemConfig', await createManySkippingDuplicates('systemConfig', systemConfigs)]);

  for (const [model, count] of summary) {
    console.log(`${model}: 新迁移 ${count} 条`);
  }
  console.log('数据迁移完成。接下来请运行 npx prisma db seed 初始化管理员。');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    sqlite.close();
    await prisma.$disconnect();
  });
