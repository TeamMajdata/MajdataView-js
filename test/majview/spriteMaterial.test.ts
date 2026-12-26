import { afterEach, expect, it, vi } from 'vitest';
import { Rectangle, Texture, TextureSource } from 'pixi.js';
import { createShineMesh, setSpriteFrame } from '../../src/core/spriteMaterial.js';

afterEach(() => vi.restoreAllMocks());

it('shares programs and geometry across break arrows while keeping local uniforms and atlas frames separate', () => {
  // Use Pixi's actual geometry, shader and disposal paths without a WebGL context.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const source = new TextureSource({ width: 1024, height: 512 });
  const trimmed = new Texture({
    source,
    frame: new Rectangle(128, 32, 64, 48),
    orig: new Rectangle(0, 0, 100, 80),
    trim: new Rectangle(8, 12, 64, 48),
  });
  const first = createShineMesh(trimmed);
  const second = createShineMesh(Texture.WHITE);
  const { geometry } = first;
  const dispose = vi.spyOn(geometry, 'destroy');
  const program = first.shader!.glProgram;
  expect(second.geometry).toBe(geometry);
  expect(second.shader!.glProgram).toBe(program);
  expect(second.shader!.gpuProgram).toBe(first.shader!.gpuProgram);
  expect(second.shader!.resources.noteUniforms).not.toBe(first.shader!.resources.noteUniforms);
  setSpriteFrame(first, trimmed, 2, 3, 0, 2, 3);
  expect(first.scale.x).toBe(128);
  expect(first.scale.y).toBe(144);
  expect(first.pivot.x).toBe((50 - 8) / 64);
  expect(first.pivot.y).toBe((40 - 12) / 48);
  setSpriteFrame(second, Texture.WHITE, 1, 1);
  first.destroy();
  expect(dispose).not.toHaveBeenCalled();
  expect(program.vertex).toBeTruthy();
  setSpriteFrame(second, trimmed, 1, 1);
  expect(second.shader!.resources.uTexture).toBe(source);
  setSpriteFrame(second, Texture.WHITE, 1, 1);
  expect(second.pivot.x).toBe(0.5);
  expect(second.shader!.resources.uTexture).toBe(Texture.WHITE.source);
  second.destroy();
  expect(dispose).toHaveBeenCalledOnce();
  const next = createShineMesh(trimmed);
  expect(next.geometry).not.toBe(geometry);
  expect(next.shader!.glProgram).not.toBe(program);
  next.destroy();
  trimmed.destroy(true);
});
