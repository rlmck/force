// Portland stone, shared by the island (portland3d.js) and the climb's close-up rock (world3d.js):
// beds, streaks, patina and lichen from world position, so the two match where they meet.
import * as THREE from './vendor/three.module.min.js';

// During a climb the island's rock round the route is cut away (the climb draws its own, finer
// rock there): a box in the climb's frame, shared by every rock material.
export const CLIP = { m: { value: new THREE.Matrix4() }, box: { value: new THREE.Vector4(0, 0, 0, 0) } };

// map: the top-down colour; toWorld: for a mesh in the climb's frame, the matrix into the island's,
// so its beds line up with the island's own; bump: fine relief in the lighting, for close up.
export function rockMaterial({ map = null, vertexColors = false, toWorld = null, bump = 0 } = {}) {
  const mat = new THREE.MeshStandardMaterial({ map, vertexColors, roughness: 0.93, metalness: 0 });
  const toW = { value: toWorld || new THREE.Matrix4() };
  mat.customProgramCacheKey = () => (map ? 'rock-photo' : 'rock');
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uClipM = CLIP.m;
    sh.uniforms.uClipBox = CLIP.box;
    sh.uniforms.uToWorld = toW;
    sh.uniforms.uBump = { value: bump };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying vec3 vWNorm; uniform mat4 uToWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nmat4 toW = uToWorld * modelMatrix; vWPos = (toW * vec4(transformed, 1.0)).xyz; vWNorm = normalize(mat3(toW) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos; varying vec3 vWNorm; uniform mat4 uClipM; uniform vec4 uClipBox; uniform float uBump;
        float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vn(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y); }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if (uClipBox.x > 0.0) { vec3 lp = (uClipM * vec4(vWPos, 1.0)).xyz;
          if (abs(lp.x) < uClipBox.x && lp.y > uClipBox.y && lp.y < uClipBox.z && lp.z > -40.0 && lp.z < uClipBox.w) discard; }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        // vertical faces get bedding and vertical streaks from world position, since the
        // colour texture is a top-down bake and stretches down a wall
        // (with a photo under it, only the near-vertical gets made-up stone: the photo is the truth)
        float wall = 1.0 - smoothstep(${map ? '0.3, 0.6' : '0.35, 0.7'}, vWNorm.y);
        vec2 fp = vec2(vWPos.x + vWPos.z * 0.7, vWPos.y);
        // Portland stone beds: layers 0.6 to 2 m thick, each its own shade, with a dark seam between
        float wob = vn(fp * vec2(0.06, 0.0)) * 1.6 + vn(fp * vec2(0.4, 0.0)) * 0.25;
        float ly = (vWPos.y + wob) / (1.1 + 0.9 * vn(vec2(fp.x * 0.01, 2.0)));
        float layer = floor(ly), f = fract(ly);
        float tone = h21(vec2(layer, 3.7));
        float seam = 1.0 - smoothstep(0.0, 0.07, f) * smoothstep(1.0, 0.93, f);
        // rain streaks of grey weathering down the face, and blotchy patina
        float streak = smoothstep(0.35, 0.75, vn(vec2(fp.x * 0.45, fp.y * 0.03 + vn(fp * 0.15) * 0.6)));
        float blotch = vn(fp * 0.35) * 0.6 + vn(fp * 1.1) * 0.4;
        float grain = vn(fp * 2.5) * 0.5 + vn(fp * 9.0) * 0.5;
        // each bed its own colour, as on the West Cliffs: mostly pale grey, some ochre and buff,
        // the odd dark grey band; blended a little within the bed so it isn't flat paint
        vec3 pale = vec3(0.80, 0.79, 0.75), ochre = vec3(0.80, 0.64, 0.42), dark = vec3(0.44, 0.44, 0.43);
        vec3 bedC = tone < 0.5 ? pale : tone < 0.8 ? ochre : dark;
        bedC = mix(bedC, pale, 0.25 * vn(fp * vec2(0.08, 0.6) + layer));
        vec3 stone = bedC * (0.86 + 0.18 * grain);
        stone *= (1.0 - 0.16 * seam * smoothstep(0.3, 0.7, vn(fp * vec2(0.25, 1.0)))) * (0.7 + 0.5 * blotch);
        stone = mix(stone, vec3(0.30, 0.31, 0.31), streak * 0.7);
        stone = mix(stone, vec3(0.78, 0.55, 0.26), smoothstep(0.82, 0.95, vn(fp * 1.3 + 7.0)) * 0.35); // lichen
        diffuseColor.rgb = mix(diffuseColor.rgb, stone, wall * 0.9);
        // relief for the lighting: the lip of each bed, and pocketed, grainy stone
        float relief = smoothstep(0.0, 0.2, f) * smoothstep(1.0, 0.8, f) * 0.04 + (vn(fp * 3.0) * 0.6 + vn(fp * 11.0) * 0.3 + vn(fp * 31.0) * 0.1) * 0.035;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (uBump > 0.0) {
          // bump from the relief's screen-space slope (as three's bump map does), faded with distance
          float k = uBump * wall * (1.0 - smoothstep(15.0, 45.0, length(vViewPosition)));
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1);
          vec3 grad = sign(det) * (dFdx(relief) * k * r1 + dFdy(relief) * k * r2);
          normal = normalize(abs(det) * normal - grad);
        }`);
  };
  return mat;
}
