// lib/crypto.ts
import crypto, { createHash, randomBytes, scryptSync, timingSafeEqual } from 'crypto';

const ENCRYPTION_KEY_LENGTH = 32;
const IV_LENGTH = 16;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SCRYPT_PREFIX = 'scrypt$';

function getEncryptionKey(): Buffer {
  const key = process.env.ENCRYPTION_KEY;
  if (!key) {
    throw new Error('ENCRYPTION_KEY 未配置');
  }
  const keyBuffer = Buffer.from(key, 'utf8');
  if (keyBuffer.length !== ENCRYPTION_KEY_LENGTH) {
    throw new Error('ENCRYPTION_KEY 必须正好为 32 字节');
  }
  return keyBuffer;
}

// === 1. 密码哈希 (scrypt；兼容旧版无盐 SHA-256 并在登录后自动升级) ===
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, SCRYPT_KEY_LENGTH, SCRYPT_OPTIONS);
  return `${SCRYPT_PREFIX}${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function verifyPassword(inputPassword: string, storedHash: string): boolean {
  if (!storedHash) return false;

  if (storedHash.startsWith(SCRYPT_PREFIX)) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    try {
      const salt = Buffer.from(parts[1], 'hex');
      const expected = Buffer.from(parts[2], 'hex');
      if (expected.length !== SCRYPT_KEY_LENGTH) return false;
      const derived = scryptSync(inputPassword, salt, SCRYPT_KEY_LENGTH, SCRYPT_OPTIONS);
      return timingSafeEqual(expected, derived);
    } catch {
      return false;
    }
  }

  // 旧版本使用的是无盐 SHA-256 十六进制字符串
  const legacy = createHash('sha256').update(inputPassword).digest();
  const stored = Buffer.from(storedHash, 'hex');
  if (stored.length !== legacy.length) return false;
  return timingSafeEqual(legacy, stored);
}

export function isLegacyPasswordHash(storedHash: string): boolean {
  return !storedHash.startsWith(SCRYPT_PREFIX);
}

// === 2. 复杂度校验 (新增) ===
// 要求：>8位 (即9位及以上)，包含大写、小写、特殊字符
export function validatePasswordComplexity(password: string): boolean {
  const minLength = 9;
  const hasUpperCase = /[A-Z]/.test(password);
  const hasLowerCase = /[a-z]/.test(password);
  const hasSpecialChar = /[!@#$%^&*(),.?":{}|<>]/.test(password);

  return password.length >= minLength && hasUpperCase && hasLowerCase && hasSpecialChar;
}

// === 3. 数据加密 (AES - 保留原有功能) ===
export function encrypt(text: string): string {
  if (!text) return text;
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-cbc', getEncryptionKey(), iv);
  let encrypted = cipher.update(text);
  encrypted = Buffer.concat([encrypted, cipher.final()]);
  return iv.toString('hex') + ':' + encrypted.toString('hex');
}

export function decrypt(text: string): string {
  if (!text) return text;
  try {
    const textParts = text.split(':');
    if (textParts.length < 2) return text; 
    const iv = Buffer.from(textParts.shift()!, 'hex');
    const encryptedText = Buffer.from(textParts.join(':'), 'hex');
    const decipher = crypto.createDecipheriv('aes-256-cbc', getEncryptionKey(), iv);
    let decrypted = decipher.update(encryptedText);
    decrypted = Buffer.concat([decrypted, decipher.final()]);
    return decrypted.toString();
  } catch (error) {
    console.warn("解密失败", error);
    throw new Error('敏感配置解密失败，请检查 ENCRYPTION_KEY 是否与加密时一致');
  }
}
