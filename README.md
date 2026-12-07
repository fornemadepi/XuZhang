<div align="center">

<img src="src/renderer/assets/book-pen.png" alt="XuZhang Logo" width="72" height="72" />

# ✦ XuZhang (续章)

**续章 · Long-Form Novel Writing Studio with Automatic Backup, Chapter Memory & Continuity Checking**  
A local-first **Windows Desktop Novel Editor** inspired by three-column Codex layouts — automatically snapshots every completed chapter, tracks character states / levels / items across timelines, catches plot contradictions with exact quotes, and saves tokens with local rule engines & prompt caching.

<p align="center">
  <a href="https://github.com/fornemadepi/XuZhang/tree/zh-CN"><b>🇨🇳 切换为简体中文 README</b></a>
</p>

[![Version](https://img.shields.io/badge/Version-v1.8.0-5B8DEF?style=flat-square)](https://github.com/fornemadepi/XuZhang/releases)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?style=flat-square&logo=windows)](https://github.com/fornemadepi/XuZhang)
[![Runtime](https://img.shields.io/badge/Runtime-Electron%20%2B%20Node.js%2020%2B-47848F?style=flat-square&logo=electron)](https://www.electronjs.org/)
[![Privacy](https://img.shields.io/badge/Data-100%25%20Local%20TXT%20%2B%20JSON-10B981?style=flat-square)](#-privacy--security)
[![License: MIT](https://img.shields.io/badge/License-MIT-F59E0B?style=flat-square)](LICENSE)

<br /><br />

<img src="docs/images/workspace-main.png" alt="XuZhang Main Three-Column Workspace" width="100%" />

</div>

---

## 🌟 Overview

Writing a long-form novel often means juggling hundreds of characters, cultivation realms, mana/gold values, item ownership, and foreshadowing threads across dozens or hundreds of chapters.

**XuZhang (续章)** is built for serious serial fiction authors:
- **Zero Lock-In**: Every chapter is stored as plain **UTF-8 `.txt`** on your hard drive, with atomic versioned snapshots on every completion.
- **Timeline-Accurate Memory**: Instead of overwriting a single mutable profile, XuZhang stores an **event stream (`facts`)** per chapter. Viewing Chapter 10 shows character states strictly *as of Chapter 10* (start or end) — never spoiled by Chapter 20.
- **Hybrid Continuity Checking**: Deterministic rules (math, numeric continuity, item ownership, rank regression, deceased character actions) run **locally at 0 tokens**; nuanced logic (causality, timeline, character motivation, world rules) is checked by an embedded **Continuity Editor Skill** in a single structured API call.

---

## ✨ Key Features (v1.8.0)

### 1. 📚 Bookshelf & Three-Column Writing Workspace
- **Multi-Book Bookshelf**: Manage multiple novel projects from the top tab bar and bookshelf view; import existing `.txt` manuscripts (UTF-8 / UTF-16 / GBK) with automatic chapter splitting (`第X章`).
- **Atomic Backup & Version Diff**: Auto-saves as you type; clicking **Complete Chapter (`Ctrl+Enter`)** writes an atomic `.txt` snapshot to `backups/<chapterId>/` *before* running any AI analysis. Browse, line-diff, and restore any historical version safely.

### 2. 🧠 Event-Stream Memory, Character Cards & Logic Diagram
- **Built-in Continuity Editor Skill**: One API call extracts chapter synopsis, key events, new entities/aliases, attribute changes with **verbatim quotes**, foreshadowing open/close, and logic issues.
- **Quote Verification**: Every extracted fact is verified against your actual manuscript text. Unverified or rumor-based facts are marked **Pending Confirmation** before entering canonical memory.
- **Dedicated Character Cards**: Browse characters at any chapter boundary (**Start / End**) with search, manual author overrides, and full change history.
- **Logic Tree Diagram**: Visualize plot relationships and causal links without leaking future chapters; automatically flags stale nodes when earlier chapters change.

<p align="center">
  <img src="docs/images/character-cards.png" alt="Dedicated Timeline-Aware Character Cards" width="96%" />
</p>

### 3. ⚠️ Two-Tier Continuity Checking & Ripple Recheck
- **Local Rule Engine (0 Tokens)**: Automatically catches numeric mismatches (e.g., `70` mana at end of Ch.8 vs `90` at start of Ch.9), arithmetic errors, invalid item transfers, level regression/skips, and actions by deceased characters. Configurable "recoverable" numeric fields downgrade mismatches to soft warnings.
- **Conflict Popup vs. Sidebar Warnings**: Hard conflicts pop up immediately with **both conflicting quotes** (click to jump straight to the exact line in either chapter; mark as "Intentional" or jump to edit). Softer doubts stay unobtrusively in the sidebar.
- **Old-Chapter Edit Ripple**: Editing an earlier chapter automatically marks affected downstream chapters as **Needs Recheck**, with a 1-click **Local Recheck (Free)** option.

<p align="center">
  <img src="docs/images/conflict-popup.png" alt="Plot Conflict Popup with Dual Verbatim Quotes" width="96%" />
</p>

### 4. 🗺️ Novel Outline System
- Import an existing outline, or let the AI ask 5 targeted planning questions (chapter count `1–300`, climaxes, twists, foreshadowing intervals, growth arc) and generate a full worldbuilding doc + chapter-by-chapter plan in batches.
- Continuity checks automatically reference the world rules, current chapter plan, and next chapter plan (to warn against premature reveals).

### 5. ✍️ Solo / Co-Author Writing Mode
- Toggle between **Solo** and **Co-Author** modes. Co-Author supports **Expand** (outline → prose), **Continue** (append from end), and **Polish**.
- Automatically learns your writing style and character catchphrases from your own prior chapters; previews drafts read-only, blocks stale overwrites, and backs up your original draft before applying.

### 6. 🔍 Proofreading & Content Check (字符审核)
- Checks **Typos/Confusable Words**, **Punctuation Pairing**, **Ambiguity**, and **Platform Policy Risk** (referencing public Chinese web-fiction guidelines).
- Runs fast local regex & bracket-stack checks first, with optional AI deep proofreading (quote-verified and deduplicated).

### 7. 💰 Token-Saving Architecture

```mermaid
flowchart TD
    A["Click 'Complete Chapter'"] --> B["Atomic TXT Snapshot<br/>(Safe even if offline/crash)"]
    B --> C{"Manuscript Changed?"}
    C -- No --> D["Skip API (0 Tokens)"]
    C -- Yes --> E["Build Minimal Memory Brief<br/>(Last 3 synopses + mentioned entities + open foreshadows)"]
    E --> F["Single Structured API Call<br/>(Fixed System Skill → Prompt Cache Hit)"]
    F --> G["Quote Verification + Local Rule Engine (0 Tokens)"]
    D --> G
    G --> H{"Severity"}
    H -- Hard Conflict --> I["Conflict Popup with Jump-to-Quote"]
    H -- Doubt / Pending --> J["Sidebar Issue List"]
```

- **No Full-Text Replay**: Never sends previous chapters' full text — only the last 3 synopses, pre-chapter states of *mentioned* entities, and open foreshadowing.
- **Prompt Cache Friendly**: Fixed `system` skill prompt maximizes prefix cache hits (e.g., ~90% discount on DeepSeek cache hits).
- **Local-First Q&A & Recheck**: Asking *"Who holds the bronze map?"* searches local memory first (`0 tokens`); only calls AI on demand (sending memory & synopses, never raw text).

---

## 🚀 Quick Start

### Option 1: Download Prebuilt Windows Installer
Download `XuZhang-Setup-1.8.0.exe` or `XuZhang-Portable-1.8.0.exe` from [Releases](https://github.com/fornemadepi/XuZhang/releases) (or build locally below).

### Option 2: Run or Build from Source
- **Prerequisites**: [Node.js](https://nodejs.org/) 20+ (Windows 10/11 recommended)

```powershell
git clone https://github.com/fornemadepi/XuZhang.git
cd XuZhang
npm install

# Run automated regression tests
npm test

# Start the desktop app
npm start

# Build Windows NSIS Installer & Portable EXE (output to dist/)
npm run dist
```

### API Configuration
Open **⚙ Settings** in the top-right corner and choose any OpenAI-compatible provider (**DeepSeek**, **Qwen**, **Kimi**, **Zhipu GLM**, **OpenAI**, or **Custom Base URL**). Enter your API Key and click **Test Connection**.

---

## 🔒 Privacy & Security

- **Local Manuscript Storage**: Chapters (`.txt`), backups, and memory (`project.json`) live entirely in your chosen local folder.
- **Encrypted API Keys**: Your API Key is encrypted via Windows DPAPI (`Electron safeStorage`) in local user data and is **never** written into your novel project folder.
- **Zero Telemetry**: No analytics or third-party tracking; network requests go solely to your configured LLM endpoint (plus optional read-only Wikipedia search if enabled during outline generation).

---

## 📄 License & Disclaimer

- Licensed under the **[MIT License](LICENSE)**.

> **⚠️ Hobby Project Disclaimer**  
> This project was created purely out of personal interest and enthusiasm by the author together with **Google Antigravity** (non-commercial hobby creation). If there is any copyright infringement or any other inappropriate content or behavior, please contact the author via [GitHub Issues](https://github.com/fornemadepi/XuZhang/issues) and we will promptly rectify or remove the relevant content.  
> *（本项目由本人和 Antigravity 完全凭借个人兴趣而创立。如有侵权和其他不当行为，请通过 Issue 联系作者进行整改和删除。）*
