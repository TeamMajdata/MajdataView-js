import { join } from 'node:path';

// The ring meshes skip the transparent centre. Bound each half of a 96 px
// strip, including one neighbouring pixel for linear filtering. Clip the
// padding to the strip itself so adjacent quads never blend twice.
function ringRects({ data, info }, [, x, y, w, h, ow, , left, top]) {
  const rects = [];
  const split = Math.floor(ow / 2) - left;
  for (let row = 0; row < h; row += 96) {
    const end = Math.min(h, row + 96);
    for (const [start, stop] of [[0, split], [split, w]]) {
      let l = stop, r = start, t = end, b = row;
      for (let v = Math.max(0, row - 1); v < Math.min(h, end + 1); v++) {
        const offset = ((y + v) * info.width + x) * 4;
        for (let u = start; u < stop; u++) {
          if (!data[offset + u * 4 + 3]) continue;
          l = Math.min(l, u - 1);
          r = Math.max(r, u + 2);
          t = Math.min(t, v - 1);
          b = Math.max(b, v + 2);
        }
      }
      if (l < r) rects.push([
        left + Math.max(start, l), top + Math.max(row, t),
        left + Math.min(stop, r), top + Math.min(end, b),
      ]);
    }
  }
  return rects;
}

/** Refresh the board outline in place and give the star guide its own mesh. */
export async function packNoteRings(sharp, skin, source, atlas) {
  const pageFile = (i) => join(skin, 'atlas-' + i + '.webp');
  const read = (file) => sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const [page, x, y, , , w, h] = atlas.sprites.outline;
  const outline = await read(join(source, 'outline.png'));
  if (outline.info.width !== w || outline.info.height !== h) throw Error('Unexpected outline dimensions');

  // The old 976 px trim sits at the right edge. Keep all other frames at
  // their existing coordinates, with a one-pixel gutter on each side.
  for (const [name, [i, sx, sy, sw, sh]] of Object.entries(atlas.sprites)) {
    if (name === 'outline' || i !== page) continue;
    if (sx < x + w + 2 && x < sx + sw + 2 && sy < y + h + 2 && y < sy + sh + 2) {
      throw Error('Outline would overlap ' + name);
    }
  }
  const sheet = await read(pageFile(page));
  const width = Math.max(sheet.info.width, x + w + 1);
  const height = Math.max(sheet.info.height, y + h + 1);
  if (width > 2048 || height > 2048) throw Error('The outline exceeds one page');
  const data = Buffer.alloc(width * height * 4);
  for (const [image, dx, dy] of [[sheet, 0, 0], [outline, x, y]]) {
    const stride = image.info.width * 4;
    for (let j = 0; j < image.info.height; j++) {
      image.data.copy(data, ((dy + j) * width + dx) * 4, j * stride, (j + 1) * stride);
    }
  }
  const frame = [page, x, y, w, h, w, h, 0, 0];
  const star = atlas.sprites.starline;
  const starRects = ringRects(await read(pageFile(star[0])), star);
  const raw = { width, height, channels: 4 };
  // Preserve RGB even in transparent pixels of unrelated frames on this page.
  await sharp(data, { raw }).webp({ lossless: true, exact: true }).toFile(pageFile(page));
  atlas.sprites.outline = frame;
  atlas.rings.outline = ringRects({ data, info: raw }, frame);
  atlas.rings.starline = starRects;
}
