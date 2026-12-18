---
name: simirouter-image-gen
description: 通过 SimiRouter 生成或编辑图片。用户要求画图、生图、制作海报或壁纸、修改图片、用一张或多张参考图生成新图时使用，支持 1K、2K、4K、宽高比和自定义像素。仅分析图片或讨论生图方法时不发起生成。
---

# SimiRouter 生图

从用户当前工作目录用 Node.js 20+ 调用本技能的 `scripts/image-gen.mjs` 绝对路径。输入图和输出路径相对于用户工作目录。以下示例以技能目录为起点。

安装或升级时自动执行一次 `node scripts/image-gen.mjs --check`，只做离线检查。让脚本自动选择密钥，助手不要自行读取或展示配置原文。仅当脚本提示缺少密钥时，告知用户在本机设置 `IMAGE_GEN_API_KEY`，详见 [INSTALL.md](./INSTALL.md)。正常生图直接调用，不重复检查或询问配置。

## 从用户原话提取尺寸

把用户要画的内容、构图和文字传给 `--prompt`，把输出尺寸单独传给脚本。生成和编辑遵循相同规则。只解析用户对输出画幅的要求，保留画面里应出现的数字和文字。

| 用户原话 | 脚本参数 |
| --- | --- |
| 生成 4:3 的 2K 图片，雨后的老街 | `--prompt "雨后的老街" --size 4:3 --resolution 2k` |
| 画一张 4K、16：9 的雪山壁纸 | `--prompt "雪山壁纸" --size 16:9 --resolution 4k` |
| 生产 1536*2048 的咖啡海报 | `--prompt "咖啡海报" --size 1536x2048` |
| 宽 2048、高 1536 的水彩插画 | `--prompt "水彩插画" --size 2048x1536` |
| 自动尺寸，画一片森林 | `--prompt "森林" --size auto` |

- 明确像素优先，按宽、高顺序将 `x`、`X`、`*`、`×` 统一为小写 `x`。像素和 `auto` 都不带 `--resolution`。
- 比例搭配 `--resolution 1k`、`2k` 或 `4k`，由网关处理预设，不自行换算像素。只说比例默认 1K，只说档位默认 1:1。不提尺寸时省略这两个参数，默认 `1024x1024`。
- 默认模型为 `gpt-image-2.6-sunburst`。用户指定的 `--model` 优先于 `IMAGE_GEN_MODEL` 和默认值。渲染质量可单独用 `--quality high` 指定。

## 调用与交付

```bash
node scripts/image-gen.mjs --prompt "雨后的老街，路灯倒映在石板路上，水彩风格" --size 4:3 --resolution 2k
node scripts/image-gen.mjs --image ./product.png --prompt "保留产品和商标，把背景换成浅蓝色" --size 1536x2048
node scripts/image-gen.mjs --image ./product.png --image ./scene.jpg --prompt "把第一张图的产品放进第二张图的场景" --out ./composite.png
```

- 无参考图时走文生图接口。按顺序为每张参考图传一个 `--image`，脚本自动走编辑接口。接受本地 PNG、JPEG、WebP 和可供网关读取的 HTTPS 图片地址。只有参考图时默认保留主体和主要构图生成变体。
- 每次请求一张图，默认优先交付 JSON 中的临时链接 `url`。需要本地 PNG 时传 `--out`。收到 `path` 时展示本地图片。仅报告结果中实际存在的 `size`，不要把比例预设当作实测像素。
- 若进程仍在运行，继续等待同一进程。发生超时或结果不明时先核对使用日志，不自动重发、换密钥或换模型重试，以免重复扣费。
