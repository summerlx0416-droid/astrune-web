<div align="center">

<a href="https://asavingtoken.com/">
  <img src="docs/readme/hero-banner.jpg" alt="星弦 · Astrune — 音频转曲谱与双轨校对工作台" width="100%" />
</a>

<h1>星弦 · Astrune</h1>

<p><strong>拾音成星，落弦为谱 —— 纯浏览器本机运行的音频转曲谱、双轨校对与多乐器制谱工作台</strong></p>

<p>
  <a href="https://asavingtoken.com/"><strong>在线打开工作台</strong></a> ·
  <a href="https://asavingtoken.com/guides.html">操作指南与实例</a> ·
  <a href="https://asavingtoken.com/en/guides.html">English Guides</a> ·
  <a href="#核心工作流与界面预览">界面预览</a> ·
  <a href="#纯端侧技术架构">技术架构</a> ·
  <a href="#本地开发与构建">本地构建</a>
</p>

</div>

---

## 项目简介

**星弦（Astrune）** 面向音乐爱好者、器乐初学者与游戏琴玩家，解决「听到喜欢的旋律找不到现成谱、人工扒谱门槛高、自动转谱错音与八度跳变多、不同乐器需要重复制谱」的实际痛点。

整个工作台在浏览器本机完成运算：**无需安装客户端，音频与视频文件不上传服务器**。从导入 `MP3 / WAV / MIDI` 或从 `MP4` 视频中提取伴奏开始，框选波形片段即可在端侧自动提取音高与时值；随后通过可视化音符卷帘对照原曲录音修正错音，并将同一份校订音符直接排布为 **游戏 21 键 / 15 键跟练谱**、**钢琴高低音双谱表** 与 **古筝 21 弦五声简谱**，支持电脑与手机在线跟播练琴及多格式导出。

---

## 核心工作流与界面预览

### 一、桌面端制谱与校订闭环

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <a href="docs/readme/01-waveform-transcribe.jpg">
        <img src="docs/readme/01-waveform-transcribe.jpg" alt="铜尺波形选段与端侧自动扒谱" width="100%" />
      </a>
      <p><strong>01 · 铜尺波形选段与端侧自动扒谱</strong><br />导入本机音频后可视化试听并拖动黄铜手柄框选片段（单次最长 600 秒，支持立体声中置人声聚焦），一键在浏览器内提取音高与节奏，自动保留原始扒谱快照以便回退对照。</p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/readme/02-noteroll-proofread.jpg">
        <img src="docs/readme/02-noteroll-proofread.jpg" alt="音符卷帘双轨对比校对" width="100%" />
      </a>
      <p><strong>02 · 音符卷帘双轨对比校对</strong><br />针对自动转谱常见的八度跳变与细碎错音，打开音符卷帘即可边听原曲录音、边对照模拟音色逐颗调整音高、起止时间与声部，保存独立校订副本。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/readme/03-game-lyre-console.jpg">
        <img src="docs/readme/03-game-lyre-console.jpg" alt="游戏 21 键与 15 键跟练谱" width="100%" />
      </a>
      <p><strong>03 · 游戏 21 键 / 15 键可视化跟练谱</strong><br />适配《原神》（风物之诗琴 / 镜花之琴 21 键）与《光·遇》（15 键），自动计算最佳移调与就近折八度，提供三排虚拟琴盘发声亮键提示与键盘实时试弹。</p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/readme/04-piano-grand-staff.jpg">
        <img src="docs/readme/04-piano-grand-staff.jpg" alt="钢琴高低音双谱表与多格式导出" width="100%" />
      </a>
      <p><strong>04 · 钢琴高低音双谱表与多格式导出</strong><br />本地实时排版标准高低音五线谱，支持点按任意小节定位试听、`0.5×–1.25×` 倍速与节拍器跟练，可导出 <code>192 kbps MP3</code>、<code>MIDI</code>、<code>MusicXML</code>、<code>SVG</code> 谱包及高清打印 <code>PDF</code>。</p>
    </td>
  </tr>
</table>

### 二、移动端随身看谱、练琴与视频提音

<table width="100%">
  <tr>
    <td width="33.3%" valign="top" align="center">
      <a href="docs/readme/05-mobile-lyre.jpg">
        <img src="docs/readme/05-mobile-lyre.jpg" alt="手机端 21 键虚拟琴盘跟练" width="100%" />
      </a>
      <p align="left"><strong>随身跟播练琴</strong><br />手机浏览器免装即用，底部五格导航一键切换校对与三类演奏谱面。</p>
    </td>
    <td width="33.3%" valign="top" align="center">
      <a href="docs/readme/06-mobile-guzheng.jpg">
        <img src="docs/readme/06-mobile-guzheng.jpg" alt="手机端古筝五声简谱谱面" width="100%" />
      </a>
      <p align="left"><strong>古筝 21 弦五声简谱</strong><br />自动核对调式音阶并生成带宣纸水印的古筝简谱与拨弦模拟试听。</p>
    </td>
    <td width="33.3%" valign="top" align="center">
      <a href="docs/readme/07-mobile-tools.jpg">
        <img src="docs/readme/07-mobile-tools.jpg" alt="手机端 MP4 转 MP3 与本地工程管理" width="100%" />
      </a>
      <p align="left"><strong>MP4 转 MP3 与多语工作区</strong><br />内置本地视频提音工具、多工程管理备份及中 / 英 / 西三语界面切换。</p>
    </td>
  </tr>
</table>

---

## 功能与输入输出规格

| 维度 | 支持范围与说明 |
| :--- | :--- |
| **输入媒体** | 本机 `MP3`、`WAV`、`FLAC` 等常见音频（单文件上限 `128 MiB` / `600 秒`，单次选段转录最长 `600 秒`）、标准 `MIDI (.mid)`，以及通过内置 **MP4 转 MP3** 工具从本地视频提取音频 |
| **音符校订** | 保留原始转录只读基线；支持创建可编辑校订副本，在音符卷帘中逐音修改音高（`MIDI 0–127`）、起止时值、力度、声部与批量升降八度，支持撤销 / 重做与原曲对照 |
| **目标谱面** | **游戏谱**（原神风物之诗琴 21 键、镜花之琴 21 键、光·遇 15 键）、**钢琴谱**（高低音双谱表，可调分界音）、**古筝谱**（21 弦五声音阶简谱与拨弦草稿） |
| **导出与备份** | `192 kbps` 立体声试听 `MP3 (.mp3)`、标准 `MIDI (.mid)`、`MusicXML (.musicxml)`（可导入 MuseScore / Dorico / Sibelius）、完整 `SVG` 矢量谱包（`.zip`）、浏览器排版打印 / 另存 `PDF`、全量工程备份包（`.zip`） |
| **隐私与存储** | `serverProcessing: false`、`serverStorage: false`；音频解码、AI 转谱、排谱与存储均在本地浏览器 `IndexedDB` 完成，无需注册登录 |
| **界面语言** | 简体中文、English、Español |

---

## 纯端侧技术架构

星弦采用**零后端算力依赖**的纯前端架构，生产环境仅需提供静态文件与正确的 `WASM / JS` MIME 头即可完整运行：

- **应用视图与交互层**：基于 `React 19`、`TypeScript 5.9` 与 `Vite 7` 构建，桌面端采用侧栏工作台布局，移动端配备自适应顶栏、五格底栏与抽屉工具箱。
- **端侧多音高音频转录**：通过 `ONNX Runtime Web` 在浏览器本地运行 `Basic Pitch` 多音高识别模型，无需上传音频即可提取音符起止时间与音高序列。
- **双轨音频与合成演奏引擎**：基于 `Web Audio API` 实现高精度波形片段解码试听、原曲与合成器模拟音色（游戏竖琴 / 钢琴 / 古筝拨弦）同步回放、`0.5×–1.25×` 变速跟练及节拍器调度。
- **多谱面自动适配与专业排版**：集成 `Verovio`（WebAssembly 五线谱雕刻引擎）生成高精度矢量双谱表；配合自研乐器音域映射模块，将同一份校订音符实时重排为 21 键/15 键游戏配键谱与 21 弦古筝五声简谱。
- **本地视频提音与离线工程库**：内置 `LAME.js` 完成浏览器端 `MP4 → MP3` 音轨提取编码；使用 `IndexedDB` 持久化多工程快照，并通过 `fflate` 实现谱包与工程备份包的本地 `.zip` 封装。

---

## 仓库目录结构

```text
astrune-web/
├── src/                        # 跨端共享核心模块：音频处理、音符模型、移调配键、简谱/五线谱转换、存储与多语言
├── desktop/                    # 共享类型契约定义
├── web/
│   ├── src/                    # 浏览器工作台界面、音符卷帘编辑器、虚拟琴盘与端侧推理/排版运行时（local/）
│   ├── content/                # 静态操作指南、教学 MIDI 实例与真人吉他转录评估样例
│   ├── scripts/build-content.mjs # 静态指南页、多语言站点地图（sitemap）与公开样例构建脚本
│   └── server/static-entry.mjs # 可选的轻量 Node 静态文件服务与 /api/health 本地模式自检入口
├── docs/readme/                # 仓库文档展示截图与横幅素材
└── ASSETS.md                   # 字体、端侧运行时组件、视觉素材与公开音频样例的来源及许可证清单
```

---

## 本地开发与构建

### 环境要求

- **Node.js** `24 LTS` 及随附 `npm`（依赖统一安装在仓库根目录，无需进入 `web/` 单独安装）

### 启动开发服务器

```sh
npm ci --ignore-scripts
npm run dev
```

启动后在浏览器访问 `http://127.0.0.1:5180`。

### 类型检查、测试与生产构建

```sh
# TypeScript 严格类型检查
npm run typecheck

# 运行自动化单元与集成测试套件
npx vitest run

# 生成生产环境静态站点（输出至 web/dist/）并启动本地预览（http://127.0.0.1:5181）
npm run build
npm run preview
```

### 静态部署自检（可选）

`web/dist/` 可直接托管于任意支持 HTTPS 与 `application/wasm` 的静态主机或 CDN。若使用内置 Node 静态入口验证：

```sh
node web/server/static-entry.mjs --root ./web/dist --port 18080 --public-origin http://127.0.0.1:18080 --trusted-proxy false
```

访问 `http://127.0.0.1:18080/api/health` 返回 `{"ok":true,"mode":"static-local","serverProcessing":false,"serverStorage":false}` 即表示纯本机静态工作台就绪。

---

## 素材来源与权利说明

项目中使用的自托管开源字体（`SIL Open Font License 1.1`）、浏览器端转录与排版运行时（`Basic Pitch`、`ONNX Runtime Web`、`Verovio`、`LAME.js`、`Three.js`）以及公开评估音频样例（如 `CC BY 4.0` 许可的 GuitarSet 片段）的完整出处与许可证归档见 **[ASSETS.md](ASSETS.md)**。

随仓附带的第三方开源组件与字体各自遵循其原始许可证；星弦（Astrune）自身品牌视觉、谱纸水印设计与业务代码保留所有权利。

- **项目维护**：[@summerlx0416-droid](https://github.com/summerlx0416-droid) · [@ancixah (SUMMERlx)](https://github.com/ancixah)

