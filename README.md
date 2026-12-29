# ImageDeal

> 轻量级跨平台桌面批量图片压缩与格式转换工具 · Lightweight cross-platform desktop batch image compressor built with Tauri 2, React, and Rust.

ImageDeal 是一款基于 **Tauri 2 + React 19 + Rust** 构建的本地桌面端批量图片处理工具，专注高压缩率、高画质保留与极致交互体验。所有处理均在本地并行执行，无需上传云端，兼顾隐私安全与处理速度。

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
│   ├── hooks/                  # 主题管理 Hook
│   ├── i18n/                   # 中英文国际化文案
│   ├── lib/                    # Tauri IPC 封装与格式化工具
│   └── types/                  # IPC 协议与队列状态类型定义
├── src-tauri/                  # Tauri 2 + Rust 后端源码
│   ├── src/
│   │   ├── commands/           # scan / compress / presets / settings / system IPC 命令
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
# 1. 安装前端依赖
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
