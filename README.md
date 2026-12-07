<div align="center">

<img src="src/renderer/assets/book-pen.png" alt="续章 Logo" width="72" height="72" />

# ✦ 续章 (XuZhang)

**长篇小说写作、自动备份、记忆提炼与逻辑核查桌面端**  
类似 Codex 三栏布局的本地优先 **Windows 小说写作软件** —— 每写完一章自动备份快照、按时间线记忆人物/数值/等级/道具流转、用本地规则与内置写作 Skill 自动揪出前后矛盾，并针对长篇写作深度省 Token。

<p align="center">
  <a href="https://github.com/fornemadepi/XuZhang"><b>🌐 Switch to English README</b></a>
</p>

[![Version](https://img.shields.io/badge/Version-v1.8.0-5B8DEF?style=flat-square)](https://github.com/fornemadepi/XuZhang/releases)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?style=flat-square&logo=windows)](https://github.com/fornemadepi/XuZhang)
[![Runtime](https://img.shields.io/badge/Runtime-Electron%20%2B%20Node.js%2020%2B-47848F?style=flat-square&logo=electron)](https://www.electronjs.org/)
[![Privacy](https://img.shields.io/badge/数据存储-100%25%20本地%20TXT%20%2B%20JSON-10B981?style=flat-square)](#-隐私与安全)
[![License: MIT](https://img.shields.io/badge/License-MIT-F59E0B?style=flat-square)](LICENSE)

<br /><br />

<img src="docs/images/workspace-main.png" alt="续章三栏写作主界面" width="100%" />

</div>

---

## 🌟 项目简介

写长篇小说时，最容易遇到的麻烦就是写着写着忘了前面埋的设定：主角上一章还剩多少灵力、某件道具现在在谁手里、某个秘密谁已经知道、某个伏笔是不是还没收。

**续章 (XuZhang)** 就是为长篇连载写作设计的本地桌面程序：
- **纯本地、无绑定**：所有章节以标准 **UTF-8 `.txt`** 存在你自己的文件夹里，每次「完成本章」都会先原子写入历史快照，随时可对比和恢复。
- **按时间线还原状态**：不覆盖单一档案，而是按章记录**事件流（facts）**。回头改第 10 章时，看到的严格是第 10 章「章初 / 章末」的状态，绝不混入第 20 章的剧透。
- **本地规则 + 内置写作 Skill 双层核查**：数值连续、算术、道具归属、等级倒退、已死亡角色行动等硬规则**全部本地零 Token 核对**；因果、时间线、动机、世界观冲突由内置的**连续性编辑 Skill** 一次调用完成审查。

---

## ✨ 核心功能（v1.8.0）

### 1. 📚 书架与三栏写作界面
- **多书管理与书架**：顶部书签栏与「我的书架」支持多本小说快速切换；支持批量导入已有 `.txt`（自动识别 UTF-8 / UTF-16 / GBK，并按 `第X章` 自动拆章）。
- **原子备份与历史版本对比**：边写边自动保存；点击「完成本章（`Ctrl+Enter`）」先落盘快照到 `backups/<章节id>/` 再分析。支持查看历史版本、按行 Diff 对比、一键恢复。

### 2. 🧠 事件流记忆、独立角色卡与逻辑图谱
- **内置连续性编辑 Skill**：单次 API 调用同时提炼本章梗概、关键事件、新登场对象与别名、状态变化（带**逐字原文引用**）、伏笔埋下与回收、以及深层逻辑疑点。
- **原文证据校验**：每条提取的变化都会回原文逐字核验；找不到出处或来自传闻/推测的记录会标为「待确认」，经作者确认后才写入正式设定。
- **独立「角色卡」页面**：支持按章节与「章初 / 章末」进度查看，支持搜索、作者手动修改保留、后续换装/状态覆盖，清空后可恢复原文记录。
- **「图谱」逻辑树**：可视化查看剧情逻辑关系，自动排除后文引用，前文变动后标为待更新。

<p align="center">
  <img src="docs/images/character-cards.png" alt="独立角色卡页面（支持按章初/章末查看）" width="96%" />
</p>

### 3. ⚠️ 明显冲突弹窗 + 改旧章联动复查
- **本地规则引擎（0 Token）**：自动捕获前后数值断层（如第 8 章剩 70 灵力，第 9 章写按 90 计算）、算术错误、道具非法易手、境界倒退/跳级、已死亡角色出场等。勾选「可恢复」的数值字段会自动降级为柔和疑点。
- **双级提醒**：明显冲突直接**弹窗列出两处原文**，点击即可跳转到对应行，支持标为「有意安排」或直接去改；软性疑点留在右侧栏不打扰写作。
- **改旧章自动联动**：修改旧章并重新完成后，自动标出受影响的后续章节为「待复查」，支持一键「本地复查（免费）」。

<p align="center">
  <img src="docs/images/conflict-popup.png" alt="剧情冲突弹窗（带两处原文对照与跳转）" width="96%" />
</p>

### 4. 🗺️ 小说大纲系统
- 支持导入已有大纲，或由 AI 先追问 5 项策划问题（章节数 `1–300`、高潮数、反转、伏笔间隔、成长路线），分批生成世界观、全书总纲与逐章计划（可选检索维基百科公开参考）。
- 章节核查自动结合世界观、本章安排与下一章计划（防止提前揭晓伏笔），大纲改动后自动触发相关章节重查。

### 5. ✍️ 「独写 / 共写」写作模式
- 支持自由切换「独写」与「共写」模式；共写支持 **扩写（提纲→正文）、接写（续写末尾）、润色**。
- 自动从作者前几章的真实原稿中归纳文风与角色口头禅；生成结果先只读预览，原稿变动会拦截防误覆盖，采用前自动备份原稿。

### 6. 🔍 字符审核（四类校对）
- 覆盖 **字词（常见错别字/叠字）、标点（半角混用/配对检查）、歧义、敏感内容**（参考番茄/起点公开规范）。
- 先跑本地规则，可选叠加 AI 深度审核，并做引文核验与去重。

### 7. 💰 省 Token 架构

```mermaid
flowchart TD
    A["点击「完成本章」"] --> B["原子写入 TXT 快照<br/>（断网或崩溃也不丢稿）"]
    B --> C{"正文是否有改动？"}
    C -- 未改动 --> D["跳过 API 调用（0 Token）"]
    C -- 有改动 --> E["构造精简记忆摘要<br/>（近3章梗概 + 出场对象章前状态 + 未收伏笔）"]
    E --> F["单次结构化 API 调用<br/>（固定 System Skill → 命中前缀缓存）"]
    F --> G["原文证据校验 + 本地规则核查（0 Token）"]
    D --> G
    G --> H{"严重程度"}
    H -- 明确冲突 --> I["冲突弹窗（带两处原文跳转）"]
    H -- 疑点 / 待确认 --> J["右侧核查提醒栏"]
```

- **绝不重发前文正文**：只发最近 3 章梗概、本章出场对象的章前状态、未回收伏笔与本章正文，写到几百章也保持低消耗。
- **命中前缀缓存**：固定 `system` 写作 Skill，在 DeepSeek 等服务商处可大幅命中前缀缓存（缓存命中价格约 1/10）。
- **本地优先**：数值/归属核查、问答中的「查记忆」、改旧章后的「本地复查」全在本地完成（**0 Token**）；查不到再按需点「问 AI」。

---

## 🚀 快速开始

### 方式一：直接下载 Windows 成品
前往 [Releases](https://github.com/fornemadepi/XuZhang/releases) 下载：
- `XuZhang-Setup-1.8.0.exe`（安装版）
- `XuZhang-Portable-1.8.0.exe`（便携版，双击即用）

### 方式二：从源码运行或自行打包
- **环境要求**：[Node.js](https://nodejs.org/) 20+（推荐 Windows 10 / 11）

```powershell
git clone https://github.com/fornemadepi/XuZhang.git
cd XuZhang
npm install

# 运行自动化回归测试
npm test

# 启动桌面程序
npm start

# 打包 Windows 安装版与便携版（输出到 dist/）
npm run dist
```

### 配置 AI 接口
打开右上角 **⚙ 设置**，选择任意 OpenAI 兼容服务商（内置 **DeepSeek、通义千问、Kimi、智谱 GLM、OpenAI** 预设，也支持自定义接口地址），填入 API Key 后点「测试连接」即可使用。

---

## 🔒 隐私与安全

- **稿件 100% 存本地**：所有章节正文（`.txt`）、历史备份与记忆（`project.json`）均保存在你指定的本地文件夹中。
- **API Key 系统级加密**：API Key 通过 Windows DPAPI（`Electron safeStorage`）加密存于本机用户目录，**不会**写入小说项目文件夹。
- **零遥测**：不包含任何统计上报或第三方追踪，仅在你主动触发分析/共写/AI问答时请求你配置的 LLM 接口（大纲联网参考需手动勾选）。

---

## 📄 开源协议与免责声明

- 本项目基于 **[MIT License](LICENSE)** 开源。

> **⚠️ 个人兴趣项目免责声明**  
> 本项目由本人和 **Google Antigravity** 完全凭借个人兴趣而创立（非商业用途）。如有侵权和其他不当行为，请通过 [GitHub Issues](https://github.com/fornemadepi/XuZhang/issues) 联系作者进行整改和删除。  
> *（This project was created purely out of personal interest and enthusiasm by the author together with Google Antigravity. If there is any copyright infringement or inappropriate content, please contact the author via GitHub Issues for prompt removal.）*
