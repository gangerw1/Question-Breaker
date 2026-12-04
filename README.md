<div align="center">

# 27 考研西医综合（306）· 天天师兄题库

**Question-Breaker** — 零依赖离线单文件网页 & 轻量安卓刷题客户端

[![Release](https://img.shields.io/github/v/release/gangerw1/Question-Breaker?label=Release&color=2563eb&style=flat-square)](https://github.com/gangerw1/Question-Breaker/releases/latest)
[![Questions](https://img.shields.io/badge/题库总量-6%2C931%20题-16a34a?style=flat-square)](#题库构成)
[![Web](https://img.shields.io/badge/网页端-单文件离线%20HTML-f59e0b?style=flat-square)](#快速开始)
[![Android](https://img.shields.io/badge/Android-5.0%2B%20(~981%20KB)-3ddc84?style=flat-square)](#安卓客户端与原生能力)

面向 306 西医综合考研复习的离线刷题工具。将 **6,931 道题目**（模拟题 3,481 题 + 2007–2026 近 20 年 306 真题 3,450 题）、**统一微考点题目检索**、**艾宾浩斯遗忘曲线复习**、**知识点狂背本**、**刷题草稿纸**、**DeepSeek AI 带点精讲** 与 **WebDAV 多端云同步** 全部内联进一个单文件网页，并打包为不足 1 MB 的原生 WebView 安卓客户端。

[快速开始](#快速开始) · [核心功能](#核心功能) · [题库构成](#题库构成) · [配置指南](#配置指南) · [安卓客户端](#安卓客户端与原生能力) · [构建与发版](#本地开发构建与发版) · [目录结构](#项目目录结构与数据说明) · [版本历史](#版本历史)

</div>

---

## 快速开始

### 方式一：安卓手机 / 平板（推荐）

前往 [GitHub Releases 最新版](https://github.com/gangerw1/Question-Breaker/releases/latest) 页面，或直接使用下方链接下载当前最新版本 **`v2.4.0`**（支持 Android 5.0+，安装包约 **981 KB**）：

| 下载通道 | 下载链接 | 说明 |
|---|---|---|
| GitHub 官方直链 | [下载 `ttsx-quiz-v2.4.0.apk`](https://github.com/gangerw1/Question-Breaker/releases/download/v2.4.0/ttsx-quiz-v2.4.0.apk) | 海外网络或代理环境推荐 |
| 国内镜像加速（ghfast） | [镜像下载 `ttsx-quiz-v2.4.0.apk`](https://ghfast.top/https://github.com/gangerw1/Question-Breaker/releases/download/v2.4.0/ttsx-quiz-v2.4.0.apk) | 国内直连推荐 |

> [!TIP]
> **安装后无需再手动回来找新版**：App 内置自动检查更新功能，支持 GitHub Releases 直连与国内镜像加速自动回退、下载后自动校验 **SHA-256** 并拉起系统安装器完成原地升级。

### 方式二：电脑浏览器离线刷题

克隆或下载本仓库源码后，运行 `python build_web.py` 即可在根目录生成单文件 `刷题.html`（约 4.7 MB，全部 6,931 道题目、微考点索引与前端代码已内联打包），直接双击即可离线刷题。

### 方式三：本地 HTTP 服务启动（推荐在电脑使用 AI 解析 / 云同步时使用）

> [!NOTE]
> 由于现代浏览器对 `file://` 本地文件协议存在跨域（CORS）安全限制，直接在浏览器双击打开 `刷题.html` 时无法发起外部网络请求。如需在电脑浏览器使用 **DeepSeek AI 解析**、**WebDAV 云同步** 或 **在线拉取更新日志**，请先构建 `刷题.html` 再通过本地服务启动（安卓 APK 内已通过原生桥接绕过此限制）。

- **Windows**：直接双击根目录 [`启动网页.bat`](启动网页.bat)
- **任意平台（macOS / Linux / Windows）**：
  ```bash
  python build_web.py
  python serve.py
  ```
  启动后会自动在默认浏览器打开 `http://127.0.0.1:8088/刷题.html`。

### 仓库产物与数据一览

| 文件 / 目录 | 说明 | 大小 / 规模 |
|---|---|---|
| `刷题.html` | 运行 [`build_web.py`](build_web.py) 生成的单文件刷题网页，双击离线可用 | ~4.7 MB（构建产物） |
| `天天师兄题库.apk` | 安卓客户端安装包（Android 5.0+），前往 [Releases](https://github.com/gangerw1/Question-Breaker/releases/latest) 下载或本地构建 | ~981 KB |
| [`data/questions.json`](data/questions.json) | 模拟题库结构化数据 | 3,481 题 / 110 卷 |
| [`data/zhenti.json`](data/zhenti.json) | 2007–2026 近 20 年 306 真题数据（含微考点索引） | 3,450 题 / 20 套 |
| [`web/`](web) & [`mobile/`](mobile) | 网页端模块化源码与安卓原生 WebView 壳工程 | 零外部构建依赖 |

---

## 核心功能

### 1. 刷题体验与艾宾浩斯复习闭环

- **启动页仪表盘**：打开即见全库学习进度与正确率总览、「继续上次」快捷卡片（精确回到上次退出的试卷与题号）、「今日待复习」动态提醒卡片、四大快捷入口（**全部题目 / 错题本 / 收藏夹 / 已斩错题**）、**薄弱章节排行**（按错题率与累计错次自动排序并支持一键攻克）、大类 Tab 过滤与两级折叠目录，以及首页全局关键词搜索。
- **艾宾浩斯遗忘曲线（SRS）**：答错的题目自动按 `1 / 2 / 4 / 7 / 15` 天间隔（对齐至目标日期凌晨 04:00）排入复习队列；连续答对达到设定阈值（默认 2 次，可在偏好设置调整）自动「斩题」移出错题本，也支持手动斩题及 `Z` 键即时撤回误操作。
- **多题型与多刷题模式**：
  - 支持 **单选题（2,862）**、**多选题（617）**、**填空题（2，逐空作答与自评）**，以及临床 **共用题干病例题组**（自动识别题组顺序并支持折叠/展开长病例）。
  - 支持 **顺序刷题**、**背题模式**（直接展示答案与解析）、**跨章连刷**（末题自动切换为「下一章 →」，首题可回上一章末题）、**随机跳题** 与可选的 **答对自动跳下一题**。
- **答题卡与章节重做**：宽屏（`>= 1120px`）右侧常驻，窄屏化身为支持下滑手势关闭的底部抽屉；支持按全部/未做/错题筛选，一键「重做本章错题」或「重做本章全部」（操作前弹窗确认且绝不抹除长期遗忘曲线中的历史错次）。

### 2. 草稿纸画板、错因笔记与批量录答案

- **刷题草稿纸画板**：刷题页一键呼出（或按 `D` 键），覆盖于题目区上方用于圈画题眼与梳理机制；支持 **透明 / 半透 / 纯色** 三态背景、**墨色 / 红色 / 蓝色** 画笔、荧光笔、橡皮擦、细/中/粗三档笔触、最多 **50 步撤销/重做** 及双指滚动页面，笔迹按题号在当前会话内自动暂存。
- **错因标签与单题笔记**：内置 5 个常用错因标签（`概念混淆`、`记忆盲区`、`审题粗心`、`考点未学`、`高频必背`）与单题笔记输入框，输入后防抖自动保存。
- **无答案卷答案录入**：针对未附带官方答案的 PDF 试卷与病例题，支持单题填写参考答案，更支持 **整卷批量粘贴录入**——智能识别区间连写（`1-5 ABCDE`）、题号配对（`1.A 2.BCD 3、C`）及纯字母串（`ABCDE...`），填入后即可与正常题库一样自动判分和进入错题本。

### 3. DeepSeek AI 讲题解析（天天师兄 306 风格）

- 接入 DeepSeek API（`deepseek-chat`），在设置中填入个人 API Key 后即可对任意题目一键生成解析（Key 仅保存在本地设备），生成结果自动缓存到 IndexedDB，后续离线可直接复看。
- 提示词围绕人卫十版医学教材（含《诊断学》与 306 人文）与考研命题规律定制，严格按 **「答案与破题 → 逐项排雷 → 核心逻辑 → 以题带点复习 → 狂背与易混」** 五段输出：病例题给出「抓题眼 → 诊断公式 → 对应问法」破题链路，逐项点破错选陷阱，由题向外串联同一知识块高频考点与变式自测，并禁用 Markdown 表格以适配手机竖屏流畅阅读。

### 4. 本地持久化与 WebDAV 多端云同步

- **可靠本地存储**：采用浏览器 **IndexedDB（`ttsx_quiz_db`）** 分表存储做题记录、长期掌握档案、笔记、自录答案与 AI 缓存，不支持时自动降级 `localStorage` 并无缝迁移旧版数据；支持导出/导入 JSON 全量备份文件。
- **WebDAV 多端云同步**：内置坚果云（`https://dav.jianguoyun.com/dav/`）预设并兼容任意标准 WebDAV 服务。手机、平板与电脑之间基于时间戳与删除墓碑（Tombstones）智能合并做题记录与收藏，并自动维护最近 **5 份云端快照** 支持一键回滚。

### 5. 主题外观、手势与键盘快捷键

- **三套护眼主题**：**浅色模式**、**护眼暖纸（Sepia）**、**深色模式** 一键循环切换，支持正文基础字号调节与轻量触觉震动反馈（可在设置关闭）。
- **触屏手势**：手机端左右滑动题目区翻题（带滑动防误触拦截，避免滚动误选答案），窄屏答题卡支持下拉拖动手柄关闭。

<details>
<summary>点击展开：桌面端键盘快捷键速查表</summary>

| 按键 | 作用 |
|---|---|
| `A` – `E` | 选择对应选项（单选立即判分，多选切换勾选） |
| `Enter` | 多选题未提交时提交答案；已判分状态下跳转下一题 |
| `←` / `→` | 上一题 / 下一题 |
| `D` | 开启 / 关闭刷题草稿纸画板 |
| `Z` | 撤回当前题的错题斩题操作（非草稿纸状态下） |
| `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y` | 草稿纸开启时：撤销 / 重做笔迹 |
| `Esc` | 依次关闭弹窗、草稿纸或侧边抽屉 |

</details>

---

## 题库构成

当前题库共收录 **110 份试卷、3,481 道题目**，其中 **2,198 题含官方/参考标准答案**：

| 大类 | 试卷份数 | 题数 | 含参考答案 | 说明 |
|---|---:|---:|---:|---|
| 基础强化班-考试 | 41 | 501 | 501 | 线上「课后巩固」系列测试（生理按教学章节重排） |
| 基础强化班-文件 | 6 | 456 | 345 | 阶段考试 PDF（生理 / 病理 / 生化 / 内科含诊断 / 外科 / 摸底） |
| 冲刺班-文件 | 3 | 527 | 101 | 冲刺押题阶段考试、精选执医内外科真题(上)、四套卷 第（一）套 |
| 狂背专用模拟题 | 38 | 1,127 | 1,126 | 狂背专题与分章节巩固模拟题 |
| 病例分析狂背真题 | 13 | 620 | 0 | 临床病例分析专题（支持整卷粘贴录答案与 AI 推理） |
| 历年真题专用模拟题 | 9 | 250 | 125 | 历年真题改编与专项练习 |
| **合计** | **110** | **3,481** | **2,198** | **单选 2,862 · 多选 617 · 填空 2** |

> [!NOTE]
> **关于无官方答案的题目与手工补录**：
> 1. 阶段考试 PDF 与病例分析狂背真题等未附带官方答案的试卷，可使用答题卡顶部的「**批量录答案**」粘贴老师讲评区间的答案串，或单题直接点「录入参考答案」/ 触发 AI 推理。
> 2. 「病理 传染病、损伤的修复 课后巩固」（`paperId 209652`）原平台链接已下架，已依据答题报告截图手工完整补录该卷 10 题并合入 [`data/questions.json`](data/questions.json)。

---

## 配置指南

<details>
<summary>点击展开：配置 DeepSeek AI 解析</summary>

1. 前往 DeepSeek 开放平台注册并创建 API Key。
2. 打开网页/App 首页，点击右上角「设置（齿轮图标）」，找到 **AI 解析（DeepSeek）** 栏目。
3. 填入您的 API Key 并保存（默认使用 `deepseek-chat` 模型，Key 仅存储在本地设备）。
4. 在任意题目详情页点击「AI 解析」即可生成讲解，结果会自动缓存至本地以备离线查阅。

</details>

<details>
<summary>点击展开：配置坚果云 WebDAV 多端同步</summary>

1. 登录坚果云网页版 → 点击右上角账户名进入 **账户信息** → 切换到 **安全选项**。
2. 在「第三方应用管理」中添加应用并生成专属 **应用密码**（请勿直接使用登录密码）。
3. 打开首页「云同步」入口，选择 **坚果云** 预设（默认地址 `https://dav.jianguoyun.com/dav/`）。
4. 填写您的坚果云账号邮箱、刚生成的应用密码与同步目录名（默认 `天天师兄题库`），点击「测试连接并保存」即可开启手机/平板自动合并同步与云端快照。

</details>

---

## 安卓客户端与原生能力

安卓客户端（包名 `com.ttsx.quiz`，`minSdkVersion 21` / `targetSdkVersion 34`）基于原生 `WebView` 构建，**零 Gradle/第三方 SDK 依赖**，安装包仅约 **981 KB**。打包时自动内嵌与本地 `刷题.html` 完全同一份网页与全量 6,931 题数据。

### 浏览器 vs 安卓 APK 能力对比

| 能力 | 浏览器端 | 安卓 APK 内（`AndroidBridge`） |
|---|---|---|
| 做题记录导出 | 触发浏览器文件下载 | 直接写入系统 `下载/天天师兄题库/` 目录并弹出 Toast 提示 |
| 记录导入 | 浏览器文件选择框 | 调用系统原生文件选择器 |
| 外部网络请求（AI / WebDAV） | `file://` 下受限，需用本地服务 | 原生 `HttpURLConnection` 桥接，免 CORS 限制直接联网 |
| 状态栏融合 | — | 自动获取状态栏高度并随浅色/护眼/深色三主题切换系统栏图标色 |
| 剪贴板交互 | 依赖安全上下文 API | 原生 `ClipboardManager` 读写，批量录答案与分享更稳定 |
| 返回键导航 | 浏览器后退 | 逐层关闭弹窗 → 草稿纸 → 抽屉 → 返回首页 → 二次确认退出 |
| 应用内更新与日志 | 在线浏览更新日志与 GitHub Release | 支持检测 `update.json`、GitHub 直连与国内镜像加速下载、SHA-256 校验、通过 `FileProvider` 拉起系统安装器 |

> [!TIP]
> **权限说明**：`AndroidManifest.xml` 仅申请了 `INTERNET`（仅在主动使用 AI 解析、WebDAV 云同步、检查更新或同步云端日志时联网，其余刷题功能 100% 离线）与 `REQUEST_INSTALL_PACKAGES`（用于应用内更新拉起系统安装新版 APK）。

---

## 本地开发、构建与发版

### 环境要求

- **网页打包与数据脚本**：Python 3（仅使用标准库，零额外 `pip` 依赖；若需重新解析原始 PDF，需具备 `parse_pdf.py` 对应的 PDF 解析环境）。
- **安卓 APK 构建**：JDK 8+ 与 Android SDK（需包含 `build-tools/34.0.0` 与 `platforms/android-34`）。脚本会自动从 `ANDROID_HOME`、`ANDROID_SDK_ROOT` 或 Windows 默认路径 `%LOCALAPPDATA%/Android/Sdk` 查找工具链。

> [!IMPORTANT]
> Windows 下的 `aapt2` 与 `d8` 对含中文的工程路径支持不佳，[`mobile/build_apk.py`](mobile/build_apk.py) 与 [`mobile/build.sh`](mobile/build.sh) 会自动将工程复制到系统临时纯英文目录（`%TEMP%/ttsx-build`）完成编译、对齐与签名后再拷回根目录。

### 常用构建命令

```bash
# 1. 将 web/ 模块源码 + data/ + version.json + changelog.json 打包为单文件「刷题.html」
python build_web.py

# 2. 启动本地预览服务器（自动打开 http://127.0.0.1:8088/刷题.html）
python serve.py

# 3. 单独构建安卓 APK（输出到根目录「天天师兄题库.apk」）
python mobile/build_apk.py
# 或在 Git Bash / Linux / macOS 下使用：
bash mobile/build.sh

# 4. 一键构建网页 + APK 并生成 dist/ 发版产物（含 update.json 与 SHA-256）
python release.py 2.2.0 --notes "本次更新说明"

# 5. 构建并调用 GitHub CLI (gh) 自动发布 Release 附件
python release.py 2.2.0 --notes "本次更新说明" --publish
```

<details>
<summary>点击展开：题库数据流水线说明</summary>

如需从原始 PDF 与线上数据重建 [`data/questions.json`](data/questions.json) 与 [`data/tree.json`](data/tree.json)：

```bash
python parse_pdf.py    # 解析阶段考试与冲刺班 PDF
python merge.py        # 合并线上测试 + 手工补录 + PDF 为 data/questions.json 与 tree.json
python build_web.py    # 重新注入数据生成 刷题.html
```

若已有整合后的题库源，也可参考 [`sync_full_bank.py`](sync_full_bank.py) 按预设大类与生理学教学章节序重排并校验 3,316 题 / 109 卷一致性后输出到 [`data/`](data)。

</details>

---

## 项目目录结构与数据说明

<details>
<summary>点击展开：完整项目目录树</summary>

```text
Question-Breaker/
├── 启动网页.bat                # Windows 一键启动本地预览服务脚本
├── version.json                # 当前版本号、GitHub 仓库与镜像配置
├── changelog.json              # 结构化版本更新日志（自动内嵌进网页与 APK）
├── build_web.py                # 零依赖单文件网页构建脚本（输出 刷题.html）
├── serve.py                    # 本地 HTTP 服务脚本（127.0.0.1:8088）
├── release.py                  # 一键构建网页/APK + 生成 dist/ + 发布 GitHub Release
├── parse_pdf.py                # PDF 试卷文本提取与题目解析脚本
├── merge.py                    # 线上题库与 PDF 题库合并脚本
├── sync_full_bank.py           # 全量 3,316 题库同步、排序与完整性校验脚本
├── web/                        # 网页端模块化源码
│   ├── index.html              # HTML 骨架与占位符模板
│   ├── css/                    # base.css / home.css / quiz.css / mobile.css
│   └── js/                     # utils / icons / storage / srs / sync / update / changelog /
│                               # pool / batch-ans / ai / gesture / draft / ui-card / ui-quiz / ui-home / main
├── mobile/                     # 安卓原生壳工程（无 Gradle，纯命令行工具链构建）
│   ├── build_apk.py            # 跨平台 Python APK 构建脚本
│   ├── build.sh                # Bash APK 构建脚本
│   └── app/                    # AndroidManifest.xml、资源文件及 MainActivity.java / ApkFileProvider.java
├── data/                       # 生产环境题库数据
│   ├── questions.json          # 3,481 道结构化题目
│   └── tree.json               # 110 份试卷分类树
└── 更新日志/                    # 按日期维护的详细开发更新日志
```

</details>

<details>
<summary>点击展开：data/questions.json 题目字段结构</summary>

```jsonc
{
  "id": "o208649-1",                 // 唯一题号 ID（o=线上, p=PDF 等来源前缀）
  "cat": "基础强化班-考试",            // 所属大类
  "paper": "生理 绪论、跨膜转运 课后巩固", // 所属试卷名称
  "paperId": 208649,                 // 线上试卷 ID（可选）
  "subject": "生理",                  // 所属科目
  "no": 1,                           // 原卷题号
  "seq": 1,                          // 卷内连续顺序号（1-based）
  "type": "single|multi|fill",       // 题型：单选 / 多选 / 填空
  "case": "患者，男，65岁……",          // 共用病例题干（仅病例题组存在，可选）
  "stem": "题干文本（已清洗水印与 HTML）",
  "options": [{"k": "A", "text": "..."}],
  "answer": ["C"],                   // 标准答案字母数组；无答案题为空 []
  "hasAnswer": true,                 // 是否自带参考答案
  "blanks": ["外", "负反"],           // 填空题逐空答案（仅填空题非空时保留）
  "shared": true,                    // 是否属于共用题干题组（可选）
  "source": "2018N12A",              // 真题年份/来源标注（可选）
  "exp": "解析文本"                   // 内置解析（可选）
}
```

</details>

---

## 版本历史

完整记录可查阅 [`更新日志/`](更新日志/README.md) 或结构化清单 [`changelog.json`](changelog.json)，也可在网页/App 内直接打开「更新日志」时间线查看：

- [**v2.4.0**](https://github.com/gangerw1/Question-Breaker/releases/tag/v2.4.0)（2026-12-04）：新增 **2007–2026 近 20 年 306 真题 3,450 题**（全库扩充至 **6,931 题**）；上线零级双题库（模拟题库 / 历年真题，支持按年份与按章节共享进度）；新增基于 284 个微考点索引的统一 **「题目检索」**（全部/只看真题切换、内联自测、专题连刷、AI 深度精筛，与 AI 解析面板互斥联动）；新增 **「知识点狂背本 · 以题带点」** 与 AI 精讲升级，并全面精简首页首屏布局。
- [**v2.3.1**](https://github.com/gangerw1/Question-Breaker/releases/tag/v2.3.1)（2026-12-02）：冲刺班-文件新增「四套卷 第（一）套」完整 165 题（含 15 组 40 题 A3/A4 病例题组与 20 题 B 型共用选项），全库扩充至 **3,481 题 / 110 卷**。
- [**v2.3.0**](https://github.com/gangerw1/Question-Breaker/releases/tag/v2.3.0)（2026-12-02）：升级艾宾浩斯与错题库多维排序、病例题组聚拢、科目筛选与本轮复测答题卡同步；优化平板端答题卡抽屉居中 10 列布局；深度优化 DeepSeek AI 解析提示词（新增「以题带点复习」模块）、填空题拼接与竖屏渲染。
- [**v2.2.1**](https://github.com/gangerw1/Question-Breaker/releases/tag/v2.2.1)（2026-11-30）：修复更新日志「优化」标签样式冲突。
- [**v2.2.0**](https://github.com/gangerw1/Question-Breaker/releases/tag/v2.2.0)（2026-11-30）：新增应用内「更新日志」时间线弹层、离线内置 + GitHub Releases 同步合并、升级后首次启动提醒与未读红点；发版脚本接入 [`changelog.json`](changelog.json)。
- [**v2.1.1**](https://github.com/gangerw1/Question-Breaker/releases/tag/v2.1.1)（2026-11-30）：按天天师兄 306 讲题风格重写 DeepSeek AI 解析提示词（病例破题链路、错选排雷、因果机制链与「狂背与易混」），请求自动附带科目与试卷上下文并适配手机竖屏排版。
- [**v2.1.0**](https://github.com/gangerw1/Question-Breaker/releases/tag/v2.1.0)（2026-11-30）：题库由 1,319 题扩充至 **3,316 题**；新增 App 内检查更新与镜像加速下载安装、WebDAV 多端云同步与快照、刷题草稿纸画板、背题模式、艾宾浩斯遗忘曲线复习队列、薄弱章节排行、护眼暖纸主题、触觉反馈、单题笔记/错因标签与整卷批量粘贴录答案。
- **v2.0.0**（2026-11-03）：新增首页启动页仪表盘、两级折叠目录、跨章连刷、JSON 记录导入导出、手机端左右滑动翻题，并正式推出轻量安卓离线客户端。
- **v1.0.0**（2026-11-02）：初始版本上线，实现单文件离线刷题网页与基础强化/冲刺班 1,319 题。

---

## 隐私与说明

- 本项目仅作为个人 306 西医综合考研复习辅助工具与前端工程实践。
- **最小化权限**：安卓客户端仅声明 `INTERNET`（仅在主动使用 AI 解析、WebDAV 云同步、检查更新或同步云端日志时联网，其余刷题功能 **100% 离线**）与 `REQUEST_INSTALL_PACKAGES`（仅用于应用内更新拉起系统安装器）。
- **本地优先**：您的全部做题进度、错题档案、个人笔记、DeepSeek API Key 及 WebDAV 同步账号密码均 **仅保存在本地设备**（以及您自己指定的 WebDAV 网盘），项目没有任何第三方统计或中转后端服务器。
- **问题反馈**：使用中如遇问题或有建议，欢迎前往 [GitHub Issues](https://github.com/gangerw1/Question-Breaker/issues) 反馈。
