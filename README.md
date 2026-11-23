# 易吃（Eatzy）

家庭私有外卖点单 + 智能买菜备菜清单 + 个人私房菜谱知识库。

## 仓库结构

```text
Eatzy/
├─ apps/
│  ├─ server/        # NestJS + Drizzle ORM + PostgreSQL 16 + WebSocket
│  └─ mobile/        # React Native + Expo Router (iOS + Android)
├─ packages/
│  └─ shared/        # @eatzy/shared — 全栈 Zod 契约、枚举、错误码、API 路由与 WS 事件
├─ legal/            # 零外链静态合规页（隐私政策 / 用户协议）
├─ assets/           # 新中式 SVG 空态插画、上架与机型保活指引文案
└─ docs/             # 需求基线、架构设计、UX 规范、DB/API 规范、合规与状态总表
```

## 快速开始

```bash
# 1. 安装依赖（.npmrc 已配置 npmmirror 国内镜像与 hoisted 链接器）
pnpm install

# 2. 构建共享契约
pnpm build:shared

# 3. 类型检查与测试
pnpm typecheck
pnpm test

# 4. 启动后端（先复制 apps/server/.env.example -> apps/server/.env）
pnpm dev:server

# 5. 启动移动端开发服务（手机 Expo Go 扫码预览）
pnpm dev:mobile
```

## 设计与进度文档

- [需求对齐基线](docs/requirements.md)
- [技术架构与 4G 腾讯云部署方案](docs/01-architecture.md)
- [页面 IA 与新中式 UX 规范](docs/02-product-ux-spec.md)
- [数据库设计与 RESTful API 规范](docs/03-database-and-api.md)
- [上架合规清单与实施路线图](docs/04-compliance-and-roadmap.md)
- [项目状态总览](docs/status.md)
