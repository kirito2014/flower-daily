'use server';

import { prisma } from '@/lib/prisma';
import OpenAI from 'openai';
import { revalidatePath } from 'next/cache';
import { encrypt, decrypt } from '@/lib/crypto';
import { requirePermission } from '@/lib/auth';
import { getAIClient } from '@/lib/ai';
import { hasEnvAIConfig, hasEnvUnsplashConfig } from '@/lib/env';

// === 1. 系统配置 (AI) 相关 ===

async function loadAIConfig(key: string) {
  return prisma.appConfig.findUnique({ where: { id: key } });
}

// 获取指定 key 的配置（不返回明文 API Key）
export async function getSystemConfig(key: string = 'global_config') {
  await requirePermission('settings');
  const config = await loadAIConfig(key);
  if (!config) return config;

  return {
    ...config,
    apiKey: '',
    hasApiKey: Boolean(config.apiKey),
  };
}

// 保存配置 (只保存，不激活) —— 留空 API Key 时保留旧密钥
export async function saveSystemConfig(formData: FormData) {
  await requirePermission('settings');

  const key = String(formData.get('key') || 'global_config');
  const name = String(formData.get('name') || 'Custom AI');
  const baseUrl = String(formData.get('baseUrl') || '').trim();
  const apiKey = String(formData.get('apiKey') || '').trim();
  const modelName = String(formData.get('modelName') || '').trim();

  if (!baseUrl || !modelName) {
    throw new Error('Base URL 和模型名称不能为空');
  }
  if (apiKey && /[^\x00-\x7F]/.test(apiKey)) {
    throw new Error('API Key 包含非法字符');
  }

  const existing = await loadAIConfig(key);
  let encryptedKey: string;
  if (apiKey) {
    encryptedKey = encrypt(apiKey);
  } else if (existing?.apiKey) {
    encryptedKey = existing.apiKey;
  } else {
    throw new Error('API Key 不能为空');
  }

  await prisma.appConfig.upsert({
    where: { id: key },
    update: { name, baseUrl, apiKey: encryptedKey, modelName },
    create: { id: key, name, baseUrl, apiKey: encryptedKey, modelName, isActive: false },
  });

  revalidatePath('/admin/settings');
}

// 切换激活状态 (互斥逻辑)
export async function toggleAIProvider(key: string, isActive: boolean) {
  await requirePermission('settings');

  if (!isActive) {
    await prisma.appConfig.update({
      where: { id: key },
      data: { isActive: false },
    });
  } else {
    await prisma.$transaction(async (tx) => {
      await tx.appConfig.updateMany({ data: { isActive: false } });
      await tx.appConfig.update({
        where: { id: key },
        data: { isActive: true },
      });
    });
  }
  revalidatePath('/admin/settings');
}

// 删除配置
export async function deleteSystemConfig(key: string) {
  await requirePermission('settings');
  await prisma.appConfig.delete({ where: { id: key } });
  revalidatePath('/admin/settings');
}

// 测试 AI 连接（仅服务端使用解密后的 Key）
export async function testAIConnection(key: string) {
  await requirePermission('settings');

  const config = await loadAIConfig(key);
  if (!config?.apiKey) return { success: false, message: '配置未保存或 API Key 缺失' };

  try {
    const apiKey = decrypt(config.apiKey);
    const openai = new OpenAI({ baseURL: config.baseUrl, apiKey });
    await openai.chat.completions.create({
      messages: [{ role: 'user', content: 'Hi' }],
      model: config.modelName,
      max_tokens: 5,
    });
    return { success: true, message: `连接成功！已连通 ${config.modelName}` };
  } catch (error: any) {
    console.error('AI Connection Test Error:', error);
    let msg = error.message;
    if (error.status === 401) msg = '401 鉴权失败：请检查 API Key 是否正确';
    if (error.status === 404) msg = '404 接口未找到：请检查 Base URL 是否正确 (通常需以 /v1 结尾)';
    return { success: false, message: `连接失败: ${msg}` };
  }
}

// 告知前端当前是否由环境变量接管 AI / 图片密钥
export async function getEnvServiceStatus() {
  await requirePermission('settings');
  return {
    ai: hasEnvAIConfig(),
    image: hasEnvUnsplashConfig(),
  };
}

// === 3. 业务逻辑：生成花语 ===

export async function generateFlowerContent(flowerName: string) {
  await requirePermission('flowers');

  try {
    const ai = await getAIClient();
    const prompt = `请根据花名"${flowerName}"生成以下 JSON 数据：
    1. englishName: 对应的英文学名。
    2. language: 提炼一句唯美、治愈的花语（15字以内）。
    3. habit: 简短的生长习性。
    4. alias: 2-3个常见的别名，使用中文顿号"、"分隔，如果没有则留空。
    只返回纯 JSON。`;

    const completion = await ai.client.chat.completions.create({
      messages: [{ role: 'user', content: prompt }],
      model: ai.modelName,
      response_format: { type: 'json_object' },
    });
    return JSON.parse(completion.choices[0].message.content || '{}');
  } catch (error: any) {
    console.error('AI Generation Error:', error);
    throw new Error(`AI 生成失败: ${error.message}`);
  }
}

// === 4. 花卉 CRUD ===

export async function getFlowers() {
  await requirePermission('flowers');
  return await prisma.flower.findMany({ orderBy: { createdAt: 'desc' } });
}

export async function createFlower(formData: FormData) {
  await requirePermission('flowers');

  const name = formData.get('name') as string;
  const englishName = formData.get('englishName') as string;
  const imageUrl = formData.get('imageUrl') as string;
  const sourceUrl = formData.get('sourceUrl') as string;
  const pgsourceUrl = formData.get('pgsourceUrl') as string;
  const language = formData.get('language') as string;
  const habit = formData.get('habit') as string;
  const alias = formData.get('alias') as string;
  const photographer = formData.get('photographer') as string;

  await prisma.flower.create({
    data: {
      // @ts-ignore
      name, englishName, imageUrl, sourceUrl, pgsourceUrl, language, habit, alias, photographer,
    },
  });
  revalidatePath('/admin/flowers');
  revalidatePath('/');
}

export async function batchCreateFlowers(flowers: any[]) {
  await requirePermission('flowers');

  const validData = flowers.filter((f) => f.name && f.imageUrl).map((f) => ({
    name: f.name,
    englishName: f.englishName || '',
    imageUrl: f.imageUrl,
    sourceUrl: f.sourceUrl || '',
    pgsourceUrl: f.pgsourceUrl || '',
    language: f.language || '',
    habit: f.habit || '',
    alias: f.alias || '',
    photographer: f.photographer || '',
  }));

  if (validData.length === 0) throw new Error('没有有效的花卉数据可导入');

  await prisma.flower.createMany({ data: validData });
  revalidatePath('/admin/flowers');
  revalidatePath('/');
  return { count: validData.length };
}

export async function batchUpdateFlowers(flowers: any[]) {
  await requirePermission('flowers');

  const updates = flowers.map((f) =>
    prisma.flower.update({
      where: { id: f.id },
      data: {
        name: f.name,
        englishName: f.englishName,
        language: f.language,
        habit: f.habit,
        alias: f.alias,
        photographer: f.photographer,
        imageUrl: f.imageUrl,
        sourceUrl: f.sourceUrl,
        pgsourceUrl: f.pgsourceUrl,
      },
    })
  );
  await prisma.$transaction(updates);
  revalidatePath('/admin/flowers');
  revalidatePath('/');
  return { success: true };
}

export async function deleteFlower(id: string) {
  await requirePermission('flowers');
  await prisma.flower.delete({ where: { id } });
  revalidatePath('/admin/flowers');
  revalidatePath('/');
}

export async function updateFlower(id: string, formData: FormData) {
  await requirePermission('flowers');

  const name = formData.get('name') as string;
  const englishName = formData.get('englishName') as string;
  const imageUrl = formData.get('imageUrl') as string;
  const sourceUrl = formData.get('sourceUrl') as string;
  const pgsourceUrl = formData.get('pgsourceUrl') as string;
  const language = formData.get('language') as string;
  const habit = formData.get('habit') as string;
  const alias = formData.get('alias') as string;
  const photographer = formData.get('photographer') as string;

  await prisma.flower.update({
    where: { id },
    data: {
      // @ts-ignore
      name, englishName, imageUrl, sourceUrl, pgsourceUrl, language, habit, alias, photographer,
    },
  });
  revalidatePath('/admin/flowers');
  revalidatePath('/');
}
