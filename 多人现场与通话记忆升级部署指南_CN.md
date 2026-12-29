# 多人现场与通话记忆升级说明与部署指南

## 一、这次升级改变了什么

### 1. 线下生活现场：更自然地决定谁参与

- 普通交流通常由 1–2 名相关角色回应，不再为了凑人数让所有人都说话。
- 聚餐、出游、多人活动等集体互动通常安排 3–5 名角色；明确要求“大家都来 / 全员参加”时最多可安排 6 名。
- 只会从当前场景里实际在场的角色中选择，不会把不在场的人凭空拉进来。
- 选择时参考是否被点名、是否注意到玩家、正在做什么、性格倾向、近期发言次数，以及与玩家/同伴的共同经历。
- 最近说得太多的角色会适当降权；正在睡觉、开会、专注工作/学习或已经离开的角色会降低参与优先级。
- 角色可以不发言；某个人沉默不会让整条多人回应队列中断。

“最多 6 人”是上限，不代表每一轮都必须有 6 人说话。场景里只有 3 名角色时，最多也只会选择这 3 名。

### 2. 线下多人接话与连续性

- 同一轮的第二位及后续角色可以看到前面角色已经说过的话，并直接接话、补充、反驳、调侃或追问，不再各自只回答玩家原句。
- 上下文仍以本轮玩家消息为边界：后续角色只会额外看到回复当前这条玩家消息的同伴发言，不会看到玩家在生成期间新发、排队等待的下一轮消息。
- 生活现场提示词强调角色位置、姿势、手中物品、场景道具与已发生动作的连续性。
- 为当前在场角色补充相互之间的共同经历摘要，辅助理解熟悉程度与互动方式；不会仅凭一次共同活动就擅自推断恋爱、亲密关系或承诺。

### 3. 语音与视频通话的记忆

语音、视频通话继续走共享的聊天生成与记忆入口，因此会使用当前角色可检索到的核心记忆、长期记忆、短期时间线和当前会话历史。短期相关记录可能包括线上私聊、角色参与的群聊、线下生活现场等；长期/核心记忆是否出现，取决于该事实是否已被记忆系统保存、检索是否命中以及当前提示词预算。

通话中的语音识别文字和角色实际保存的文字回复会写入聊天会话，可在后续相关对话中作为历史内容使用，也可以成为后续记忆整理的来源。角色应只提起自己亲历、看见、听见或有合理渠道得知的事，不应把其他角色的私人经历冒充成自己的经历。

**记忆边界：**这不代表系统会永久保存用户原始语音录音、完整通话音频或视频通话的每一帧画面。视频实时画面用于当轮理解；除非另有明确的媒体/记忆保存流程，否则不能在未来声称仍能查看那些画面。短期记忆也会经过筛选、排序和预算限制，不保证每次通话都带入全部历史。

### 4. 线上群聊风格保持独立

本次代码包保留既有线上群聊规则：线上群聊继续采用短句、自然口语、即时聊天风格；不加入线下现场的动作、神态、环境旁白，也不强制所有群成员轮流发言。

## 二、本次涉及的主要文件

- `lib/life/life-engine.ts`：多人角色选择、场景类型判断、6 人上限和信号评分。
- `components/life/life-engine-app.tsx`：读取现场参与者状态、关系线索和近期发言；串接多人回应队列。
- `lib/life/life-scene-prompt.ts`：同伴共同经历与本轮现场上下文。
- `lib/chat-engine.ts`：语音/视频通话跨模式记忆提示。
- `lib/group-chat-engine.ts`：保留线上群聊固定即时通讯风格。
- `scripts/test-life-scene-responders.mjs`、`scripts/test-life-wiring.mjs`：回归测试。

## 三、建议的 GitHub 提交方法（GitHub Desktop）

### 第 1 步：确认 Netlify 正在部署哪个仓库和分支

1. 打开 Netlify 网站，进入你的站点。
2. 打开 **Site configuration / Project configuration → Build & deploy → Continuous deployment**（不同界面版本名称可能略有不同）。
3. 记下连接的 GitHub 仓库，以及 Production branch（生产分支，常见为 `main`）。
4. 后面必须把改动推送到这个仓库的这个生产分支，Netlify 才会自动部署到线上。

### 第 2 步：备份当前代码

1. 打开 GitHub 网页，进入你当前的仓库。
2. 建议先创建一个备份分支，例如 `backup-before-life-scene-upgrade`，或在 GitHub Desktop 中先提交/保存已有未提交改动。
3. 不要覆盖或删除 Netlify 的环境变量，也不要把 `.env`、`.env.local`、API Key、Supabase service-role key、签名文件等上传到 GitHub。

### 第 3 步：在 GitHub Desktop 打开正确的本地仓库

1. 打开 GitHub Desktop。
2. 如果已克隆 Netlify 连接的仓库，选择 **File → Add Local Repository**，定位到该仓库文件夹。
3. 如果还没有克隆，选择 **File → Clone Repository → GitHub.com**，找到 Netlify 正在部署的那个仓库并克隆。
4. 在左上角确认当前仓库名称正确；在顶部 Current Branch 确认切换到 Netlify 的 Production branch（例如 `main`）。
5. 如果仓库已有未提交改动，先确认并备份，不要直接覆盖自己正在开发的文件。

### 第 4 步：覆盖本次修改文件

1. 下载“修改文件 ZIP”。
2. 解压 ZIP。
3. 将解压出的文件夹和文件按原有目录结构复制到本地 Git 仓库根目录。
4. Windows 弹出“是否覆盖同名文件”时，选择覆盖。
5. 不要把文件放到多套嵌套目录里。最终应能看到例如：
   - `你的仓库/lib/life/life-engine.ts`
   - `你的仓库/components/life/life-engine-app.tsx`
   - `你的仓库/lib/chat-engine.ts`
6. 本次只需要网页端 TypeScript/React 逻辑，不涉及 Kotlin、Android Manifest 或原生权限；无需仅为这些修改重新打 APK。

### 第 5 步：本地检查（推荐）

在仓库根目录打开 PowerShell / Windows Terminal：

```powershell
node -v
npm -v
npm ci
npm run test:life
npm run build
```

项目 README 当前建议使用 Node.js 22。`npm ci` 会按仓库 `package-lock.json` 安装依赖；不要为了安装依赖随意删除或重写 lockfile。

- `npm run test:life`：运行生活系统相关回归测试。
- `npm run build`：按 `netlify.toml` 中的构建命令执行生产构建。
- 任一命令失败时，先不要推送生产分支；复制完整报错内容排查。

### 第 6 步：在 GitHub Desktop 检查并提交

1. 回到 GitHub Desktop 的 **Changes** 标签。
2. 确认变更只包含你预期的源码、测试或说明文件；不要出现 `.env.local`、密钥、缓存目录、`node_modules` 或个人数据。
3. 左下角 Summary 可以填写：

   `Improve life scene group interactions and call memory`

4. Description 可以填写：

   `Add flexible multi-character scene selection up to six participants, preserve same-turn follow-up context, include present-character relationship memories, and clarify voice/video memory continuity.`

5. 点击 **Commit to main**（如果生产分支叫 main）或对应分支名称。
6. 点击顶部 **Push origin**，把提交推送到 GitHub。
7. 打开 GitHub 仓库网页，确认最新提交已出现，且提交分支是 Netlify 的生产分支。

### 第 7 步：在 Netlify 部署

1. 打开 Netlify 站点的 **Deploys** 页面。
2. 推送成功后，若 Continuous Deployment 已连接 GitHub，Netlify 通常会自动开始新的构建；不需要把 ZIP 上传到 Netlify。
3. 点开最新的一条 Deploy，查看 Build log。
4. 等待状态变成 **Published**。若失败，查看第一条真正的错误（而不只是最后的 build failed），不要连续重复推送相同代码。
5. 打开线上网站，强制刷新页面；若旧 Service Worker/缓存导致代码看起来没有更新，可关闭该站点标签后重新打开，必要时清理该站点缓存再验证。

### 第 8 步：线上功能验收

建议逐项测试：

1. **普通现场聊天**：只点名一个角色，观察是否主要由该角色回应，不要无故全员发言。
2. **两三人同场**：看第二位角色能否接着第一位角色的话说，而不是重复回答你。
3. **集体活动**：试“大家一起吃火锅 / 一起出门玩”，观察参与者是否约 3–5 人、是否存在自然的角色间交流。
4. **明确全员活动**：试“今天所有在场的人都一起参加”，最多可有 6 名角色参与；若现场实际人数少于 6，则不会凭空补人。
5. **角色沉默**：观察某个角色没有话说时，其他角色是否还能继续互动。
6. **线上群聊**：确认仍然是即时聊天短句风格，没有混入线下动作、神态和环境旁白。
7. **通话记忆**：通话中提及一个已经发生过的群聊/生活现场事件，观察角色是否在相关时自然提起；不要用“是否记得所有视频帧/完整录音”作为验收条件，因为代码没有承诺永久保存原始音视频。

## 四、如何回滚

如果上线后出现严重问题：

1. 在 GitHub 网页打开最近那次升级提交。
2. 点击 **Revert**（如果界面提供），创建一个反向提交；或在 GitHub Desktop 中恢复相应文件并提交回滚。
3. 将回滚提交推送到 Netlify 的生产分支。
4. Netlify 会再次自动构建，新的部署成功后恢复到回滚后的代码。

## 五、本次验证范围

本次已运行 `npm run test:life`，生活系统测试集合全部通过；四个修改过的 TypeScript/TSX 源文件也通过 TypeScript `transpileModule` 语法转译检查。

当前制作环境没有安装项目完整依赖（例如 Next.js），因此**没有在这里完成 `npm run build` 生产构建**，也没有真实 Netlify 部署或手机实机验收。请在你自己的仓库环境按上述步骤运行 `npm ci`、`npm run build` 并查看 Netlify Build log。
