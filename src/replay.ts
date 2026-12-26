import { lookupReplay, ReplayRequestError } from './core/replay';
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
  const { base, level, metadata, resources } = await lookupReplay(playRecordId, apiBase, signal);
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
