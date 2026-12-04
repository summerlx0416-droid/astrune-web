# 星弦 · Astrune 网页版

这份源码用于继续维护星弦的浏览器工作台。用户导入的音频、转录、校订和导出主要在浏览器内完成。项目保存在当前浏览器，清除站点数据前应先导出项目包。

## 本地开发

使用 Node.js 24 LTS 和随附的 npm。从本目录运行：

```sh
npm ci --ignore-scripts
npm run dev
```

访问 [http://127.0.0.1:5180](http://127.0.0.1:5180)。依赖安装在根目录；不需要在 `web` 里另装依赖。将 `web` 和根目录的 `src`、`desktop` 一起保留，后者的两个文件提供共享类型。

## 构建与预览

```sh
npm run typecheck
npm run build
npm run preview
```

构建输出到 `web/dist/`；可在 [http://127.0.0.1:5181](http://127.0.0.1:5181) 预览。转录模型、MP3 编码器、乐谱渲染器及其授权文件已随源码提供，不需要向旧站下载。首次使用相关功能会由页面从当前站点加载运行文件。

## 代码入口

- `web/src/`：工作台、界面和浏览器本机运算。
- `src/`：音频、音符、乐谱、存储和多语言等共享代码。
- `web/content/`、`web/scripts/build-content.mjs`：指南、案例、sitemap 和静态页面构建。
- `web/server/static-entry.mjs`：可选 Node 静态服务，生产环境不需要桌面应用或音频处理服务器。

## 部署验收

将 `web/dist/` 放在新主机的域名根路径。主机须支持 HTTPS、正确的 JavaScript 与 WASM 内容类型、页面资源缓存更新。静态服务原样验证可运行：

```powershell
node web/server/static-entry.mjs --root (Resolve-Path 'web/dist').Path --port 18080 --public-origin http://127.0.0.1:18080 --trusted-proxy false
```

Linux/macOS 可把上面的路径参数改为 `"$PWD/web/dist"`。访问 `http://127.0.0.1:18080/api/health`，应返回 `mode: static-local`、`serverProcessing: false` 和 `serverStorage: false`。在实际浏览器用随包教学样例分别验收导入、校订、MIDI 导出及项目包保存。正式上线前，建议设为访问受限的预览站。

如换域名，先搜索 `asavingtoken.com` 并更新域名、规范网址、分享信息、sitemap 及联系入口；如续接原域名，域名、主机和站长平台权限由各自后台单独邀请。交接包没有账号和验证文件。只有获得授权并确实要生成新的 IndexNow 验证文件时，才用接手者的新值设置 `ASTRUNE_INDEXNOW_KEY`；默认不生成。

发布时仅同步构建输出，不公开源码目录。保留上一份可运行的部署产物以便回退，并让已打开旧页面仍能取得它所需的指纹资源。

第三方组件、字体和公开示例的来源见 [素材与授权](ASSETS.md)。随附第三方许可不代表项目本身开源或转让权利。
