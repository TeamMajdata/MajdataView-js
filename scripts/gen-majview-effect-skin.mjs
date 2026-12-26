#!/usr/bin/env node
// Pack the additional Game judgment sprites from the local MajdataPlay checkout.
//   node scripts/gen-majview-effect-skin.mjs ../MajdataPlay/Assets
// Only this optional maintenance script needs sharp (tested with 0.35.6).
// It can be installed outside this workspace and resolved via NODE_PATH.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const sharp = createRequire(import.meta.url)('sharp');
const skin = fileURLToPath(new URL('../skin/', import.meta.url));
const assets = resolve(process.argv[2] ?? '../MajdataPlay/Assets');
const source = join(assets, 'StreamingAssets/Skins/default');
const atlasPath = join(skin, 'atlas.json');
const atlas = JSON.parse(readFileSync(atlasPath, 'utf8'));
const page = atlas.sprites.judge_text_perfect?.[0] ?? atlas.pages;
const images = [];
const aliases = [];

async function include(directory, match, names = {}) {
  for (const file of readdirSync(directory).sort()) {
    if (!file.endsWith('.png')) continue;
    const name = basename(file, '.png');
    if (!match.test(name)) continue;
    const key = names[name] ?? name;
    const { data, info: { width, height } } = await sharp(join(directory, file))
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    // The default hold and hold_on textures currently match. Keep the two
    // skin keys independent so a future skin can supply distinct states.
    delete atlas.sprites[key];
    const duplicate = images.find((item) => item.width === width && item.height === height && data.equals(item.data));
    if (duplicate) {
      aliases.push([key, duplicate.key]);
      continue;
    }
    // Keep the full dimensions and exact centre even for the asymmetric SlideOK images.
    let l = width, t = height, r = 0, b = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!data[(y * width + x) * 4 + 3]) continue;
        l = Math.min(l, x);
        t = Math.min(t, y);
        r = Math.max(r, x + 1);
        b = Math.max(b, y + 1);
      }
    }
    if (r <= l || b <= t) throw Error('Empty sprite: ' + file);
    images.push({ key, data, width, height, l, t, w: r - l, h: b - t });
  }
}

await include(join(source, 'JudgeTextSkins'), /^judge_text_(?:perfect|great|good|miss|break_\d+(?:_shine)?)$/);
await include(join(source, 'SlideOKSkins'), /^(?:just|miss|toofast)_(?:str|curv|wifi)_/);
await include(join(source, 'HoldSkins'), /^hold(?:_(?:break|each))?(?:_on)?$|^hold_(?:off|ex)$/);
await include(join(source, 'TouchHoldSkins'), /^touchhold_(?:break_)?(?:[0-3]|border|off)$/);
await include(join(assets, 'Sprites'), /^Circle$/, { Circle: 'feedback_circle' });
await include(join(assets, 'Sprites/Game/EffectSprites'), /^(?:Hex|Star)(?:_Green|_Pink)?$/, {
  Hex: 'hex', Hex_Green: 'hex_good', Hex_Pink: 'hex_great',
  Star: 'stareffect', Star_Green: 'stareffect_good', Star_Pink: 'stareffect_great',
});

// First-fit rows, a transparent one-pixel margin on each side, just like the base atlas.
const width = 2048;
let height = 0;
const rows = [];
for (const item of images.sort((a, b) => b.h - a.h)) {
  const { w, h, key, l, t } = item;
  let row = rows.find((r) => r.x + w + 1 <= width);
  if (!row) {
    row = { x: 1, y: height + 1 };
    rows.push(row);
    height += h + 2;
  }
  if (w + 2 > width || height > 2048) throw Error('The effect sprites exceed one page');
  atlas.sprites[key] = [page, row.x, row.y, w, h, item.width, item.height, l, t];
  row.x += w + 2;
}
const pixels = Buffer.alloc(width * height * 4);
for (const [key, original] of aliases) atlas.sprites[key] = atlas.sprites[original];
for (const { key, data, width: srcWidth, w, h, l, t } of images) {
  const [, x, y] = atlas.sprites[key];
  for (let j = 0; j < h; j++) {
    const offset = ((t + j) * srcWidth + l) * 4;
    data.copy(pixels, ((y + j) * width + x) * 4, offset, offset + w * 4);
  }
}
atlas.pages = Math.max(atlas.pages, page + 1);
await sharp(pixels, { raw: { width, height, channels: 4 } })
  .webp({ lossless: true }).toFile(join(skin, 'atlas-' + page + '.webp'));
writeFileSync(atlasPath, JSON.stringify(atlas) + '\n');
console.log(`Packed ${images.length} Game sprites and ${aliases.length} aliases in atlas-${page}.webp (${width}x${height})`);
