# 用 GitHub 保存这个项目（从零开始）

## 当前状态（2026-12-02 已完成发布）

- 仓库地址：<https://github.com/Firamisa/blockfall>（**公开**）
- 默认分支：main；首次提交 b22f0d3（重构完成态），随后 5f6b5cf（GitHub 步骤说明）
- 本地 remote 已重置为不含凭据的 https://github.com/Firamisa/blockfall.git
- 已推送内容：246 个文件 / 13.4MB（源码、测试、文档、bots 导出、dist 单文件、开发版 HTML）
- 未推送：_debug/archive/ 下的历史归档 zip（144MB，由 .gitignore 排除，保留在本机）

### 日常提交

    $git = "$env:LOCALAPPDATA\dsh-git\git\cmd\git.exe"
    & $git add -A
    & $git commit -m "改了什么 + 验证结果"
    & $git push

推送需要凭据：本机没有保存 GitHub 登录态。最简单的方式是用 git credential manager（安装
Git for Windows 后自带的弹窗登录），或把 PAT 临时拼进推送 URL（不要写进 .git/config）。
如果 PAT 已吊销，需要按下面「二」重新生成一个。

---


> 本地 Git 仓库已经建好：分支 `main`，首次提交 `b22f0d3`（246 文件 / 13.4MB）。
> `.gitignore` 已排除 `_debug/archive/`（144MB 历史归档）和浏览器临时 profile。
> 还差一步：把本地仓库推送到 GitHub。因为这台机器没有你的 GitHub 登录态，需要你提供一个 Token。

## 一、注册 / 登录 GitHub（已有账号可跳过）

1. 打开 <https://github.com/signup>
2. 填邮箱 → 密码 → 用户名（用户名会出现在仓库地址里，建议英文，如 `firamisa`）
3. 邮箱收验证码完成验证。

## 二、创建 Personal Access Token（PAT，推荐用 classic）

1. 登录后打开 <https://github.com/settings/tokens>
2. 点 **Generate new token** → **Generate new token (classic)**
3. 填写：
   - Note：`blockfall-dsh`（随便起）
   - Expiration：30 days（够用，过期自动失效）
   - Scopes：勾选 **`repo`**（Full control of private repositories）
4. 点 **Generate token**，页面会显示一串 `ghp_xxxxxxxx...`
   ⚠️ 这串只显示一次，先复制到剪贴板。

> 也可以用 fine-grained token（Settings → Developer settings → Personal access tokens →
> Fine-grained tokens），但 classic + `repo` 权限最省事，能直接调 API 建仓库。

## 三、把信息给我（推荐，我一次完成建仓库 + 推送）

回一句话即可，例如：

```
ghp_你的token  仓库名=blockfall  私有
```

（不写「私有/公开」默认建**私有**仓库；仓库名不写就用 `blockfall`。）

我会做的事情：
1. 用 GitHub API `POST /user/repos` 在你账号下创建私有仓库；
2. 给本地仓库加 remote 并 `git push -u origin main`；
3. 推送后把 remote 重置成不含 token 的地址（token 不写入任何文件）；
4. 告诉你仓库地址，随后你可以立刻在 GitHub 设置里**吊销这个 token**。

安全提醒：
- 密码 / 验证码不要发给任何人（包括我）；
- Token 只会出现在这次对话里，推送完成后建议吊销；
- 本仓库任何文件都不会写入 token；如果有误提交，用 `git log` 检查并撤销。

## 四、如果你想自己动手推（不经过我）

本机没有把 Git 加进 PATH，用的是便携版：
`%LOCALAPPDATA%\dsh-git\git\cmd\git.exe`

在项目根目录执行（把 URL 换成你自己的）：

```powershell
$git = "$env:LOCALAPPDATA\dsh-git\git\cmd\git.exe"
& $git remote add origin https://github.com/<你的用户名>/<仓库名>.git
& $git push -u origin main
```

推送时会问用户名/密码：用户名填 GitHub 用户名，**密码填 PAT**（不是登录密码）。
也可以装 **GitHub Desktop**（图形界面）：用它 Add local repository 选择本项目文件夹，
点 Publish repository 即可（首次会引导登录）。

## 五、以后怎么用

```powershell
$git = "$env:LOCALAPPDATA\dsh-git\git\cmd\git.exe"
& $git status                 # 看改了哪些文件
& $git add -A
& $git commit -m "改了什么"
& $git push                   # 推到 GitHub
```

建议：每次改完 BOT/引擎、跑过 `node tests/run.mjs` 再提交，提交信息写清楚动机和验证结果。
大体积的 `_debug/archive/*.zip` 不进 Git（保留在本机）；如果需要备份，单独存网盘/压缩盘。
