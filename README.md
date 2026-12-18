# SimiRouter 生图 Skill

在 Codex 里直接说想画什么、要多大。支持文生图、改图和多张参考图合成，默认模型是 `gpt-image-2.6-sunburst`。

## 一句话安装

```text
帮我从 https://github.com/SimiRouter/simirouter-image-gen-skill 安装并默认使用 SimiRouter 生图 Skill。
```

如果 Codex 已经在用 SimiRouter，Skill 会自动复用当前渠道的密钥。安装时只做离线检查，不生成图片，也不扣费。只有找不到可用密钥时，才会提示设置 `IMAGE_GEN_API_KEY`。

[下载 ZIP 安装包](./simirouter-image-gen.zip) · [安装与排查](./INSTALL.md)

## 一句话升级

已经装过的用户，直接把下面这句话发给 AI。

```text
帮我把 SimiRouter 生图 Skill 升级到 https://github.com/SimiRouter/simirouter-image-gen-skill 的最新版本，保留现有配置。
```

无需卸载旧版或重新填写密钥。升级后，AI 会自动做一次离线检查。如果当前会话仍在使用旧版，刷新技能列表或开启新会话即可。

## 安装后直接说

> 生成一张 4:3 的 2K 图片，雨后的老街，路灯倒映在石板路上，水彩风格。

> 画一张 1536*2048 的咖啡海报，杯子放在下方，上方留白。

> 生成一张 16:9 的 4K 壁纸，清晨的雪山，第一缕阳光照亮山顶。

**改图**时附上原图，比如“保留杯子的形状和商标，把背景换成浅蓝色，做成 3:4 的 2K 海报”。

**合成**时按顺序附图，比如“把第一张图里的杯子放到第二张图的桌上，按现场光线补上阴影”。本地参考图会随请求上传到 SimiRouter。

### 怎么指定尺寸

| 你说的尺寸 | 发给接口的参数 |
| --- | --- |
| `1536x2048`、`1536*2048`、`1536×2048` 或 `1536X2048` | `{"size":"1536x2048"}` |
| 4:3 的 2K 横图 | `{"size":"4:3","resolution":"2k"}` |
| 9:16 的 1K 竖图 | `{"size":"9:16","resolution":"1k"}` |
| 16:9 的 4K 壁纸 | `{"size":"16:9","resolution":"4k"}` |
| 自动尺寸 | `{"size":"auto"}` |

只说档位默认用 `1:1`，只说比例默认用 `1K`，不提尺寸默认用 `1024x1024`。需要固定宽高时直接说像素，宽在前、高在后。预设的实际宽高和支持范围取决于模型与渠道，详见[图片规格与计费](https://api.dwchainless.com/docs/zh/apps/api/images/)。

## 直接运行脚本（可选）

使用 Node.js 20 或更高版本，无需运行 `npm install`。在仓库根目录执行下列命令。第一条只检查配置，后两条分别会生成一张图片，消耗账户额度。

```bash
node scripts/image-gen.mjs --check
node scripts/image-gen.mjs --prompt "雨后的老街，水彩风格" --size 4:3 --resolution 2k
node scripts/image-gen.mjs --prompt "咖啡海报，顶部留白" --size 1536x2048 --out ./poster.png
```

默认优先返回临时图片链接。用 `--out` 指定本地 PNG，已有文件不会被覆盖。更多选项见 [Skill 说明](./SKILL.md) 和 [图片生成接口](https://api.dwchainless.com/docs/zh/apps/api/images/openai/generations/)。

开发验证可运行 `node --test tests/image-gen.test.mjs`，测试使用模拟密钥和响应。
