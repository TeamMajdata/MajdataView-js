import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { defaultCover, preloadSkin, skinDirectory } from '../../src/skin';
import { channels } from '../../src/core/timeline.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('ships the default background, font, every atlas page and every scheduled sound', () => {
  const skin = join(import.meta.dirname, '../../skin');
  const { pages } = JSON.parse(readFileSync(join(skin, 'atlas.json'), 'utf8'));
  const files = [
    'Default_Background.png', 'Jua-Combo.woff2',
    ...Array.from({ length: pages }, (_, i) => `atlas-${i}.webp`),
    ...Object.keys(channels).map(name => name + '.mp3'),
  ];
  for (const file of files) expect(existsSync(join(skin, file)), file).toBe(true);
});

it('shares preloads by skin directory and retries failed requests', async () => {
  const request = vi.fn().mockResolvedValueOnce(new Response('', { status: 503 }))
    .mockImplementation(async () => Response.json({ pages: 1 }));
  const urls: string[] = [];
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('Image', class {
    onload?: () => void;
    set src(url: string) { urls.push(url); this.onload?.(); }
  });
  expect(defaultCover()).toBe('/majview/skin/Default_Background.png');
  expect(defaultCover('skins/night')).toBe('skins/night/Default_Background.png');
  expect(skinDirectory('/assets/')).toBe('/assets/');
  await preloadSkin('/retry');
  await Promise.all([preloadSkin('/retry'), preloadSkin('/retry/')]);
  await preloadSkin('https://example.org/day');
  expect(request).toHaveBeenCalledTimes(3);
  expect(urls).toEqual([new URL('/retry/atlas-0.webp', document.baseURI).href, 'https://example.org/day/atlas-0.webp']);
});
