<p align="center">
  <img src="src-tauri/icons/app-icon.svg" width="96" height="96" alt="PixPress Icon" />
</p>

# PixPress

> 轻量级跨平台桌面批量图片压缩与格式转换工具 · Lightweight cross-platform desktop batch image compressor built with Tauri 2, React, and Rust.

PixPress（原名 ImageDeal，仓库 [`zhangwenchao03/image-deal`](https://github.com/zhangwenchao03/image-deal)）是一款基于 **Tauri 2 + React 19 + Rust** 构建的本地桌面端批量图片处理工具，专注高压缩率、高画质保留与极致交互体验。所有处理均在本地并行执行，无需上传云端，兼顾隐私安全与处理速度。

---

## 核心特性 / Key Features

- **多格式压缩与互转**：原生支持 **JPEG / PNG / WebP / AVIF** 解码、高质量编码与互相转换（亦可保持原格式）。
- **TinyPNG 级 PNG 压缩**：
  - 有损模式：使用 `imagequant`（libimagequant 同源量化算法）进行调色板量化，再经 `oxipng` 无损二次优化。
  - 无损模式：直接使用 `oxipng` 进行多线程无损体积优化。
- **目标体积模式（Target File Size）**：设定目标大小（KB），后端通过二分搜索自动逼近最优质量参数，快速满足上传体积限制。
- **尺寸缩放与方向自适应**：
  - 支持按 **最大宽高（Max Dimensions）** 或 **百分比（Percentage）** 缩放，基于 `fast_image_resize` 高质量重采样，可选禁止放大。
  - 解码时自动读取并校正 **EXIF Orientation**，避免手机照片压缩后旋转错位。
- **元数据与色彩配置控制**：独立开关控制是否保留 **EXIF 信息** 与 **ICC 色彩配置文件**（默认剥离隐私 EXIF、保留 ICC 防偏色）。
- **三种输出模式与安全防护**：
  - **同目录加后缀**（如 `_compressed`）
  - **自定义输出目录**（支持保留原文件夹相对目录结构）
  - **覆盖原图**（二次确认弹窗，支持先移入系统回收站 `trash` 防止误删）
  - **防膨胀保护（Anti-Bloat Guard）**：同格式且未缩放时，若压缩结果反而大于原图，自动跳过保留原图。
- **分屏画质对比（Before / After Compare）**：内置前后分屏滑块对比弹窗，支持滚轮缩放、鼠标拖拽平移、实时画质预览与体积对比。
- **内置与自定义预设**：提供高质量 / 均衡 / 高压缩内置预设，并支持将常用参数保存为自定义预设随时切换。
- **外观与国际化**：支持 **浅色 / 深色 / 跟随系统** 主题切换，完整内置 **中文 / English** 双语界面。
- **应用内更新检测与下载**：设置页面支持检测 [GitHub Releases](https://github.com/zhangwenchao03/image-deal/releases) 最新版本、流式下载对应平台安装包并一键启动安装。
- **Windows 资源管理器右键集成**：支持一键注册 / 卸载 **HKCU 用户级右键菜单**（无需 UAC 管理员权限），支持单实例唤醒并直接将文件或文件夹导入队列。

---

## 架构与技术栈 / Architecture & Tech Stack

### 前端（Frontend）
- **框架与语言**：React 19 + TypeScript 5 + Vite 6
- **样式与图标**：Tailwind CSS v4 + `lucide-react`
- **桌面桥接**：`@tauri-apps/api`、`@tauri-apps/plugin-dialog`、`@tauri-apps/plugin-fs`、`@tauri-apps/plugin-opener`

### 后端与图像引擎（Rust / Tauri 2）
- **桌面框架**：Tauri 2（含 `tauri-plugin-single-instance` 与自定义 Asset Protocol）
- **并行批量调度**：`rayon` 多线程并行压缩 + `walkdir` 递归目录扫描 + 实时 IPC 进度事件与批量取消
- **图像编解码与处理**：
  - **JPEG**：`mozjpeg` 高效有损编码
  - **PNG**：`imagequant`（有损量化）+ `oxipng`（无损优化）
  - **WebP**：`webp`（libwebp 有损 / 无损编码）
  - **AVIF**：`ravif`（编码）+ `zenavif`（解码）
  - **缩放与基础解码**：`fast_image_resize` + `image`
  - **元数据与色彩**：`kamadak-exif`（EXIF 解析与方向校正）+ `img-parts`（EXIF / ICC 读写）
- **系统集成**：`trash`（跨平台回收站）+ `winreg`（Windows HKCU 右键菜单注册）

---

## 目录结构 / Project Structure

```text
image-deal/
├── src/                        # React + TypeScript 前端源码
│   ├── components/             # 顶栏、队列、配置面板、分屏对比、设置与确认弹窗
│   ├── hooks/                  # 主题管理与版本更新检测 Hook
│   ├── i18n/                   # 中英文国际化文案
│   ├── lib/                    # Tauri IPC 封装与格式化工具
│   └── types/                  # IPC 协议与队列状态类型定义
├── src-tauri/                  # Tauri 2 + Rust 后端源码
│   ├── src/
│   │   ├── commands/           # scan / compress / presets / settings / system / update IPC 命令
│   │   ├── engine/             # decode / resize / encode / metadata / output 核心引擎
│   │   ├── models.rs           # 配置、预设与事件数据模型
│   │   ├── state.rs            # 应用运行状态与取消令牌
│   │   └── storage.rs          # 本地配置与预设持久化
│   ├── tests/                  # 图像处理引擎集成测试 (engine_integration.rs)
│   └── tauri.conf.json         # Tauri 应用与打包配置
├── package.json
└── vite.config.ts
```

---

## 开发与构建 / Development & Build

### 环境要求 / Prerequisites
- **Node.js** 18+ & npm
- **Rust**（`Cargo.toml` 声明 `rust-version = "1.96"`，Windows 下使用 MSVC 工具链，无需额外安装 `nasm` / `cmake` / `perl`）
- Tauri 2 对应平台的系统依赖（Windows 需 WebView2，已内置于 Windows 10/11）

### 常用命令 / Commands

```bash
# 克隆仓库并安装前端依赖
git clone https://github.com/zhangwenchao03/image-deal.git
cd image-deal
npm install

# 2. 启动桌面开发模式（前端热更新 + Rust 后端）
npm run tauri dev

# 3. 构建生产安装包（前端构建 + Tauri Release 打包）
npm run tauri build
```

### 运行测试 / Tests

```bash
# 运行 Rust 图像引擎单元测试与集成测试
cd src-tauri
cargo test
```

```bash
# 前端 TypeScript 类型检查与构建验证
npm run build
```

---

## 自动发布 / Automated Releases (GitHub Actions)

本项目已配置 GitHub Actions 自动化工作流（`.github/workflows/ci.yml` 与 `.github/workflows/release.yml`）：

- **持续集成（CI）**：每次推送或向 `main` 提交 PR 时，自动在 Windows 与 macOS 上执行 `npm ci`、`npm run build`、`cargo check --all-targets` 与 `cargo test`。
- **自动构建与发布（Release）**：支持通过推送版本标签或手动触发，自动验证并跨平台构建 **Windows x64（NSIS / MSI / Portable ZIP）** 与 **macOS（Apple Silicon & Intel `.dmg`）** 安装包并发布到 GitHub Releases。

### 方式一：推送版本标签自动发布（推荐）

```bash
# 更新版本号并提交后，创建并推送以 v 开头的标签
git tag -a v1.2.0 -m "PixPress v1.2.0"
git push origin v1.2.0
```

### 方式二：GitHub 页面手动触发

在 [GitHub Actions](https://github.com/zhangwenchao03/image-deal/actions) 页面进入 **Actions → Release → Run workflow**：
- **tag**（可选）：指定发布标签（如 `v1.2.0`），留空则自动读取 `package.json` 中的版本号生成 `v<version>`。
- **draft** / **prerelease**（可选）：按需勾选草稿发布或预发布标记。

