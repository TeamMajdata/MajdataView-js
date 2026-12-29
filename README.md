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
| 宿主已经拿到数据 | `replay` 接受包含 `playback_record` 的 `ReplayData` 或带单次 ID 的 `OnlinePlayRecord`。相同回放请复用同一个对象。 |
| 宿主提供地址 | `replayUrl` 返回同样的 JSON。 |
| mmfcapi 单次游玩 | `playRecordId` 为 24 位十六进制 ObjectId。`replayApiBase` 默认为 `/api`。 |

不传回放来源时使用自动预览。切换来源会停止当前播放并取消未完成的回放请求。没有上传 IO、数据损坏或版本不受支持时，播放器显示错误并调用 `onReplayError`，避免把无回放的场次显示成全 Perfect。HTTP 错误可通过 `ReplayRequestError.status` 区分，常见的有 400、404 和 500。

自动预览中，普通 Slide、连接 Slide 和 Slide Code 在引导星经过每个箭头时逐个消箭。连接点只参与星星移动。WiFi、地雷和成绩回放仍按 Game 的事件消箭。这项显示调整不改变结算、音效或判定时间。

### 输入与判定

[录制对象](src/core/playbackRecord.ts)统一放在 `playback_record` 下。整局只写一次 `version`，当前固定为 `1`。播放器直接读取原局的判定设置和帧，不接受旧的事件数组或二进制记录。可参考 [Unity 合成局的 SDK 请求片段](test/fixtures/replay/game-playback.json)。

- `settings` 记录判定模式、镜像、旋转、滑轨规则、外键触区映射和实际偏移。随机模式的 `random_maps` 从指定的谱面时点起生效。谱面先镜像再旋转，随机滑轨按起点的位移整体旋转。
- 游戏在载入谱面时用 `spawn_leads` 记录各个非零谱面 HS 对应的入池提前量。同一帧有多次点击时，先释放的对象和后续复用的槽位会影响谁先处理点击。网页按实际提前量重建顺序，未提供时采用游戏默认值。`pool_capacities` 可覆盖 Tap、Hold、Touch、TouchHold 四个池的默认容量。`unfold_slides` 为真时保留未折叠的载入顺序。
- 所有时间均为单精度秒。原局使用全谱的 `&first`，忽略编辑器预览的 `&first_N`。先将 `audio_offset_sec` 和 `&first` 相加，再按游戏顺序向谱面加偏移并减去 `display_offset_sec`。`judge_offset_sec` 已含显示补偿，传感器点击还要扣除 `touch_panel_offset_sec`。音频校正和谱面缓存已经体现在提交值里，网页无需重新分析歌曲。
- `frames` 按判定顺序包含所有更新。`time` 是音乐时钟，允许负值和连续相同读数。`delta` 是游戏实际采用的帧时长。即使没有输入或音乐时钟没动，长按松开计时和滑轨延迟结算仍会使用这帧的 `delta`。
- `records` 按从 0 开始的 `frame_index` 排列，同帧保留提交次序。`input_id` 为 0–32 的触区或 128–135 的外键。`state` 为 0 表示松开，1 表示点击，2 表示仅处于按住状态。重复点击仍逐个判定，每区最后的状态供长按和滑轨使用。
- 回放使用 MajdataPlay 的「亮暗」传感器网格。触区按下时变暗，松开时恢复。录制中的 C 区对应中心两半，两侧同步显示。外键按下时独立显示黄色圆环。
- 判定先检查处理帧的时间窗与同键队列。`input_timestamp_judge` 开启且有 `press_time` 时使用映射后的按下时间。关闭或映射失败时回退到处理帧。按下时刻可以早于或晚于该帧，不能按它重新排序。
- 播放、拖动和倍速只改变显示位置。回放时 `jump.kind = 'combo'` 按结算顺序定位。自动预览独立使用 `autoplayFrameRate`，默认 60 Hz。观看时的流速不改变原局的音符入池顺序。

### 仅凭谱面和输入重算

判定器只接收原谱、难度和本局录制。`onReplayResult` 返回整局的 `dx`、`classic`、`dxScore`、`comboState`、各类音符的 `byType` 统计与 15 档判定明细 `detail`，以及原始帧数 `frames`、输入数 `inputs` 和取时模式 `inputTimestampJudge`。结果独立于播放位置。上传成绩和统计只用于最后核对。

`timing` 提供谱面时间范围 `start`、`end`（秒，包含零点）和逐点误差 `points`。每个点的 `time` 是音符起点的谱面时间（秒），`deltaMs` 是判定所用点击时间减去判定目标时间（毫秒，早为负、晚为正），`band` 是该音符在 `byType` 中的最终判定档位。只记录实际命中的 Tap（含独立判定的星星头）和 Hold 头判。长按覆盖率和松手判定可改变 `band`，不改变头判误差。Touch、TouchHold、Slide 路径、地雷和漏按的头判均不产生点。

`@majdata/majview/replay` 导出 `scoreCategories`、`gradeNames` 和 `summarizeGrades`，可在不加载渲染器的情况下汇总同格式的判定数据。比如 `summarizeGrades(result.detail.tap)` 返回和 `result.byType.tap` 相同的五档数量与 DX 分数。`detail` 中的 `perfect` 对应 Critical Perfect，`tooFast` 在汇总时计入 Miss。

以下命令读取本地谱面和带 `playback_record` 的 JSON，无需 API、音频或成绩 ID。`--level` 是从 0 开始的难度编号。

```sh
pnpm replay:check --chart maidata.txt --level 4 --record record.json --trace local.json
```

在 MajdataPlay 的 Play Mode 测试中设置 `MAJ_EXPORT_PLAYBACK_FIXTURE=1` 并运行 `PlaybackRecordingTests`。保存测试输出中 `PLAYBACK_INPUT` 后的 JSON，将 `PLAYBACK_FUMEN` 后的内容写入 `&inote_5=` 并设 `&first=0`。这个三音符样本在相同 65 帧中分别用按下时间和处理帧判定，DX 分数为 9 和 7。对应的[网页回归测试](test/majview/recordedFrames.test.ts)还覆盖同帧重复点击、空帧与长按计时。

### 整场核对

用单次游玩 ID 读取成绩、输入记录和对应难度的谱面文本。命令不下载音乐和视频。默认服务为 `https://majdata.net/api3/api`，也可用 `--api` 或环境变量 `VITE_MMFC_API_BASE` 指定完整地址。

```sh
pnpm replay:check "$PLAY_ID"
pnpm replay:check "$PLAY_ID" --strict
pnpm replay:check "$PLAY_ID" --api http://localhost:34613/api --trace view.json
pnpm replay:check "$PLAY_ID" --record record.json --reference game.json
```

- `--strict` 要求 `exactScoreMatched`、`detailMatched` 都为 true。两个整数、两种双精度达成率和五类音符的 75 个分档必须逐项相等。缺少分档的旧成绩会显示 `detailMatched: null`。
- 线上与离线调用同一个纯输入重算函数。线上模式在重算后校验难度哈希、成绩和判定分布。`byType` 显示五种音符各自的判定数量和 DX 分数。
- `--record` 接受已保存的同场 `/record` JSON，成绩和谱面仍从服务端获取。`--trace` 新建一份逐音符结果，省略玩家资料、游玩 ID 和原始输入。
- `scoreMatched` 核对单次成绩的 `dxScore`、`comboState` 与两种达成率。达成率容差为 0.00000001 个百分点。`comboState` 表示未全连、FC、FC+、AP 或 AP+。末尾连击、最大连击和 0–14 档判定数量由 View 重算。
- 服务端没有逐音符结算数据。提供独立的 `--reference` 后，`comparison` 才会逐项核对判定、长条头判、结算时间、消箭、连击和 DX 分数。时间容差为 20 微秒，`first` 是第一个不一致的谱面音符下标，从 0 开始。退出码 0 表示所选检查通过，1 表示有差异或编谱警告，2 表示读取或参数错误。
- 参考格式见 [Game 120 Hz 样本](test/fixtures/replay/game-120.json)。该样本使用 [示例的合成输入](example/replay.ts) 和隔离运行的 MajdataPlay C# 判定与计分代码，难度哈希由 MajSimai 3.0.1 对示例谱面计算。`notes` 按编谱顺序排列，每项的 `time` 是结算秒，新导出的 `frameIndex` 为结算帧号，`combo` 和 `dxScore` 是该次结算后的累计值。`slideProgress` 记录每次消箭的秒数和累计隐藏数量。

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
| `@majdata/majview/replay` | resolveReplayChart、ReplayRequestError 和 PlaybackRecord、PlaybackSettings、PlaybackFrame、PlaybackInput、PlaybackRandomMap、OnlinePlayRecord、ReplayData 类型 |
| `@majdata/majview/skin` | preloadSkin、defaultCover、skinDirectory 和 DEFAULT_SKIN_BASE |

- `level` 从 0 开始。提供 `chartText` 时优先使用文本，修改文本热更新谱面和打击音。更改难度或音频地址会重新准备播放。谱面编译后会在空闲时预加载音频，首次出声应由用户点击触发。
- `jump` 采用界面时间（含开头预备拍）或从 1 开始的连击数，`seekTo` 和 `onTime` 使用媒体绝对秒。命令和跳转每次传入不同的 `key`。完整契约见 [MajViewProps](src/MajView.tsx)。
- 编辑器可传 `showControls={false}`、`showTimeline`、`timelineHost`、`settingsHost`、`command`、`rate`、`onTextError` 等。换掉整个工程时可用 React key 重建实例。
- 传 `showJudgementText={false}` 可仅隐藏 PERFECT 等判定文字、BREAK 分数及 Slide/WiFi 完成箭头，不影响音符和其他命中特效。
- 默认使用中文和原生倍速选择框。通过 `MajViewHost.Provider` 提供可选的 translate、SpeedMenu、log、error，见 [host.ts](src/host.ts)。Portal 仍使用这个上下文。
- 默认沿用 MajViewSettingsV2 和旧设置迁移。可传独立的 `settingsKey`，或传 false 禁用持久化。切换皮肤目录或设置键会重建播放器。同页多个实例仅为需要接管系统媒体控件的实例开启 `mediaSession`（默认开启），也只给一个实例开启全局快捷键。调试用的 `?perf=1` 会写全局诊断对象。

## 维护

Game 的普通 Slide、连段和 Slide Code 在编谱时生成箭头、引导星轨迹和判定区。WiFi 保留预制件的变换。判定字、击中动画、按压光环和烟花按 Game 动画曲线采样，在运行时按谱面时间插值。录制和判定参照 MajdataPlay `4d4d4e34c`，单局接口参照 mmfcapi `37fa789`。单次成绩详情使用顶层 `id` 和 `hasRecord`，回放响应包含 `play_record_id` 和 `playback_record`。

以下命令从本地 MajdataPlay 重新生成数据，日常构建无需 Unity 或生成依赖。换用其他目录时替换 `../MajdataPlay/Assets`。第一条命令也可用 `MAJDATAPLAY_SLIDES` 指定预制件目录。

```sh
pnpm majview:paths ../MajdataPlay/Assets/Prefabs/Game/Slides
node scripts/gen-majview-effects.mjs ../MajdataPlay/Assets
# 仅重打图集时需要 sharp 0.35.6，可通过 NODE_PATH 指向单独安装它的 node_modules
node scripts/gen-majview-effect-skin.mjs ../MajdataPlay/Assets
```

指定第二个参数可从本地 MajdataPlay 皮肤目录重打音符和判定图集，例如 `node scripts/gen-majview-effect-skin.mjs ../MajdataPlay/Assets ~/Documents/default`。该目录包含 `TapSkins`、`HoldSkins`、`SlideOKSkins` 等子目录。外圈优先使用 `outline.png`，缺少时使用 `outline2.png`。击中特效仍取自第一个参数指定的 Game 资源。脚本按需生成多页无损 WebP，保留原有背景、音效和字体。运行时只需部署打包后的 `skin/`，修改源图后需重新打包。

核对 `src/core/generated/{paths,slideTables,effects}.json` 和 `skin/atlas*` 后一起提交。部署更新时也要同步整个 `skin/` 目录，包含新增的判定与绝赞滑条音效。旧自定义皮肤缺少判定字时使用文字兜底。

解析器移植自 MajSimai 3.0.1。日常测试不需要 .NET。重新录制参考数据时使用 .NET 10 SDK 运行 `pnpm simai:golden`，并检查 [测试样本](test/fixtures/simai/README.md) 的变化。
