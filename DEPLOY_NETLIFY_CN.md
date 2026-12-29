# Doremy Float Phone 修复版部署说明

## 本次修改文件

1. `lib/short-term-assembler.ts`
   - 在线聊天不再因为跳过当前线上私聊历史而同时排除线下私聊投影记忆。
   - 仍然保留当前聊天历史去重，避免把正在进行的线上聊天重复注入。

2. `lib/builtin-preset.ts`
   - 群聊在 3 名及以上成员、且话题适合多人互动时，通常让 2–3 名相关角色参与。
   - 不强制所有成员发言，保留自然群聊节奏。

3. `lib/group-chat-engine.ts`
   - 群聊解析兼容 `[角色名]:`、`角色名：`、`**角色名**:`。
   - 多人群聊遇到完全没有说话人标签的文本时，不再擅自把整段内容分配给第一个角色，避免角色错位。
   - 单角色会话仍允许无标签回复。

4. `scripts/test-life-wiring.mjs`
   - 更新静态回归断言，确保线下私聊记忆不会再被线上历史去重逻辑排除。

## 推荐部署方式：GitHub Desktop

1. 先在 GitHub 网页上给当前仓库创建一个备份分支，或至少确认当前 `main` 可回退。
2. 安装 GitHub Desktop，并 Clone 你正在部署的那个仓库。
3. 解压修复版 ZIP，将上述 4 个文件按相同目录覆盖到克隆出来的仓库中。
4. 在 GitHub Desktop 查看 Changes，确认只改了这 4 个文件。
5. 填写提交说明，例如 `Fix group chat and offline memory context`，点击 Commit。
6. 点击 Push origin，把提交推送到 GitHub。
7. 打开 Netlify 的对应 Site → Deploys，等待生产部署完成。
8. 如果 Netlify 已连接这个 GitHub 仓库和 `main` 分支，push 后会自动部署。

## 注意

- 不要把 `.env`、`.env.local`、API Key、Supabase Service Role Key 等密钥上传到 GitHub。
- 不要删除或替换 Netlify 站点本身；更新的是 GitHub 仓库代码。
- 本次只修改网页 TypeScript/提示词逻辑，不涉及 Android 原生代码，因此不需要重新打 APK。
- 如果 Netlify 是通过 GitHub Actions 工作流部署，而不是 Netlify 的 Git 自动部署，需要确认仓库 Secrets 中已有 `NETLIFY_AUTH_TOKEN` 和 `NETLIFY_SITE_ID`；本仓库 `.github/workflows/deploy-netlify.yml` 会在推送 `main` 后运行。
- 若同时启用了 Netlify Git 自动部署和 GitHub Actions 部署，可能产生两次部署；建议只保留你实际使用的一条部署链路。

## 验证情况

- 已运行：`node scripts/test-life-wiring.mjs`，通过。
- 已对角色名前缀解析规则做独立样例验证。
- 当前执行环境安装 npm 依赖超时，因此没有声称 `npm run build` 已通过。正式部署前以 Netlify 的构建日志为准；若失败，请把完整错误日志发回检查。
