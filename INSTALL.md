# 安装 SimiRouter 生图 Skill

## 第一次使用

把技能包和这段话一起发给能安装技能、执行本地脚本的 AI 助手。

> 请安装并启用附件里的 SimiRouter 生图 Skill。脚本优先读取 Codex 的 `~/.codex/auth.json` 中的 `OPENAI_API_KEY`，再回退到 `IMAGE_GEN_API_KEY`。如果要读取 Codex Key，请先问我是否确认它是 SimiRouter 签发并可用于生图；只有我确认后才能使用。若我没确认，不要读取或发送 Codex Key，改用 `IMAGE_GEN_API_KEY`。安装后运行离线检查。以后我说“生图”“编辑图片”或“根据参考图生成新图”时，默认调用它自带的脚本。

## 安装文件

将整个 `simirouter-image-gen` 目录复制到当前客户端支持的 skills 目录。已有同名技能时先比较内容，保留用户的修改。重新加载客户端的技能列表，必要时开启新会话。

若从网页读取本说明，请保存本文件及下列两个同目录原始文件，保留相对路径。运行需要 Node.js 20 或以上，使用 Node 内置模块。

- [SKILL.md](./SKILL.md)
- [scripts/image-gen.mjs](./scripts/image-gen.mjs)

## 配置 SimiRouter 密钥

脚本默认优先读取 `~/.codex/auth.json` 顶层的 `OPENAI_API_KEY`。如果 Codex 采用自定义目录，则读取 `$CODEX_HOME/auth.json`。没有有效的 API Key，或 Codex 正在使用 ChatGPT 登录时，才回退到 `IMAGE_GEN_API_KEY`。

**安全提示：** `auth.json` 可能包含其他服务的 Key。字段名不会显示 Key 是由谁签发的，所以安装提示词会要求用户先确认来源。确认之后，脚本每次在本机读取，不会修改该文件，也不会把 Key 打印出来。若 Key 被替换，脚本会使用文件里的当前值；请确保替换后的仍是 SimiRouter Key。

### 使用环境变量回退

1. 在 [SimiRouter 密钥管理](https://api.dwchainless.com/keys)创建一把生图专用密钥。从[模型与价格](https://api.dwchainless.com/pricing)确认该分组包含要用的模型。默认模型为 `gpt-image-2.6-sunburst`，可查看「GPT图片」分组。
2. 在客户端的私密环境变量设置中添加 `IMAGE_GEN_API_KEY`，由用户本人输入密钥。请勿把真实值粘贴到聊天、源码或 Git。通过终端启动客户端时，也可以使用以下隐藏输入命令，再从同一终端启动客户端，此方式只对本次会话生效。

   **macOS 或 Linux（Bash）**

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

在技能目录执行 `node scripts/image-gen.mjs --check` 即可查看当前选用的凭据来源。模型权限在实际调用时由网关校验。

## 以后这样调用

> 请使用生图 skill 生成一张简洁的蓝色科技风产品海报，保留大面积留白。

改图时附上图片，再说“请使用生图 skill 保留产品和商标，把背景改成浅蓝色”。生成和编辑会使用该密钥的额度。[SimiRouter 图片接口文档](https://api.dwchainless.com/docs/zh/apps/api/images/openai/)
