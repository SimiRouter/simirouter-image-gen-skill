# SimiRouter 生图 Skill

让 AI 助手通过 SimiRouter 生成图片、编辑已有图片，或把多张参考图组合成一张新图。使用前请准备 Node.js 20 或更高版本，以及一个支持安装 Skill、运行本地脚本的 AI 助手。

## 第一步 · 复制给 AI，安装并配置

```text
请安装并启用 SimiRouter 生图 Skill。如果要使用 Codex 中的 Key，先在本机确认它是 SimiRouter 生图 API Key，再执行 Skill 的本机授权命令；否则使用 IMAGE_GEN_API_KEY。安装后只做离线检查。以后我说“生图”“编辑图片”或“根据参考图生成新图”时，请默认调用 Skill 自带脚本。
```

已确认的 Codex Key 会优先使用；没有本机确认指纹、Key 被替换或 Codex 不是 API Key 登录时，回退到 `IMAGE_GEN_API_KEY`。本机授权只保存 SHA-256 指纹，不保存密钥，也不联网。[创建密钥](https://api.dwchainless.com/keys) · [查看模型与价格](https://api.dwchainless.com/pricing) · [分系统配置说明](./INSTALL.md)

## 第二步 · 复制给 AI，生成第一张图

```text
请使用生图 skill 生成一张简洁的蓝色科技风产品海报，保留大面积留白。
```

**编辑图片**时，附上原图，说明哪些细节要保留、哪些要改。例如：“保留杯子的形状、颜色和商标，只把背景换成浅蓝色。”

**使用多张参考图**时，按顺序附图并说明每张图的用途。例如：“把第一张图里的杯子放到第二张图的桌面上，保留商标，按场景光线调整阴影。”本地参考图会随请求上传到 SimiRouter。

## 直接运行脚本

配置好生图密钥后，在仓库根目录执行以下命令即可生成一张海报。脚本只使用 Node.js 内置模块。

```bash
node scripts/image-gen.mjs --prompt "简洁的蓝色科技风产品海报，保留大面积留白"
```

默认返回可直接预览的图片 URL，不写入本地文件。这样可省去传输大段 Base64 和本地保存步骤。需要本地 PNG 时才指定 `--out ./poster.png`。单独设置 `--timeout 600` 可控制 API 等待时间；这个超时不计入返回后的本地处理。

每次请求一张图，默认模型为 `gpt-image-2.6-sunburst`，默认尺寸为 `1024x1024`。如果需要切换模型，可通过 `--model` 指定当前密钥有权限的模型。返回图片数据时，脚本会写入指定的 PNG 路径并保留已有文件。网关只返回链接时，脚本会输出临时图片 URL。更多调用示例见[技能说明](./SKILL.md)。

**两种尺寸写法**：需要精确的横向像素时，传 `--size 3840x2160`。需要竖版 3:4 的 4K 预设时，传 `--size 3:4 --resolution 4k`。要返回图片链接可加 `--response-format url`，要指定高质量可加 `--quality high`。交付尺寸请看响应中的 `size`。[图片规格与计费](https://api.dwchainless.com/docs/zh/apps/api/images/)

## 开发验证

在仓库根目录运行 `node --test tests/image-gen.test.mjs`。测试使用模拟响应，覆盖密钥检查、文生图、参考图编辑、已有文件保护及错误处理。
