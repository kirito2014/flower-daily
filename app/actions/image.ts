'use server';

import { prisma } from '@/lib/prisma';
import { encrypt, decrypt } from '@/lib/crypto';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/auth';
import { getEnvUnsplashConfig } from '@/lib/env';

// 仅服务端使用：读取原始配置（含加密字段）
async function loadRawImageConfig(key: string) {
  return prisma.imageConfig.findUnique({ where: { id: key } });
}

// === 图片配置管理 ===

// 获取图片配置（不返回明文密钥）
export async function getImageConfig(key: string) {
  await requirePermission('settings');
  const config = await loadRawImageConfig(key);
  if (!config) return config;

  return {
    ...config,
    accessKey: '',
    secretKey: '',
    hasAccessKey: Boolean(config.accessKey),
    hasSecretKey: Boolean(config.secretKey),
  };
}

// 保存图片配置 —— 留空密钥时保留旧密钥
export async function saveImageConfig(formData: FormData) {
  await requirePermission('settings');

  const key = String(formData.get('key') || 'image_config');
  const name = String(formData.get('name') || 'Unsplash');
  const accessKey = String(formData.get('accessKey') || '').trim();
  const secretKey = String(formData.get('secretKey') || '').trim();
  const baseUrl = String(formData.get('baseUrl') || '').trim();
  const redirectUri = String(formData.get('redirectUri') || '').trim();

  const existingConfig = await loadRawImageConfig(key);

  let encryptedAccessKey: string;
  if (accessKey) {
    encryptedAccessKey = encrypt(accessKey);
  } else if (existingConfig?.accessKey) {
    encryptedAccessKey = existingConfig.accessKey;
  } else {
    throw new Error('Access Key 不能为空');
  }

  const encryptedSecretKey = secretKey
    ? encrypt(secretKey)
    : existingConfig?.secretKey ?? null;

  await prisma.imageConfig.upsert({
    where: { id: key },
    update: {
      name,
      accessKey: encryptedAccessKey,
      secretKey: encryptedSecretKey,
      baseUrl,
      redirectUri,
    },
    create: {
      id: key,
      name,
      accessKey: encryptedAccessKey,
      secretKey: encryptedSecretKey,
      baseUrl,
      redirectUri,
      isActive: false, // 新建默认不激活
    },
  });

  revalidatePath('/admin/settings');
}

// 切换图片服务激活状态 (互斥逻辑)
export async function toggleImageProvider(key: string, isActive: boolean) {
  await requirePermission('settings');

  if (!isActive) {
    await prisma.imageConfig.update({
      where: { id: key },
      data: { isActive: false },
    });
  } else {
    await prisma.$transaction(async (tx) => {
      await tx.imageConfig.updateMany({ data: { isActive: false } });
      await tx.imageConfig.update({
        where: { id: key },
        data: { isActive: true },
      });
    });
  }
  revalidatePath('/admin/settings');
}

// 删除图片配置
export async function deleteImageConfig(key: string) {
  await requirePermission('settings');
  await prisma.imageConfig.delete({ where: { id: key } });
  revalidatePath('/admin/settings');
}

// === 测试连接 ===
export async function testImageConnection(key: string) {
  await requirePermission('settings');

  const config = await loadRawImageConfig(key);
  if (!config?.accessKey) return { success: false, message: '未找到配置或 Access Key 缺失' };

  try {
    const accessKey = decrypt(config.accessKey);
    const baseUrl = config.baseUrl || 'https://api.unsplash.com';
    const res = await fetch(`${baseUrl}/search/photos?page=1&query=flower&per_page=1`, {
      headers: {
        Authorization: `Client-ID ${accessKey}`,
      },
    });

    if (res.status === 200) {
      return { success: true, message: '连接成功！' };
    }

    let msg = res.statusText;
    try {
      const err = await res.json();
      msg = err.errors?.join(', ') || msg;
    } catch {}
    if (res.status === 401) msg = '401 鉴权失败：请检查 Access Key';
    return { success: false, message: `连接失败 (${res.status}): ${msg}` };
  } catch (error: any) {
    console.error('Image Service Error:', error);
    return { success: false, message: `网络错误: ${error.message} (请检查 Base URL)` };
  }
}

// === 搜索 Unsplash ===
export async function searchUnsplashImages(
  query: string,
  page: number = 1,
  orientation?: string,
  license?: string
) {
  await requirePermission('flowers');

  const envConfig = getEnvUnsplashConfig();
  let accessKey: string;
  let baseUrl: string;
  let redirectUri = '';

  if (envConfig) {
    // 环境变量优先（Vercel / 本地 .env）
    accessKey = envConfig.accessKey;
    baseUrl = envConfig.baseUrl;
  } else {
    let config = await prisma.imageConfig.findFirst({ where: { isActive: true } });
    if (!config) config = await prisma.imageConfig.findUnique({ where: { id: 'unsplash' } });
    if (!config) config = await prisma.imageConfig.findUnique({ where: { id: 'image_config' } });
    if (!config?.accessKey) throw new Error('请先在系统设置中配置并激活图片服务，或设置 UNSPLASH_ACCESS_KEY 环境变量');

    accessKey = decrypt(config.accessKey);
    baseUrl = config.baseUrl || 'https://api.unsplash.com';
    redirectUri = config.redirectUri || '';
  }

  try {
    const params = new URLSearchParams();
    params.append('page', page.toString());
    params.append('query', query);
    params.append('per_page', '30');

    if (orientation && orientation !== '') {
      params.append('orientation', orientation);
    }
    if (license && license !== '') {
      params.append('license', license);
    }

    const res = await fetch(`${baseUrl}/search/photos?${params.toString()}`, {
      headers: {
        Authorization: `Client-ID ${accessKey}`,
      },
    });

    if (!res.ok) {
      throw new Error(`API 请求失败: ${res.statusText}`);
    }

    const data = await res.json();
    return data.results.map((img: any) => ({
      id: img.id,
      thumb: img.urls.small,
      full: img.urls.regular,
      photographer: img.user.name,
      htmlLink: img.links.html,
      photographerUrl: img.user.links.html,
      downloadLocation: img.links.download_location,
      redirectUri,
    }));
  } catch (error: any) {
    console.error('Search Error:', error);
    throw new Error('搜索图片失败，请检查网络配置或代理地址');
  }
}
