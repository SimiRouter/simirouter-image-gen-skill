# 安装 SimiRouter 生图 Skill

```text
帮我从 https://github.com/SimiRouter/simirouter-image-gen-skill 安装并默认使用 SimiRouter 生图 Skill。
```

## 给安装助手

1. 从仓库的 `main` 分支获取最新的 `simirouter-image-gen.zip`，解压到临时目录。也可以直接使用仓库中的源码。
2. 首次安装时，将 `simirouter-image-gen` 文件夹放到客户端的 skills 目录。Codex 默认使用 `~/.codex/skills/`，设置了 `CODEX_HOME` 时使用其下的 `skills/`。从源码安装时将技能文件夹命名为 `simirouter-image-gen`。
3. 升级时用 `--version` 核对版本（旧版本可能不支持）。找到已安装的同名技能，在原目录更新 `SKILL.md`、`version.json`、随包文档、`references/`、`examples/` 和完整的 `scripts/`（含 `vendor/`）。保留用户自定义内容和现有密钥配置，避免创建嵌套目录或第二份技能。
4. 安装或升级后用下方平台启动器执行一次 `--check`。准备运行时后只做离线凭据检查，不试生成、不显示配置原文，不要求用户手动授权或复制密钥。检查通过后告知已找到凭据，实际生图权限和额度仍由网关验证。若客户端尚未发现新版本，刷新技能列表或开启新会话。
5. 仅当用户明确要求“默认使用”时，检查客户端的持久用户指令。Codex 使用 `$CODEX_HOME/AGENTS.md`，未设置时用 `~/.codex/AGENTS.md`。若已有等效规则就保留。缺少时只添加下方内容，保留其他指令和已有例外，不修改登录、供应商配置或客户端内置工具。
6. 重新读取该规则，检查技能入口存在、没有重复条目。分别报告文件安装、凭据检查、默认规则三项结果。普通安装和升级不擅自更换默认工具。客户端不支持持久规则、存在冲突或无法写入时据实说明。持久指令引导助手选择技能，不能重定向客户端已发起的原生工具调用。

建议的默认指令如下。

> 用户要求生图、编辑图片或根据一张或多张参考图生成新图时，除非另有指定，默认使用 `simirouter-image-gen` 技能。按 SKILL.md 从用户工作目录调用，让脚本选择凭据。Codex 密钥未授权或已变更时使用 `IMAGE_GEN_API_KEY`。不要显示密钥。仅分析、选风格或讨论方案时不生成。

## 启动与依赖

Windows 在技能目录运行 `powershell.exe -NoProfile -File ./scripts/run.ps1 --check`，macOS 和 Linux 运行 `sh ./scripts/run.sh --check`。创作时从用户工作目录使用启动脚本的绝对路径。

- 无需用户预装 Node.js。启动器优先找技能根目录的 `runtime/node.exe` 或可执行的 `runtime/node`，其次找 PATH 中的 Node.js 20+，然后查用户缓存。已有运行时无需联网准备。
- 均缺失时，Windows、macOS 和 Linux 常用的 x64、arm64 平台会从 [Node.js 官方目录](https://nodejs.org/dist/v24.24.0/) 下载 24.24.0 便携版，按随启动器固定的 SHA-256 校验后只提取运行程序和许可证。需要兼容该二进制的操作系统。Windows 用 PowerShell 和系统 .NET 解压，macOS / Linux 需要 sh、curl、tar、mktemp 和 sha256sum 或 shasum。其他平台可自行提供兼容的 Node.js 20+。
- 默认缓存在 Windows 的 `%LOCALAPPDATA%/simirouter-image-gen/runtime` 或 Unix 的 `$XDG_CACHE_HOME/simirouter-image-gen/runtime`（默认 `~/.cache/simirouter-image-gen/runtime`）。用 `SIMIROUTER_RUNTIME_CACHE` 指定其他可写位置。无需管理员权限，不修改 PATH，无需 npm、Python 或额外图像软件。
- 设 `SIMIROUTER_OFFLINE=1` 可禁止启动器下载运行时。该开关只管启动准备。生图和改图仍需联网访问网关，下载还需访问图片服务器，保存需要可写目录。查看风格和拼接本地双封面无需凭据。
- 受限环境可将匹配平台的官方运行程序和许可证放入 `runtime/`，或用对应便携包。升级时保留手动配置的运行时。

## 自动检查的内容

脚本从 `$CODEX_HOME`（默认 `~/.codex`）读取 Codex 配置。根据 `config.toml` 中的 `model_provider` 选择 `[model_providers.渠道名字]`，已选 profile 的设置优先。只有当前渠道的 `base_url` 指向 `https://api.dwchainless.com` 时才自动复用它的密钥，渠道名称可以自定义。

1. 优先使用当前渠道的 `experimental_bearer_token`。
2. 没有可用的渠道令牌时，读取 `auth.json` 顶层的 `OPENAI_API_KEY`，跳过 ChatGPT 登录凭据。旧版在本机单独确认过的相同密钥仍可使用。已有授权记录与 auth.json 中的新密钥不匹配时，跳过该密钥。
3. 找不到可复用的密钥时，自动读取 `IMAGE_GEN_API_KEY`。

检查只显示凭据来源，不联网，不修改 Codex 配置。实际调用时由网关验证密钥、模型权限和额度。

## 缺少密钥或生图权限不足时

默认 `--key-source auto`。要单独使用环境变量，传 `--key-source env`，可与 `--check` 配合。只接受已识别的 Codex 凭据时用 `--key-source codex`。显式来源不可用会停止。Codex 的密钥未授权、已变更或没有生图权限时，请使用环境变量。不要在请求结果未知时换密钥重发。

在 [SimiRouter 密钥管理](https://api.dwchainless.com/keys) 创建可用于生图的密钥，通过客户端私密环境变量设置 `IMAGE_GEN_API_KEY`。需要时可在[模型与价格](https://api.dwchainless.com/pricing)核对分组权限。请勿把密钥发到聊天或提交到 Git。

也可以在终端中隐藏输入，再从同一终端启动客户端。以下设置仅在当前终端会话及其子进程中生效。

**macOS / Linux（Bash）**

```bash
read -rs -p 'SimiRouter API Key: ' IMAGE_GEN_API_KEY
printf '\n'
export IMAGE_GEN_API_KEY
```

**Windows PowerShell**

```powershell
$secret = Read-Host 'SimiRouter API Key' -AsSecureString
$env:IMAGE_GEN_API_KEY = [System.Net.NetworkCredential]::new('', $secret).Password
Remove-Variable secret
```

脚本随包附带 [smol-toml 1.9.1](https://www.npmjs.com/package/smol-toml/v/1.9.1) 用于读取 TOML，以及 [pngjs 7.0.0](https://www.npmjs.com/package/pngjs/v/7.0.0) 的同步 PNG 编解码器用于本地拼接双封面。许可证保留在 [TOML 解析器](./scripts/vendor/smol-toml.cjs) 和 [PNG 编解码器](./scripts/vendor/pngjs.cjs) 开头。无需额外安装依赖。

## 网关报错

400 先检查参数和参考图，401、403 核对凭据来源及模型权限，429 检查频率和额度。服务提供的等待时间、请求 ID 可用于核对记录。网络中断、超时或上游异常时先查使用日志。脚本不会自动重发生成请求。

## 发布包

打包工具只供维护者使用，需要 Git、Python 3.9+ 和 Node.js。维护者在仓库根目录运行 `python tools/package.py` 会在隔离目录生成并校验 `simirouter-image-gen.zip`，不包含用户的 `history/`、本机配置或密钥。发布前再运行 `python tools/package.py --check`。这一步需要维护者已有 Node.js，终端用户不需要。受限 Windows x64 机器可用 `python tools/package.py --portable-win-x64 <含 node.exe 和 LICENSE 的目录>` 生成独立便携包 `release/simirouter-image-gen-win-x64-portable.zip`，包内运行时来自 Node.js 官方发布物并按 SHA-256 校验。
