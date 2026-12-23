# MajdataView-js

在浏览器中预览 Simai 谱面。React 19 管理控件和生命周期，PixiJS 绘制判定盘，Web Audio 调度音乐和打击音。引擎、播放器和默认皮肤提取自 [MajdataNet 的 485b846](https://github.com/TeamMajdata/MajdataNet/tree/485b846)，保留原项目的 [LICENSE](LICENSE)。

## 独立运行

使用 Node.js 22.12+ 和 pnpm 10，在仓库根目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm test
pnpm build
pnpm preview
```

`pnpm dev` 启动示例。示例使用本地短音效和 8 个音符，支持播放、拖动、倍速、设置和连击跳转。`pnpm build` 检查类型并在 `example/dist` 构建示例。组件本身按源码导出，无需先构建示例。

## 作为 Git 子模块使用

在宿主的空目录位置执行 `git submodule add <仓库地址> packages/majview`。把 `packages/majview` 加入宿主的 `pnpm-workspace.yaml` 的 `packages` 列表，在宿主的 dependencies 中声明 `"@majdata/majview": "workspace:*"`，再运行 `pnpm install`。提交子模块指针和根锁文件。其他开发者及 CI 应先执行 `git submodule update --init --recursive` 再安装依赖。

- 宿主提供 React 和 React DOM 19。源码包含 JS、TSX、JSON 和模块 Worker，可用 Vite 7 编译。TypeScript 开启 `allowJs`、`resolveJsonModule`、`jsx: react-jsx` 和 `moduleResolution: bundler`。
- 在宿主 `src/index.css` 的 Tailwind 4 导入后加入 `@source "../packages/majview/src";`，相对路径按实际文件位置调整。组件内部会导入专用 CSS 和连击字体。
- 将 `skin/` 原样提供给开发服务器和生产站点，默认 URL 是 `/majview/skin/`。自定义子路径或 CDN 使用 `skinBase`，跨域的图片和音频需要允许浏览器读取。播放器父容器应有明确高度。
- 推荐在页面入口使用 `lazy(() => import('@majdata/majview'))`。只需要解析器、预取或默认封面时使用下方独立入口，避免加载渲染器。

```tsx
import MajView from '@majdata/majview'
import { defaultCover } from '@majdata/majview/skin'

export function Preview() {
  return (
    <div style={{ height: 540 }}>
      <MajView
        chartUrl="/song/maidata.txt"
        trackUrl="/song/track.mp3"
        cover={defaultCover()}
        title="Preview"
        level={0}
        gestures
        shortcuts
      />
    </div>
  )
}
```

## 接口约定

| 入口 | 内容 |
| --- | --- |
| `@majdata/majview` | 默认或具名导出 MajView，另有 MajViewProps、ChartMark、MarkRange、MajViewHost 等 |
| `@majdata/majview/simai` | readMaidata、parseChart、compileChart |
| `@majdata/majview/chart-cache` | loadChartText，和播放器共享最近 8 份谱面请求，取消单个调用不会中断其他调用 |
| `@majdata/majview/skin` | preloadSkin、defaultCover、skinDirectory 和 DEFAULT_SKIN_BASE |

- `level` 从 0 开始。提供 `chartText` 时优先使用文本，修改文本热更新谱面和打击音。更改难度或音频地址会重新准备播放。谱面编译后会在空闲时预加载音频，首次出声应由用户点击触发。
- `jump` 采用界面时间（含开头预备拍）或从 1 开始的连击数，`seekTo` 和 `onTime` 使用媒体绝对秒。命令和跳转每次传入不同的 `key`。完整契约见 [MajViewProps](src/MajView.tsx)。
- 编辑器可传 `showControls={false}`、`showTimeline`、`timelineHost`、`settingsHost`、`command`、`rate`、`onTextError` 等。换掉整个工程时可用 React key 重建实例。
- 默认使用中文和原生倍速选择框。通过 `MajViewHost.Provider` 提供可选的 translate、SpeedMenu、log、error，见 [host.ts](src/host.ts)。Portal 仍使用这个上下文。
- 默认沿用 MajViewSettingsV2 和旧设置迁移。可传独立的 `settingsKey`，或传 false 禁用持久化。切换皮肤目录或设置键会重建播放器。同页多个实例仅为需要接管系统媒体控件的实例开启 `mediaSession`（默认开启），也只给一个实例开启全局快捷键。调试用的 `?perf=1` 会写全局诊断对象。

## 维护

`pnpm majview:paths` 从工作目录同级 MajdataPlay 读取滑条预制件。可显式传入 `Assets/Prefabs/Game/Slides` 的路径或设置 `MAJDATAPLAY_SLIDES`。新增形状名跟在目录参数之后。输出 `src/core/generated/paths.json` 随库提交。

解析器移植自 MajSimai 3.0.1。日常测试不需要 .NET。重新录制参考数据时使用 .NET 10 SDK 运行 `pnpm simai:golden`，并检查 [测试样本](test/fixtures/simai/README.md) 的变化。
