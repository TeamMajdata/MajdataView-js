import {
  Mesh, MeshGeometry, Shader, compileHighShaderGlProgram, compileHighShaderGpuProgram,
  localUniformBit, localUniformBitGl, roundPixelsBit, roundPixelsBitGl,
} from 'pixi.js';

// A unit quad can be reused for any trimmed sprite, including each cap of a
// sliced Hold. Keep the untrimmed UVs separate from the packed atlas UVs.
export function createSpriteMesh(texture, gl, gpu, uniforms) {
  const geometry = new MeshGeometry();
  const shader = new Shader({
    glProgram: compileHighShaderGlProgram({ name: gl.name, bits: [localUniformBitGl, roundPixelsBitGl, gl] }),
    gpuProgram: compileHighShaderGpuProgram({ name: gpu.name, bits: [localUniformBit, roundPixelsBit, gpu] }),
    resources: {
      uTexture: texture.source, uSampler: texture.source.style,
      noteUniforms: {
        uAtlas: { type: 'vec4<f32>', value: new Float32Array(4) },
        uLocal: { type: 'vec4<f32>', value: new Float32Array(4) },
        ...uniforms,
      },
    },
  });
  const mesh = new Mesh({ geometry, shader, texture, visible: false });
  mesh.once('destroyed', () => {
    shader.destroy();
    geometry.destroy();
  });
  return mesh;
}

export function setSpriteFrame(mesh, texture, x, y, rotation = 0, sx = 1, sy = 1) {
  const { frame, orig, source } = texture;
  const trim = texture.trim ?? orig;
  const resources = mesh.shader.resources;
  if (mesh.frameTexture !== texture) {
    mesh.frameTexture = texture;
    mesh.texture = texture;
    resources.uTexture = source;
    resources.uSampler = source.style;
    const { uAtlas, uLocal } = resources.noteUniforms.uniforms;
    uAtlas[0] = frame.x / source.width;
    uAtlas[1] = frame.y / source.height;
    uAtlas[2] = frame.width / source.width;
    uAtlas[3] = frame.height / source.height;
    uLocal[0] = trim.x / orig.width;
    uLocal[1] = trim.y / orig.height;
    uLocal[2] = trim.width / orig.width;
    uLocal[3] = trim.height / orig.height;
    mesh.pivot.set((orig.width / 2 - trim.x) / trim.width, (orig.height / 2 - trim.y) / trim.height);
  }
  mesh.position.set(x, y);
  mesh.scale.set(trim.width * sx, trim.height * sy);
  mesh.rotation = rotation;
  mesh.visible = true;
  resources.noteUniforms.update();
}

// Shader texture samples in Pixi are premultiplied. Multiplying the grey
// offset by alpha preserves the transparent edges without an additive pass.
const gl = {
  name: 'note-shine',
  fragment: {
    header: `
      uniform sampler2D uTexture;
      uniform vec4 uAtlas;
      uniform vec2 uTone;
    `,
    main: `
      vec4 texel = texture(uTexture, uAtlas.xy + vUV * uAtlas.zw);
      outColor = vec4(texel.rgb * uTone.x + vec3(texel.a * uTone.y), texel.a);
    `,
  },
};
const gpu = {
  name: 'note-shine',
  fragment: {
    header: `
      struct NoteUniforms { uAtlas: vec4<f32>, uLocal: vec4<f32>, uTone: vec2<f32> }
      @group(2) @binding(0) var uTexture: texture_2d<f32>;
      @group(2) @binding(1) var uSampler: sampler;
      @group(2) @binding(2) var<uniform> noteUniforms: NoteUniforms;
    `,
    main: `
      let atlas = noteUniforms.uAtlas;
      let tone = noteUniforms.uTone;
      let texel = textureSample(uTexture, uSampler, atlas.xy + vUV * atlas.zw);
      outColor = vec4<f32>(texel.rgb * tone.x + vec3<f32>(texel.a * tone.y), texel.a);
    `,
  },
};

export function createShineMesh(texture) {
  return createSpriteMesh(texture, gl, gpu, {
    uTone: { type: 'vec2<f32>', value: new Float32Array(2) },
  });
}
