import { readReplayJson, replayApiRoot, ReplayRequestError } from './core/replay';
import { defaultCover } from './skin';
import type { MajViewProps } from './MajView';

export { ReplayRequestError };
export type { GameIORecord, OnlinePlayRecord, ReplayData } from './core/replay';

interface ReplayChartOptions {
  apiBase?: string;
  skinBase?: string;
  signal?: AbortSignal;
}

/**
 * Resolve an individual play to player props without importing the renderer.
 * The score carries a level hash, not the zero-based index used by MajView.
 * MajView will fetch the recording when these props are mounted.
 */
export async function resolveReplayChart(
  playRecordId: string,
  { apiBase, skinBase, signal }: ReplayChartOptions = {},
): Promise<MajViewProps> {
  const base = replayApiRoot(playRecordId, apiBase);
  const result = await fetch(`${base}/maiscore/by-id/${playRecordId}`, { signal });
  if (!result.ok) throw new ReplayRequestError(result.status);
  const score = await readReplayJson(result);
  signal?.throwIfAborted();
  if (typeof score?.playRecordId !== 'string' || score.playRecordId.toLowerCase() !== playRecordId.toLowerCase()) {
    throw Error('请从最佳成绩的 modifications 中选择一次游玩的 playRecordId');
  }
  if (!score.chartId || !score.levelHash) throw Error('成绩缺少谱面或难度信息');

  const response = await fetch(`${base}/maichart/${encodeURIComponent(score.chartId)}/info`, { signal });
  if (!response.ok) throw Error(`回放谱面加载失败 (${response.status})`);
  const { metadata, resources, levelHashes } = await readReplayJson(response);
  signal?.throwIfAborted();
  const level = Array.isArray(levelHashes) ? levelHashes.indexOf(score.levelHash) : -1;
  if (level < 0) throw Error('当前谱面没有与本次游玩匹配的难度');
  if (typeof metadata?.title !== 'string') throw Error('回放缺少谱面信息');
  if (!resources?.maidata?.url || !resources.track?.url) throw Error('回放缺少谱面或音频文件');
  return {
    playRecordId,
    replayApiBase: base,
    skinBase,
    level,
    title: metadata.title,
    artist: metadata.artist,
    chartUrl: resources.maidata.url,
    trackUrl: resources.track.url,
    videoUrl: resources.video?.url,
    cover: resources.coverArt?.url ?? resources.thumbnail?.url ?? defaultCover(skinBase),
  };
}
