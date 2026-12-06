# 素材与授权

- **原生矢量图与装饰标志**：竖琴导出徽标（`web/src/assets/export-v1/`）、星弦五音天际线、星盘封印徽标与导航线描标本均为项目原生 SVG 设计。
- **植物图谱标本 v1**（`web/src/assets/botanical-v1/`）：用于分类工作台纸背压花与引导装饰的植物版画风插图（`seed-notes.webp`、`leaf-game.webp`、`bud-piano.webp`、`root-guzheng.webp`、`sprout-start.webp`、`leaf-corner.webp`），仅作界面视觉装饰，不构成植物学测量图谱。
- **星弦谱纸与专属水印 v3**（`web/src/assets/watermark-v3/`）：包含星弦乐谱水印模板（`astrune-score-watermark-v3.svg`）与暖白宣纸云纹谱底（`xuan-cloud-paper-v1.webp`），随附生成说明（`paper-generation-prompt.txt`）及内嵌字体的 SIL OFL 1.1 许可文件。
- **自托管开源字体**（`web/src/assets/fonts/`）：IM Fell English、Inter、Cormorant Garamond 及水印所用 Noto Serif SC 均按 SIL Open Font License 1.1 自托管交付，对应许可文本随素材目录保留。
- **本地转录、编码与排版运行时**：浏览器端运行依赖的许可、第三方声明与上游重建说明随 `web/src/local/` 保存，涵盖 Basic Pitch 与 ONNX Runtime Web（音频转录）、LAME.js（MP3 编码）、Verovio 与 Liberation 字体（五线谱排版），以及随 `web/src/assets/vendor/three/` 交付的 Three.js（MIT 许可）。部署时须完整保留这些授权与归档。
- **天文星系影像**（`web/src/assets/galaxy-v1/`）：M81 全红外影像：NASA/JPL-Caltech，[原图](https://www.spitzer.caltech.edu/image/ssc2019-15b-full-infrared-view-of-the-m81-galaxy)。车轮星系影像：NASA/JPL-Caltech/P. N. Appleton (SSC/Caltech)，[原图](https://www.spitzer.caltech.edu/image/sig06-005-cartwheel-galaxy-makes-waves)。按 [Spitzer 图像使用政策](https://www.spitzer.caltech.edu/page/image-use-policy) 保留署名，不暗示机构背书。
- **公开音频与评估样例**：八音、任务演示及简谱教学中的合成片段按原随附说明使用。真人吉他录音来自 GuitarSet，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用；原出处、作者署名与片段变更说明随 `web/content/complex-case/` 提供。
