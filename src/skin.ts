/** 允许传入绝对路径、相对路径或 CDN 目录。 */
export const DEFAULT_SKIN_BASE = '/majview/skin/';

export function skinDirectory(base = DEFAULT_SKIN_BASE) {
  return base.endsWith('/') ? base : base + '/';
}

export function defaultCover(base?: string) {
  return skinDirectory(base) + 'Default_Background.png';
}

// 仅保留最近的预取。切换目录或发生错误后允许再次请求。
let pending: { base: string; request: Promise<void> } | undefined;

export function preloadSkin(skinBase?: string): Promise<void> {
  const base = new URL(skinDirectory(skinBase), document.baseURI).href;
  if (pending?.base === base) return pending.request;
  const request = loadPages(base).catch(() => {
    if (pending?.request === request) pending = undefined;
    // 预取失败不影响渲染器正常加载。
  });
  pending = { base, request };
  return request;
}

async function loadPages(base: string) {
  const response = await fetch(new URL('atlas.json', base));
  if (!response.ok) throw new Error('Could not preload the note skin');
  const { pages } = await response.json();
  await Promise.all(Array.from({ length: pages }, (_, i) => new Promise<void>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve();
    image.onerror = reject;
    image.src = new URL(`atlas-${i}.webp`, base).href;
  })));
}
