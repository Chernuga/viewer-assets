// Pure face/vertex generation for plain JSON block models. It receives model
// entries already loaded by the main thread (models are shared by reference
// and serialized once per worker message), plus neighbour flags. Materials,
// Texture objects and Three.js render objects stay on the main thread.
import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';

const workerBuckets = new Map();
const _qc0 = new THREE.Vector3(), _qc1 = new THREE.Vector3(), _qc2 = new THREE.Vector3(), _qc3 = new THREE.Vector3();
const _qn = new THREE.Vector3();
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);
function translucencyKeepsInternalFaces(id) {
  const b = id.replace('minecraft:', '');
  return b === 'ice' || b === 'blue_ice' || b === 'frosted_ice' || b === 'slime_block' || b === 'honey_block' || b === 'tinted_glass';
}
function isCutoutBlock(id) {
  return /(^|_)leaves$/.test(id.replace('minecraft:', ''));
}

const FACE_DEFS = {
  east:  { normal: [ 1, 0, 0], corners: (f, t) => [[t[0], f[1], f[2]], [t[0], t[1], f[2]], [t[0], t[1], t[2]], [t[0], f[1], t[2]]] },
  west:  { normal: [-1, 0, 0], corners: (f, t) => [[f[0], f[1], t[2]], [f[0], t[1], t[2]], [f[0], t[1], f[2]], [f[0], f[1], f[2]]] },
  up:    { normal: [ 0, 1, 0], corners: (f, t) => [[f[0], t[1], t[2]], [t[0], t[1], t[2]], [t[0], t[1], f[2]], [f[0], t[1], f[2]]] },
  down:  { normal: [ 0,-1, 0], corners: (f, t) => [[f[0], f[1], f[2]], [t[0], f[1], f[2]], [t[0], f[1], t[2]], [f[0], f[1], t[2]]] },
  south: { normal: [ 0, 0, 1], corners: (f, t) => [[t[0], f[1], t[2]], [t[0], t[1], t[2]], [f[0], t[1], t[2]], [f[0], f[1], t[2]]] },
  north: { normal: [ 0, 0,-1], corners: (f, t) => [[f[0], f[1], f[2]], [f[0], t[1], f[2]], [t[0], t[1], f[2]], [t[0], f[1], f[2]]] }
};
const FACE_NAMES = Object.keys(FACE_DEFS);
const FACE_DIRS = {
  east: [1, 0, 0], west: [-1, 0, 0], up: [0, 1, 0],
  down: [0, -1, 0], south: [0, 0, 1], north: [0, 0, -1],
};


function resolveTexture(ref, textures) {
  const valueOf = (value) => {
    while (value && typeof value === 'object') value = value.sprite ?? value.texture ?? null;
    return value;
  };
  let current = valueOf(ref), depth = 10;
  while (typeof current === 'string' && current.startsWith('#') && depth-- > 0) {
    current = valueOf(textures[current.substring(1)]);
  }
  return typeof current === 'string' ? current : 'block/missing';
}

function getDefaultUV(face, from, to) {
  const [x1, y1, z1] = from;
  const [x2, y2, z2] = to;
  switch (face) {
    case 'north': return [16 - x2, 16 - y2, 16 - x1, 16 - y1];
    case 'south': return [x1, 16 - y2, x2, 16 - y1];
    case 'west':  return [z1, 16 - y2, z2, 16 - y1];
    case 'east':  return [16 - z2, 16 - y2, 16 - z1, 16 - y1];
    case 'up':    return [x1, 16 - z2, x2, 16 - z1];
    case 'down':  return [x1, z1, x2, z2];
    default:     return [0, 0, 16, 16];
  }
}


function pushQuad(bucket, c0, c1, c2, c3, n, uvs, blockKey) {
  const worldU = c0.distanceTo(c1), worldV = c0.distanceTo(c3);
  const uvU = Math.hypot(uvs[1][0] - uvs[0][0], uvs[1][1] - uvs[0][1]);
  const uvV = Math.hypot(uvs[3][0] - uvs[0][0], uvs[3][1] - uvs[0][1]);
  const faceScale = [
    worldU > 1e-5 ? uvU / worldU : 1,
    worldV > 1e-5 ? uvV / worldV : 1,
  ];

  // World-space tangent/bitangent for this face from its UV axes. The vertex
  // shader uses them to turn the day-cycle light into a 2D texture-space
  // direction, so the bevel follows the sun without any per-fragment transform.
  const e1x = c1.x - c0.x, e1y = c1.y - c0.y, e1z = c1.z - c0.z;
  const e2x = c3.x - c0.x, e2y = c3.y - c0.y, e2z = c3.z - c0.z;
  const du1x = uvs[1][0] - uvs[0][0], du1y = uvs[1][1] - uvs[0][1];
  const du2x = uvs[3][0] - uvs[0][0], du2y = uvs[3][1] - uvs[0][1];
  const det = du1x * du2y - du1y * du2x;
  let tx = 1, ty = 0, tz = 0, bx = 0, by = 1, bz = 0;
  if (Math.abs(det) > 1e-8) {
    const inv = 1 / det;
    tx = (e1x * du2y - e2x * du1y) * inv;
    ty = (e1y * du2y - e2y * du1y) * inv;
    tz = (e1z * du2y - e2z * du1y) * inv;
    bx = (e2x * du1x - e1x * du2x) * inv;
    by = (e2y * du1x - e1y * du2x) * inv;
    bz = (e2z * du1x - e1z * du2x) * inv;
    const tl = Math.hypot(tx, ty, tz) || 1;
    const bl = Math.hypot(bx, by, bz) || 1;
    tx /= tl; ty /= tl; tz /= tl;
    bx /= bl; by /= bl; bz /= bl;
  }

  bucket.faces.push({
    corners: [
      [c0.x, c0.y, c0.z], [c1.x, c1.y, c1.z],
      [c2.x, c2.y, c2.z], [c3.x, c3.y, c3.z],
    ],
    normal: [n.x, n.y, n.z],
    uvs: [
      [uvs[0][0], uvs[0][1]], [uvs[1][0], uvs[1][1]],
      [uvs[2][0], uvs[2][1]], [uvs[3][0], uvs[3][1]],
    ],
    blockKey,
    faceScale,
    tangent: [tx, ty, tz],
    bitangent: [bx, by, bz],
    removed: false,
  });
}


function isFullCubeElement(el) {
  return !el.rotation &&
    el.from[0] === 0 && el.from[1] === 0 && el.from[2] === 0 &&
    el.to[0] === 16 && el.to[1] === 16 && el.to[2] === 16 &&
    el.faces && el.faces.up && el.faces.down &&
    el.faces.north && el.faces.south && el.faces.east && el.faces.west;
}

function isFlatElement(el) {
  return el.from[0] === el.to[0] || el.from[1] === el.to[1] || el.from[2] === el.to[2];
}


const UVLOCK_BASIS = {
  north: { u: [-1, 0, 0], v: [0, 1, 0], n: [0, 0, -1] },
  south: { u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1] },
  east: { u: [0, 0, -1], v: [0, 1, 0], n: [1, 0, 0] },
  west: { u: [0, 0, 1], v: [0, 1, 0], n: [-1, 0, 0] },
  up: { u: [1, 0, 0], v: [0, 0, -1], n: [0, 1, 0] },
  down: { u: [1, 0, 0], v: [0, 0, 1], n: [0, -1, 0] },
};

function uvFaceFromNormal(n) {
  const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
  if (ax >= ay && ax >= az) return n.x >= 0 ? 'east' : 'west';
  if (ay >= ax && ay >= az) return n.y >= 0 ? 'up' : 'down';
  return n.z >= 0 ? 'south' : 'north';
}

/* Vanilla FaceBakery uv-lock: map the face basis through the block rotation,
 * invert it about (0.5, 0.5), and express the result in the source face's
 * basis. This is not a single rotation angle for every face. */
function applyUvLock(quadUVs, faceName, q) {
  const source = UVLOCK_BASIS[faceName];
  if (!source) return quadUVs;
  // BlockMath.VANILLA_UV_TRANSFORM_LOCAL_TO_GLOBAL
  const localToGlobal = {
    south: new THREE.Quaternion(),
    east: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2),
    west: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2),
    north: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI),
    up: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2),
    down: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2),
  }[faceName];
  if (!localToGlobal) return quadUVs;
  const faceAction = q.clone().multiply(localToGlobal);
  const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(faceAction);
  const targetName = uvFaceFromNormal(normal);
  const targetLocal = {
    south: new THREE.Quaternion(),
    east: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2),
    west: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2),
    north: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI),
    up: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2),
    down: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2),
  }[targetName];
  if (!targetLocal) return quadUVs;
  // FaceBakery: uvTransform is the inverse face transformation.
  const inv = targetLocal.invert().multiply(faceAction).invert();
  return quadUVs.map(([u, v]) => {
    const p = new THREE.Vector3(u - 0.5, (1 - v) - 0.5, 0).applyQuaternion(inv);
    return [p.x + 0.5, 1 - (p.y + 0.5)];
  });
}


function collectElementFaces(el, modelTextures, blockId, q, offset, skipFaces, translucent, blockKey, uvLock = false, rotX = 0, rotY = 0, facing = null, bucketMap = workerBuckets) {
  const from = el.from;
  const to = el.to;
  const f = [from[0] / 16, from[1] / 16, from[2] / 16];
  const t = [to[0] / 16, to[1] / 16, to[2] / 16];

  const flat = isFlatElement(el);

  let elQuat = null, elOrigin = null;
  if (el.rotation) {
    elOrigin = new THREE.Vector3(el.rotation.origin[0] / 16, el.rotation.origin[1] / 16, el.rotation.origin[2] / 16);
    const axis = el.rotation.axis;
    const angle = THREE.MathUtils.degToRad(el.rotation.angle || 0);
    elQuat = new THREE.Quaternion().setFromAxisAngle(
      axis === 'x' ? AXIS_X : axis === 'y' ? AXIS_Y : AXIS_Z, angle);
  }

  for (const faceName of FACE_NAMES) {
    if (!el.faces || !el.faces[faceName]) continue;
    if (skipFaces && skipFaces.has(faceName)) continue;

    const face = el.faces[faceName];
    const texPath = resolveTexture(face.texture, modelTextures);
    const tintIndex = face.tintindex === undefined ? -1 : face.tintindex;
    const bucketKey = `${texPath}|${tintIndex}|${translucent ? 'T' : 'O'}|${flat ? 'D' : 'S'}`;
    let bucket = bucketMap.get(bucketKey);
    if (!bucket) {
      bucket = { texPath, tintIndex, translucent, flat, noDedup: false, faces: [] };
      bucketMap.set(bucketKey, bucket);
    }
    if ((translucent && !translucencyKeepsInternalFaces(blockId)) || isCutoutBlock(blockId)) bucket.noDedup = true;

    const rawUv = face.uv ? face.uv : getDefaultUV(faceName, from, to);
    const u1 = rawUv[0] / 16, v1 = 1 - rawUv[1] / 16, u2 = rawUv[2] / 16, v2 = 1 - rawUv[3] / 16;

    let quadUVs;
    if (faceName === 'up') quadUVs = [[u1, v2], [u2, v2], [u2, v1], [u1, v1]];
    else if (faceName === 'down') quadUVs = [[u1, v1], [u2, v1], [u2, v2], [u1, v2]];
    else quadUVs = [[u2, v2], [u2, v1], [u1, v1], [u1, v2]];

    const rot = (face.rotation || 0) % 360;
    for (let i = 0; i < rot / 90; i++) quadUVs.push(quadUVs.shift());

    // East-facing bottom stairs are the unrotated vanilla model and have no
    // uvlock variant. Their horizontal face is one quarter-turn off from the
    // viewer's default basis; all other stair variants use uvlock.
    if (rotX === 0 && (faceName === 'up' || faceName === 'down')
        && /_stairs$/.test(blockId) && (facing === 'east' || (!facing && rotY === 0))) {
      quadUVs = quadUVs.map(([u, v]) => [1 - v, u]);
    }

    // Blockstate uvlock keeps textures aligned to the world when the model is
    // rotated. Vanilla applies this per face, not as one global spin.
    if (uvLock && (rotX || rotY)) {
      if (faceName === 'up' || faceName === 'down') {
        // Minecraft's default top/bottom UV basis is rotated 90 degrees
        // relative to the side-face basis; keep the texture attached to the
        // stair but remove that quarter-turn offset.
        quadUVs = quadUVs.map(([u, v]) => [1 - v, u]);
      } else {
        quadUVs = applyUvLock(quadUVs, faceName, q);
      }
    }

    const def = FACE_DEFS[faceName];
    const c = def.corners(f, t);

    _qn.set(def.normal[0], def.normal[1], def.normal[2]);
    if (elQuat) _qn.applyQuaternion(elQuat);
    _qn.applyQuaternion(q);

    const quad = [_qc0, _qc1, _qc2, _qc3];
    for (let i = 0; i < 4; i++) {
      const v = quad[i];
      v.set(c[i][0], c[i][1], c[i][2]);
      if (elQuat) v.sub(elOrigin).applyQuaternion(elQuat).add(elOrigin);
      v.applyQuaternion(q).add(offset);
    }

    pushQuad(bucket, quad[0], quad[1], quad[2], quad[3], _qn, quadUVs, blockKey);
  }
}


const _cullDirVec = new THREE.Vector3();
function rotateCullDir(d, elQuat, q) {
  _cullDirVec.set(d[0], d[1], d[2]);
  if (elQuat) _cullDirVec.applyQuaternion(elQuat);
  _cullDirVec.applyQuaternion(q);
  const ax = Math.abs(_cullDirVec.x), ay = Math.abs(_cullDirVec.y), az = Math.abs(_cullDirVec.z);
  if (ax >= ay && ax >= az) return [Math.sign(_cullDirVec.x) || 1, 0, 0];
  if (ay >= ax && ay >= az) return [0, Math.sign(_cullDirVec.y) || 1, 0];
  return [0, 0, Math.sign(_cullDirVec.z) || 1];
}



function collectWorkerBlock(info, payload) {
  const { id, pos, entries, properties } = info;
  if (!entries || entries.length === 0) return;
  const translucent = !!info.translucent, fluid = !!info.fluidKind, fluidKind = info.fluidKind || null;
  const cutout = !!info.cutout, selfCulling = !!info.selfCulling;
  const blockKey = info.blockKey;
  for (const entry of entries) {
    const data = entry.data;
    if (!data || !data.elements) continue;
    const rotX = entry.x || 0, rotY = entry.y || 0;
    const q = new THREE.Quaternion();
    if (rotX || rotY) {
      q.setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(-rotX), THREE.MathUtils.degToRad(-rotY), 0, 'YXZ'));
    }
    const half = new THREE.Vector3(0.5, 0.5, 0.5).applyQuaternion(q);
    const offset = new THREE.Vector3(pos[0] + 1, pos[1] + 1, pos[2] + 1).sub(half);
    for (const el of data.elements) {
      let skipFaces = null;
      let cullElQuat = null;
      if (el.rotation) {
        const axis = el.rotation.axis;
        cullElQuat = new THREE.Quaternion().setFromAxisAngle(
          axis === 'x' ? AXIS_X : axis === 'y' ? AXIS_Y : AXIS_Z,
          THREE.MathUtils.degToRad(el.rotation.angle || 0));
      }
      for (const fn of FACE_NAMES) {
        const face = el.faces?.[fn];
        if (!face) continue;
        const cullDir = face.cullface || (isFullCubeElement(el) ? fn : null);
        if (!cullDir) continue;
        const rawDir = FACE_DIRS[cullDir];
        if (!rawDir) continue;
        const d = rotateCullDir(rawDir, cullElQuat, q);
        const nk = `${pos[0] + d[0]},${pos[1] + d[1]},${pos[2] + d[2]}`;
        const neighborId = payload.ids.get(nk);
        const sameBlock = selfCulling && neighborId === id;
        if (payload.opaqueKeys.has(nk) || sameBlock || (fluid && payload.fluidKinds.get(nk) === fluidKind)) {
          (skipFaces || (skipFaces = new Set())).add(fn);
        }
      }
      collectElementFaces(el, data.textures || {}, id, q, offset, skipFaces, translucent, blockKey, entry.uvlock, rotX, rotY, properties?.facing, workerBuckets, false);
    }
  }
}

self.onmessage = (event) => {
  const msg = event.data || {};
  const id = msg.id;
  try {
    if (msg.type !== 'mesh') throw new Error(`Unknown face-worker message: ${msg.type}`);
    workerBuckets.clear();
    const payload = {
      opaqueKeys: new Set(msg.opaqueKeys),
      fluidKinds: new Map(msg.fluidKinds),
      ids: new Map(msg.ids),
    };
    const models = msg.models;
    for (const item of msg.blocks) {
      const entries = models[item.model];
      collectWorkerBlock({ ...item, entries }, payload);
    }
    const buckets = [];
    for (const b of workerBuckets.values()) buckets.push(b);
    self.postMessage({ id, ok: true, buckets });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
