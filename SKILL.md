---
name: simirouter-image-gen
description: 通过 SimiRouter 生成或编辑图片。当用户要求生图、编辑图片或根据一张或多张参考图生成新图时，使用技能自带的脚本。
---

# SimiRouter 生图

用 Node.js 20+ 执行本技能的 `scripts/image-gen.mjs`。从用户的工作目录调用脚本的绝对路径，输入图和输出文件都使用用户工作目录中的路径。下列命令假设已在技能目录。

已完成配置且需求明确时，把用户的描述和指定的尺寸直接传给脚本，一次请求一张。普通生图不需要查询聊天、比较其他技能、拟定计划或重复运行安装检查。默认模型优先返回链接，拿到链接立即交付；用户需要本地文件时才传 `--out`。如果工具返回运行中的会话，等待同一个进程，不要重新发起生图。

```bash
node scripts/image-gen.mjs --prompt "简洁的蓝色科技风产品海报，保留大面积留白"
node scripts/image-gen.mjs --image ./product.png --prompt "保留产品外形、商标和位置，只把背景换成浅蓝色"
node scripts/image-gen.mjs --image ./product.png --image ./scene.jpg --prompt "把第一张图中的产品放到第二张图的场景中" --out ./composite.png
```

- 有参考图就走编辑接口。`--image` 可重复使用，支持本地 PNG、JPEG、WebP 或可供网关读取的 HTTPS 图片地址。只有参考图时，脚本默认生成保留主体与构图的变体。
- 每次请求一张 PNG，默认尺寸为 `1024x1024`。用 `--size` 指定支持的尺寸。按用户选择用 `--model` 指定模型，其次读取 `IMAGE_GEN_MODEL`，默认 `gpt-image-2.6-sunburst`。模型和编辑权限以当前密钥所属分组为准。
- 密钥优先使用用户在本机确认过的 `$CODEX_HOME/auth.json`（未设置时为 `~/.codex/auth.json`）中的 `OPENAI_API_KEY`；没有确认指纹、Key 被替换或无效时，回退到 `IMAGE_GEN_API_KEY`。确认命令是 `node scripts/image-gen.mjs --confirm-codex-key`，只保存 SHA-256 指纹，不联网、不保存 Key。使用 `--check` 查看凭据来源。
- 成功时展示 JSON 中的临时图片链接 `url`，或用户指定本地保存时展示 `path`。API 耗时与本地处理耗时分别输出。只要请求超时或结果不明，就不要自动重发，以免重复计费。

## 指定像素、比例和返回方式

精确宽高直接传 `--size 3840x2160`。用户选择宽高比和档位时，传 `--size 3:4 --resolution 4k`。档位可选 `1k`、`2k`、`4k`。需要指定渲染质量时加 `--quality high`，需要临时图片链接时加 `--response-format url`。仅在用户需要且模型支持时传这些可选参数。

```bash
node scripts/image-gen.mjs --prompt "一个人在跑步，横向构图" --size 3840x2160 --quality high
node scripts/image-gen.mjs --prompt "一张极简苹果的产品海报" --size 3:4 --resolution 4k
```

链接结果的 `size` 来自网关响应，保存 PNG 时的 `size` 来自图片文件头。若链接响应没有尺寸信息，请只交付链接。比例预设的实际尺寸随模型和渠道变化，具体扣费请查该次请求的使用日志。
