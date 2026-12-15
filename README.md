# Flower Daily - 每日花语系统

**Flower Daily** 是一个基于 **Next.js** 全栈开发的内容管理系统，专注于花卉及其花语的展示与管理。系统集成了 AI（DeepSeek / OpenAI 兼容接口）自动生成内容功能以及 Unsplash 图片搜索功能。

- 前台：随机花卡、画廊轮播、瀑布流花园、花语占卜、分享卡片
- 后台：花卉 CRUD、Excel 批量导入/更新、AI 与图片服务配置、用户与角色权限管理

## 技术栈

- **框架**: Next.js 16 (App Router) + React 19 + TypeScript
- **样式**: Tailwind CSS 4 + Framer Motion
- **数据库**: PostgreSQL（推荐 Neon）+ Prisma 5
- **AI**: OpenAI SDK（兼容 DeepSeek / Moonshot / 通义千问等）
- **图片搜索**: Unsplash API
- **部署**: Vercel（推荐）+ Neon

## 环境变量

复制 `.env.example` 为 `.env` 并填写。所有密钥都不要提交到仓库。

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` | 是 | Neon PostgreSQL 连接串（Vercel 运行时建议用 pooled 连接） |
| `DATABASE_URL_UNPOOLED` | 是 | Neon 非连接池连接串，供 Prisma 迁移使用 |
| `ENCRYPTION_KEY` | 是 | 数据库内 API Key 加密密钥，**必须正好 32 字节** |
| `SESSION_SECRET` | 是 | 后台登录 Cookie 签名密钥，至少 32 位 |
| `ADMIN_USERNAME` | 种子时 | 初始超级管理员用户名 |
| `ADMIN_PASSWORD` | 种子时 | 初始超级管理员密码（至少 9 位，含大小写和特殊字符） |
| `AI_BASE_URL` / `AI_MODEL_NAME` / `AI_API_KEY` | 否 | AI 服务；三项齐全时优先于后台配置 |
| `UNSPLASH_ACCESS_KEY` | 否 | Unsplash 密钥；存在时优先于后台配置 |
| `UNSPLASH_BASE_URL` | 否 | 默认 `https://api.unsplash.com` |
| `NEXT_PUBLIC_SITE_NAME` / `NEXT_PUBLIC_SITE_VERSION` / `NEXT_PUBLIC_GITHUB_REPO` | 否 | 前台展示信息，构建时注入 |

生成密钥示例：

```bash
node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"  # ENCRYPTION_KEY (32 字节)
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"  # SESSION_SECRET
```

> 如果旧数据库里的 API Key 是用旧的 `ENCRYPTION_KEY` 加密的，更换密钥后将无法解密。
> 可以继续使用旧密钥，或者推荐把 AI / Unsplash 密钥改为环境变量提供，或部署后在后台重新填写。

## 本地开发

需要 Node.js **20.9+**（从 SQLite 迁移数据需 Node.js 22.5+）。

```bash
npm install

# 建表（Neon 或本地 PostgreSQL）
npx prisma migrate deploy

# 仅首次部署需要：初始化超级管理员（读取 .env 的 ADMIN_USERNAME / ADMIN_PASSWORD）
npm run db:seed

# 启动
npm run dev
```

访问 <http://localhost:3000>，后台入口为 `/login`。

系统**不再自动创建默认管理员账号**，也不会使用任何硬编码默认密码。

### 从本地 SQLite 迁移已有数据（可选）

先完成建表，再执行：

```bash
npm run db:migrate-sqlite
```

该脚本会读取 `prisma/dev.db` 并写入 `DATABASE_URL` 指向的 PostgreSQL（已有记录会跳过）。迁移后再执行 `npm run db:seed` 更新管理员账号密码。脚本说明见 [scripts/migrate-sqlite-to-pg.mjs](scripts/migrate-sqlite-to-pg.mjs)。

> 旧库中默认的 `admin` 账号会被一并迁移。建议设置 `ADMIN_USERNAME=admin` 并运行种子脚本接管该账号；如果使用其他管理员用户名，请在首次登录后到用户管理中禁用或删除旧的 `admin` 账号。

## 部署到 Vercel

1. 在 [Neon](https://neon.tech) 创建 PostgreSQL 项目，复制连接串。
   - Vercel 运行时使用 **pooled** 连接串
   - 本地执行迁移时建议使用 **direct** 连接串（如遇到迁移连接问题）
2. 在本地 `.env` 配置该 Neon 连接串以及其他密钥，然后执行：
   ```bash
   npx prisma migrate deploy
   # 如需迁移旧 SQLite 数据：
   npm run db:migrate-sqlite
   npm run db:seed
   ```
3. 将代码推送到 GitHub（确认 `.env` 和 `*.db` 未被跟踪）。
4. 在 Vercel 导入仓库，并在 Project Settings → Environment Variables 中配置与 `.env` 相同的变量。注意 `NEXT_PUBLIC_*` 需要在构建前配置。
5. 部署即可。Vercel 会执行 `npm install`（自动运行 `prisma generate`）和 `npm run build`（`prisma generate && next build`）。
6. 部署后访问 `https://<你的域名>/login`，使用 `.env` 中的 `ADMIN_USERNAME` / `ADMIN_PASSWORD` 登录。

> Vercel 不需要也无法使用本地 SQLite 文件，数据库必须是 PostgreSQL。

## 安全说明

- 后台登录使用 HMAC 签名的会话 Cookie（`SESSION_SECRET`），无法通过伪造 Cookie 进入后台
- 所有后台 Server Actions 都会校验登录状态和菜单权限
- 后台接口不再向前端返回明文 API Key / 图片密钥
- 密码使用带盐 `scrypt` 存储；旧版无盐 SHA-256 密码会在成功登录后自动升级
- 登录接口有基础失败次数限制（内存级，Serverless 多实例下仅作基础防护）
- 超级管理员密码通过 `ADMIN_PASSWORD` 环境变量 + 种子脚本管理，不能在后台重置

## 目录结构

```
app/                 # App Router 页面、Server Actions 与 API
  actions/           # 后台与鉴权逻辑
  admin/             # 后台管理
  api/               # 随机花卉 / AI 占卜
components/          # React 组件
lib/
  auth.ts            # 会话用户、权限校验
  session.ts         # 签名 Cookie
  crypto.ts          # 密码哈希与配置加解密
  env.ts             # 环境变量读取
  ai.ts              # AI 客户端（env 优先，后台配置回退）
prisma/
  schema.prisma      # PostgreSQL 数据模型
  migrations/        # 数据库迁移
  seed.mjs           # 管理员初始化脚本
scripts/
  migrate-sqlite-to-pg.mjs  # 旧 SQLite 数据迁移脚本
```

## 常见问题

1. **登录提示会话配置缺失**：检查 `SESSION_SECRET` 是否已配置且长度不少于 32 位。
2. **后台测试连接提示解密失败**：`ENCRYPTION_KEY` 与数据库中保存密钥时的密钥不一致，重新填写密钥或改用环境变量提供。
3. **AI 占卜或生成失败**：检查 `AI_BASE_URL` / `AI_MODEL_NAME` / `AI_API_KEY` 是否完整，或后台是否激活了正确的 AI 服务。
4. **Vercel 构建失败**：确认 `DATABASE_URL` 为 PostgreSQL 连接串，且 `npm run build` 在本地可以通过。
