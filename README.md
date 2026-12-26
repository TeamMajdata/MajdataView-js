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

`pnpm dev` 启动示例。示例使用本地短音效和 12 个音符。切换到「输入回放」可查看早按、漏按、长条、烟花、直线和 WiFi。展开「载入在线回放」可按单次游玩 ID 加载自己的回放。`pnpm build` 检查类型并在 `example/dist` 构建示例。组件本身按源码导出，无需先构建示例。

点击「逐帧检查音符动画」或打开 `/?frames=1`，可以在 60 到 240 Hz 下前后单步查看同区 Touch、TouchHold 松开和回按、SlideCode 外环换轨与多段折返、短连接、WiFi 和外键同押。帧号以音乐起点为零。TouchHold 使用合成输入，其他谱例使用自动预览。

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

## 播放回放

如果页面已经有这次游玩的谱面、难度和音频，给现有 `MajView` 传 `playRecordId` 即可。播放器请求 `GET /api/maiscore/{scoreId}/record`，并校验响应的 `play_record_id` 与请求的单次成绩 ID 一致。部署在 MajdataNet 反向代理后时加上 `replayApiBase="/api3/api"`。示例页可用 `VITE_MMFC_API_BASE` 配置同一个前缀。

**使用单次游玩的 ID。** 可以用成绩提交返回的 `play_record_id`、最近游玩或单次成绩详情的 `id`，或从最佳成绩的 `modifications` 中选取 `hasRecord: true` 的一项并使用其 `play_record_id`。最佳成绩的不同指标可能来自不同场次，不能把最佳成绩 ID 直接传给回放接口。单次成绩的 `hasRecord` 为 false 时，`resolveReplayChart` 会提前报告 404。

只有游玩 ID 时，可用独立入口 `resolveReplayChart` 先查询成绩详情和谱面信息，用 `levelHash` 匹配 `levelHashes` 中的难度，再把返回值作为组件属性。它支持 `AbortSignal`，示例页的[完整用法](example/Demo.tsx)包含取消请求和错误处理。

```tsx
import MajView from '@majdata/majview'
import { resolveReplayChart } from '@majdata/majview/replay'

export async function preparePlay(playRecordId: string, signal: AbortSignal) {
  const props = await resolveReplayChart(playRecordId, { apiBase: '/api3/api', signal })
  return <MajView {...props} gestures shortcuts showTimeline />
}
```

| 回放来源（从高到低） | 参数 |
| --- | --- |
| 宿主已经拿到数据 | `replay` 接受 `OnlinePlayRecord`、事件数组、含 `records` 的对象或每条 6 字节的毫秒格式 `Uint8Array` / `ArrayBuffer`。相同回放请复用同一个对象。 |
| 宿主提供地址 | `replayUrl` 返回上述 JSON，或以 `application/octet-stream` 返回 6 字节毫秒格式。 |
| mmfcapi 单次游玩 | `playRecordId` 为 24 位十六进制 ObjectId。`replayApiBase` 默认为 `/api`。 |

不传回放来源时使用自动预览。切换来源会停止当前播放并取消未完成的回放请求。没有上传 IO、数据损坏或版本不受支持时，播放器显示错误并调用 `onReplayError`，避免把无回放的场次显示成全 Perfect。HTTP 错误可通过 `ReplayRequestError.status` 区分，常见的有 400、404 和 500。

### 输入与判定

- 按 MajdataPlay `IORecorder` v1 解释事件。音乐开始为零，预备时间可为负。mmfcapi 当前的 6 字节记录返回 `timestampMs`，旧版 11 字节记录返回 `timestampTicks`（每秒 10,000,000 tick）。View 按 JSON 字段名换算，也支持早期以 ticks 返回的 6 字节记录。`X-Record-Size` 只表示存储格式。缺少单位标记且被服务端按毫秒读取的历史数据无法自动纠正。
- `state` 为 1 表示按下，为 0 表示松开。蓝色标记显示 33 个触区（A、B、合并的 C、D、E），黄色标记显示 8 个外键（128–135）。同一时刻允许松开后重新按下。功能键不判音符。
- 播放、暂停、拖动、倍速和跳转共用媒体时钟。回放时 `jump.kind = 'combo'` 按第几个结算的音符定位，漏按后显示的连击数会重置。Answer 跟随谱面，判定音、长条持续音和消箭跟随输入。
- 默认按事件时间判定，长条按连续按压区间估计覆盖率。Tap 可以使用同一时刻的第二次按下，Slide 只检查此时最终的触区状态。
- 未传回放时，自动预览默认按 Game 的 60 Hz 更新顺序结算。可传 `autoplayFrameRate={120}` 对照其他帧率。Tap、Star、Touch 从目标前约 16.67 ms 开始检查自动判定，Slide 消完箭后保留终点引导星至下一次更新。谱面时间、音频节拍和编辑器刻度保持原值。
- 已知 Game 更新频率时可传 `replayFrameRate={120}`，或在示例页切换「判定采样」。支持 1 到 1000 Hz，包含 59.94 等小数。以音乐起点为第 0 帧，按 Game 顺序采样输入、处理长条宽容期、消箭和延迟结算。切换采样复用原输入和当前播放位置，不改变倍速。
- 回放只含输入。播放器使用桌面默认 Modern 判定、未镜像、无额外判定偏移、外键与触区分开计算。原机帧时序、自动音频校准、旋转和其他玩家设置未一并上传，指定更新频率时也可能与原成绩有差异。

### 整场核对

用单次游玩 ID 读取成绩、输入记录和对应难度的谱面文本。命令不下载音乐和视频。默认服务为 `https://majdata.net/api3/api`，也可用 `--api` 或环境变量 `VITE_MMFC_API_BASE` 指定完整地址。

```sh
pnpm replay:check "$PLAY_ID"
pnpm replay:check "$PLAY_ID" --api http://localhost:34613/api --fps 120 --trace view.json
pnpm replay:check "$PLAY_ID" --fps 120 --record record.json --reference game.json
```

- `--record` 接受已保存的同场 `/record` JSON，成绩和谱面仍从服务端获取。`--trace` 新建一份逐音符结果，省略玩家资料、游玩 ID 和原始输入。
- `scoreMatched` 核对单次成绩的 `dxScore`、`comboState` 与两种达成率。达成率容差为 0.00000001 个百分点。`comboState` 表示未全连、FC、FC+、AP 或 AP+。末尾连击、最大连击和 0–14 档判定数量由 View 重算。
- 服务端没有逐音符结算数据。提供独立的 `--reference` 后，`comparison` 才会逐项核对判定、长条头判、结算时间、消箭、连击和 DX 分数。时间容差为 20 微秒，`first` 是第一个不一致的谱面音符下标，从 0 开始。退出码 0 表示所选检查通过，1 表示有差异或编谱警告，2 表示读取或参数错误。
- 参考格式见 [Game 120 Hz 样本](test/fixtures/replay/game-120.json)。该样本使用 [示例的合成输入](example/replay.ts) 和隔离运行的 MajdataPlay C# 判定与计分代码，难度哈希为测试占位值。`notes` 按编谱顺序排列，每项的 `time` 是结算秒，`combo` 和 `dxScore` 是该次结算后的累计值。`slideProgress` 记录每次消箭的秒数和累计隐藏数量。

### 离线逐帧回归

运行 `pnpm exec vitest run test/majview/replayGameFrames.test.ts` 可重放[固定合成谱](test/fixtures/replay/game-suite.json)。这份测试不依赖服务器或音乐文件。它使用 Unity 6000.3.17f1 中 MajdataPlay `72f365c26` 的 PlayMode `GameplayRig` 实测值，覆盖 120 Hz 下的 11,732 帧、408 个音符和 1,454 条输入。

- `inputs` 按顺序存放毫秒、输入区和状态。Game 按歌曲时间接收点击，每帧读取最终按住状态。测试使用桌面默认 Modern 判定和 7.5 流速。
- `results` 按实际结算顺序记录帧号、种类、键位或触区和等级，长条另含头判帧和头判等级。折叠滑轨的一次多份结算按份数展开。
- `counters` 记录变化帧、已判数、连击、最大连击、累计 DX 分，以及按面板精度放大的 FiNALE 和 DELUXE 达成率。累计 DX 分等于已判数乘以 3 加上 Game 记录的负扣分。
- `slides` 按轨道记录变化帧、已消箭头数和可见箭头数。结束时已消数记为 `-1`。淡入末帧的提前接触可能让一部分箭头重新可见，WiFi 的末两根则在分支完成后的下一帧消失。

开头为 Slide Code 且首个 `K` 终点后紧接时长时，Game 只使用该终点之前的路径，移动时长取整条音符的总时长。例如 `1Q9K3[8:1]-7[4:1]` 在 3 号键结束，`1Q9K3-7[8:1]` 沿连接路径到达 7 号键。播放器沿用这一规则。

## 接口约定

| 入口 | 内容 |
| --- | --- |
| `@majdata/majview` | 默认或具名导出 MajView，另有 MajViewProps、ChartMark、MarkRange、MajViewHost 等 |
| `@majdata/majview/simai` | readMaidata、parseChart、compileChart |
| `@majdata/majview/chart-cache` | loadChartText，和播放器共享最近 8 份谱面请求，取消单个调用不会中断其他调用 |
| `@majdata/majview/replay` | resolveReplayChart、ReplayRequestError 和 GameIORecord、OnlinePlayRecord、ReplayData 类型 |
| `@majdata/majview/skin` | preloadSkin、defaultCover、skinDirectory 和 DEFAULT_SKIN_BASE |

- `level` 从 0 开始。提供 `chartText` 时优先使用文本，修改文本热更新谱面和打击音。更改难度或音频地址会重新准备播放。谱面编译后会在空闲时预加载音频，首次出声应由用户点击触发。
- `jump` 采用界面时间（含开头预备拍）或从 1 开始的连击数，`seekTo` 和 `onTime` 使用媒体绝对秒。命令和跳转每次传入不同的 `key`。完整契约见 [MajViewProps](src/MajView.tsx)。
- 编辑器可传 `showControls={false}`、`showTimeline`、`timelineHost`、`settingsHost`、`command`、`rate`、`onTextError` 等。换掉整个工程时可用 React key 重建实例。
- 默认使用中文和原生倍速选择框。通过 `MajViewHost.Provider` 提供可选的 translate、SpeedMenu、log、error，见 [host.ts](src/host.ts)。Portal 仍使用这个上下文。
- 默认沿用 MajViewSettingsV2 和旧设置迁移。可传独立的 `settingsKey`，或传 false 禁用持久化。切换皮肤目录或设置键会重建播放器。同页多个实例仅为需要接管系统媒体控件的实例开启 `mediaSession`（默认开启），也只给一个实例开启全局快捷键。调试用的 `?perf=1` 会写全局诊断对象。

## 维护

Game 的普通 Slide、连段和 Slide Code 在编谱时生成箭头、引导星轨迹和判定区。WiFi 保留预制件的变换。判定字、击中动画、按压光环和烟花按 Game 动画曲线采样，在运行时按谱面时间插值。参考版本为 MajdataPlay `72f365c26` 的 Game 与默认皮肤、`f64c41217` 的 IORecorder，以及 mmfcapi `ee57bd1`。单次成绩详情使用顶层 `id` 和 `hasRecord`，回放响应包含 `play_record_id` 和 `records`。

以下命令从本地 MajdataPlay 重新生成数据，日常构建无需 Unity 或生成依赖。换用其他目录时替换 `../MajdataPlay/Assets`。第一条命令也可用 `MAJDATAPLAY_SLIDES` 指定预制件目录。

```sh
pnpm majview:paths ../MajdataPlay/Assets/Prefabs/Game/Slides
node scripts/gen-majview-effects.mjs ../MajdataPlay/Assets
# 仅重打图集时需要 sharp 0.35.6，可通过 NODE_PATH 指向单独安装它的 node_modules
node scripts/gen-majview-effect-skin.mjs ../MajdataPlay/Assets
```

核对 `src/core/generated/{paths,slideTables,effects}.json` 和 `skin/atlas*` 后一起提交。部署更新时也要同步整个 `skin/` 目录，包含新增的判定与绝赞滑条音效。旧自定义皮肤缺少判定字时使用文字兜底。

解析器移植自 MajSimai 3.0.1。日常测试不需要 .NET。重新录制参考数据时使用 .NET 10 SDK 运行 `pnpm simai:golden`，并检查 [测试样本](test/fixtures/simai/README.md) 的变化。
