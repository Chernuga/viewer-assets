// Minecraft Java Anvil region (.mca) reader.
//
// A region file contains up to 32x32 chunk NBT payloads, each stored with
// gzip/zlib/uncompressed framing. This reader only needs the block-state
// palettes from chunk sections; entities, lighting, biomes and block entities
// are ignored. It runs entirely in the browser (the File never leaves the
// machine) and returns the same "x,y,z" -> block spec map that the command
// textarea producer feeds into the viewer's normal build pipeline.

export class McaFileError extends Error {
  constructor(message, code = 'mca') {
    super(message);
    this.name = 'McaFileError';
    this.code = code;
  }
}

const AIR_NAMES = /^(?:minecraft:)?(?:air|cave_air|void_air)$/;
const DEFAULT_MAX_BLOCKS = 1000000;

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new TypeError('Expected an ArrayBuffer or Uint8Array');
}

function createNbtReader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  let pos = 0;

  function need(count) {
    if (count < 0 || pos + count > bytes.byteLength) {
      throw new McaFileError('Truncated NBT data', 'nbt');
    }
  }

  function readString() {
    need(2);
    const length = view.getUint16(pos, false);
    pos += 2;
    need(length);
    const text = decoder.decode(bytes.subarray(pos, pos + length));
    pos += length;
    return text;
  }

  function readPayload(type) {
    switch (type) {
      case 0: return undefined;
      case 1: need(1); return view.getInt8(pos++);
      case 2: need(2); pos += 2; return view.getInt16(pos - 2, false);
      case 3: need(4); pos += 4; return view.getInt32(pos - 4, false);
      case 4: need(8); pos += 8; return view.getBigInt64(pos - 8, false);
      case 5: need(4); pos += 4; return view.getFloat32(pos - 4, false);
      case 6: need(8); pos += 8; return view.getFloat64(pos - 8, false);
      case 7: {
        need(4);
        const length = view.getInt32(pos, false);
        pos += 4;
        need(length);
        const out = bytes.subarray(pos, pos + length);
        pos += length;
        return out;
      }
      case 8: return readString();
      case 9: {
        need(1);
        const elemType = bytes[pos++];
        need(4);
        const length = view.getInt32(pos, false);
        pos += 4;
        if (length < 0) throw new McaFileError('Invalid NBT list length', 'nbt');
        const out = new Array(length);
        for (let i = 0; i < length; i++) out[i] = readPayload(elemType);
        return out;
      }
      case 10: {
        const out = Object.create(null);
        while (true) {
          need(1);
          const childType = bytes[pos++];
          if (childType === 0) break;
          const name = readString();
          out[name] = readPayload(childType);
        }
        return out;
      }
      case 11: {
        need(4);
        const length = view.getInt32(pos, false);
        pos += 4;
        need(length * 4);
        const out = new Int32Array(length);
        for (let i = 0; i < length; i++) out[i] = view.getInt32(pos + i * 4, false);
        pos += length * 4;
        return out;
      }
      case 12: {
        need(4);
        const length = view.getInt32(pos, false);
        pos += 4;
        need(length * 8);
        const out = new Float64Array(length);
        // A Float64Array keeps the exact 64-bit bit pattern (including sign and
        // padding bits), unlike boxing every entry as a BigInt. The palette
        // decoder reads it through a little-endian view below.
        const dv = new DataView(out.buffer);
        for (let i = 0; i < length; i++) dv.setBigUint64(i * 8, view.getBigUint64(pos + i * 8, false), true);
        pos += length * 8;
        return out;
      }
      default:
        throw new McaFileError(`Unknown NBT tag type ${type}`, 'nbt');
    }
  }

  function readRoot() {
    need(1);
    const type = bytes[pos++];
    if (type !== 10) throw new McaFileError('Region chunk is not an NBT compound', 'nbt');
    readString(); // root name (normally empty)
    return readPayload(type);
  }

  return { readRoot, get position() { return pos; } };
}

export function parseNbt(input) {
  const bytes = toUint8Array(input);
  return createNbtReader(bytes).readRoot();
}

function decodePaletteEntry(entry) {
  // 26.3 serializes simple states as a bare id string. If a palette mixes
  // property-bearing and simple states, simple states become {"": id};
  // property states use {id, properties}. Older versions use
  // {Name, Properties}. Accept all four shapes.
  let name, props;
  if (typeof entry === 'string') {
    name = entry;
  } else if (entry && typeof entry === 'object') {
    name = entry.id ?? entry.Name ?? entry.name ?? entry[''];
    props = entry.properties ?? entry.Properties;
  }
  if (!name) return null;
  const id = String(name).replace(/^minecraft:/, '');
  let spec = id;
  if (props && typeof props === 'object') {
    const keys = Object.keys(props).sort();
    if (keys.length) spec += `[${keys.map((key) => `${key}=${props[key]}`).join(',')}]`;
  }
  return { id, spec, air: AIR_NAMES.test(id) };
}

function growBounds(bounds, x, y, z) {
  if (x < bounds.minX) bounds.minX = x;
  if (y < bounds.minY) bounds.minY = y;
  if (z < bounds.minZ) bounds.minZ = z;
  if (x > bounds.maxX) bounds.maxX = x;
  if (y > bounds.maxY) bounds.maxY = y;
  if (z > bounds.maxZ) bounds.maxZ = z;
}

function readSectionBlocks(section, chunkX, chunkZ, blocks, bounds) {
  const stored = section.block_states ?? section.BlockStates;
  let palette, data;
  if (stored && Array.isArray(stored.palette)) {
    palette = stored.palette;
    data = stored.data;
  } else if (Array.isArray(section.Palette)) {
    // 1.16-1.17 layout: Palette and BlockStates directly on the section.
    palette = section.Palette;
    data = stored;
  } else {
    return 0; // light-only / pre-palette section
  }
  if (!palette.length) return 0;
  const decoded = palette.map(decodePaletteEntry);
  if (!decoded[0]) return 0;
  const allAir = decoded.every((entry) => !entry || entry.air);
  if (allAir) return 0;

  const sectionY = Number(section.Y ?? section.YPos ?? 0);
  const baseX = chunkX * 16;
  const baseY = sectionY * 16;
  const baseZ = chunkZ * 16;
  let added = 0;

  if (decoded.length === 1) {
    if (decoded[0].air) return 0;
    const spec = decoded[0].spec;
    for (let i = 0; i < 4096; i++) {
      const x = baseX + (i & 15);
      const y = baseY + ((i >> 8) & 15);
      const z = baseZ + ((i >> 4) & 15);
      blocks.set(`${x},${y},${z}`, spec);
      growBounds(bounds, x, y, z);
      added++;
    }
    return added;
  }

  const bits = Math.max(4, Math.ceil(Math.log2(decoded.length)));
  const entriesPerLong = Math.floor(64 / bits);
  const mask = (1n << BigInt(bits)) - 1n;
  const expectedLongs = Math.ceil(4096 / entriesPerLong);
  if (!data || data.length < expectedLongs) {
    throw new McaFileError('Block-state palette data is shorter than expected', 'palette');
  }
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let li = 0; li < expectedLongs; li++) {
    const cell = dv.getBigUint64(li * 8, true);
    const startIndex = li * entriesPerLong;
    const endIndex = Math.min(4096, startIndex + entriesPerLong);
    for (let i = startIndex; i < endIndex; i++) {
      const entry = decoded[Number((cell >> BigInt((i - startIndex) * bits)) & mask)];
      if (!entry) continue;
      if (entry.air) continue;
      const x = baseX + (i & 15);
      const y = baseY + ((i >> 8) & 15);
      const z = baseZ + ((i >> 4) & 15);
      blocks.set(`${x},${y},${z}`, entry.spec);
      growBounds(bounds, x, y, z);
      added++;
    }
  }
  return added;
}

async function inflateChunk(compression, payload) {
  if (compression === 3) return payload;
  if (compression !== 1 && compression !== 2) {
    if (compression === 4) {
      throw new McaFileError('LZ4 region compression is not supported; use a zlib/gzip/uncompressed region', 'compression');
    }
    throw new McaFileError(`Unsupported region compression type ${compression}`, 'compression');
  }
  if (typeof DecompressionStream === 'undefined' || typeof Blob === 'undefined' || typeof Response === 'undefined') {
    throw new McaFileError('This browser cannot decompress region data (DecompressionStream unavailable)', 'environment');
  }
  const stream = new Blob([payload]).stream().pipeThrough(
    new DecompressionStream(compression === 1 ? 'gzip' : 'deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Read only the 8 KiB region header. No chunk NBT is decompressed here.
 * @param {ArrayBuffer|Uint8Array} input
 * @param {{regionX?: number, regionZ?: number}} [options]
 */
export function indexRegionFile(input, options = {}) {
  const bytes = toUint8Array(input);
  if (bytes.byteLength < 8192) throw new McaFileError('This is too small to be a region (.mca) file', 'header');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = [];
  const warnings = [];
  for (let slot = 0; slot < 1024; slot++) {
    const location = view.getUint32(slot * 4, false);
    if (!location) continue;
    const offsetSectors = location >>> 8;
    const sectorCount = location & 255;
    if (!offsetSectors || !sectorCount) { warnings.push(`Chunk slot ${slot}: empty location entry`); continue; }
    const start = offsetSectors * 4096;
    if (start + 5 > bytes.byteLength) { warnings.push(`Chunk slot ${slot}: location outside file`); continue; }
    const length = view.getUint32(start, false);
    if (length < 1 || start + 4 + length > bytes.byteLength) {
      warnings.push(`Chunk slot ${slot}: invalid chunk length ${length}`);
      continue;
    }
    entries.push({ slot, start, length, compression: bytes[start + 4] });
  }
  const regionX = Number.isFinite(options.regionX) ? options.regionX : 0;
  const regionZ = Number.isFinite(options.regionZ) ? options.regionZ : 0;
  return { bytes, entries, warnings, regionX, regionZ };
}

/**
 * Decompress and decode one indexed chunk column. Coordinates in the index are
 * derived from the region filename; the returned xPos/zPos are the NBT values.
 * @param {ReturnType<typeof indexRegionFile>} reader
 * @param {{slot:number,start:number,length:number,compression:number}|number} target
 */
export async function readIndexedRegionChunk(reader, target) {
  const entry = typeof target === 'number' ? reader.entries.find((e) => e.slot === target) : target;
  if (!entry) throw new McaFileError('Region chunk slot is not in the index', 'header');
  const bytes = reader.bytes;
  const raw = await inflateChunk(entry.compression, bytes.subarray(entry.start + 5, entry.start + 4 + entry.length));
  const chunk = parseNbt(raw);
  const sectionsList = chunk.sections ?? chunk.Level?.sections ?? chunk.Level?.Sections;
  if (!Array.isArray(sectionsList)) return { xPos: NaN, zPos: NaN, blocks: new Map(), bounds: null, warnings: [`Chunk slot ${entry.slot}: no block-state sections`] };
  const xPos = Number.isFinite(chunk.xPos) ? chunk.xPos : reader.regionX * 32 + (entry.slot & 31);
  const zPos = Number.isFinite(chunk.zPos) ? chunk.zPos : reader.regionZ * 32 + Math.floor(entry.slot / 32);
  const blocks = new Map();
  const bounds = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
  for (const section of sectionsList) {
    if (!section || typeof section !== 'object') continue;
    readSectionBlocks(section, xPos, zPos, blocks, bounds);
  }
  return { xPos, zPos, blocks, bounds: blocks.size ? bounds : null, warnings: [] };
}

/**
 * Read all populated chunks in one Java region file.
 *
 * @param {ArrayBuffer|Uint8Array} input bytes of a .mca file
 * @param {object} [options]
 * @param {number} [options.regionX] region coordinate for files whose chunk
 *   NBT does not include xPos/zPos
 * @param {number} [options.regionZ]
 * @param {number} [options.maxBlocks=1000000] pass Infinity to disable the guard
 * @param {(progress: object) => void} [options.onProgress]
 * @returns {Promise<{
 *   blocks: Map<string, string>, bounds: {minX:number,minY:number,minZ:number,maxX:number,maxY:number,maxZ:number},
 *   chunks: number, chunksRead: number, chunksWithBlocks: number, chunksSkipped: number,
 *   sections: number, nonAirBlocks: number, warnings: string[], compressionTypes: number[]
 * }>}
 */
export async function parseRegionFile(input, options = {}) {
  const bytes = toUint8Array(input);
  if (bytes.byteLength < 8192) throw new McaFileError('This is too small to be a region (.mca) file', 'header');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const maxBlocks = Math.max(1, options.maxBlocks ?? DEFAULT_MAX_BLOCKS);
  const regionX = Number.isFinite(options.regionX) ? options.regionX : 0;
  const regionZ = Number.isFinite(options.regionZ) ? options.regionZ : 0;
  const blocks = new Map();
  const warnings = [];
  const compressionTypes = new Set();
  const bounds = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
  let chunksRead = 0, chunksWithBlocks = 0, chunksSkipped = 0, sections = 0, nonAirBlocks = 0;
  let lastProgress = 0;

  const report = (force = false) => {
    if (!options.onProgress) return;
    const now = performance.now?.() ?? Date.now();
    if (!force && now - lastProgress < 80) return;
    lastProgress = now;
    options.onProgress({ chunksRead, chunksWithBlocks, chunksSkipped, nonAirBlocks, warnings: warnings.length });
  };

  for (let slot = 0; slot < 1024; slot++) {
    const location = view.getUint32(slot * 4, false);
    if (!location) continue;
    const offsetSectors = location >>> 8;
    const sectorCount = location & 255;
    if (!offsetSectors || !sectorCount) { chunksSkipped++; warnings.push(`Chunk slot ${slot}: empty location entry`); continue; }
    const start = offsetSectors * 4096;
    if (start + 5 > bytes.byteLength) { chunksSkipped++; warnings.push(`Chunk slot ${slot}: location outside file`); continue; }
    const length = view.getUint32(start, false);
    if (length < 1 || start + 4 + length > bytes.byteLength) { chunksSkipped++; warnings.push(`Chunk slot ${slot}: invalid chunk length ${length}`); continue; }
    const compression = bytes[start + 4];
    compressionTypes.add(compression);
    try {
      const compressed = bytes.subarray(start + 5, start + 4 + length);
      const raw = await inflateChunk(compression, compressed);
      const chunk = parseNbt(raw);
      const sectionsList = chunk.sections ?? chunk.Level?.sections ?? chunk.Level?.Sections;
      if (!Array.isArray(sectionsList)) { chunksSkipped++; warnings.push(`Chunk slot ${slot}: no block-state sections`); continue; }
      chunksRead++;
      const chunkX = Number.isFinite(chunk.xPos) ? chunk.xPos : regionX * 32 + (slot & 31);
      const chunkZ = Number.isFinite(chunk.zPos) ? chunk.zPos : regionZ * 32 + Math.floor(slot / 32);
      let chunkBlocks = 0;
      for (const section of sectionsList) {
        if (!section || typeof section !== 'object') continue;
        const added = readSectionBlocks(section, chunkX, chunkZ, blocks, bounds);
        if (Number.isFinite(Number(section.Y ?? section.YPos)) && (section.block_states || section.Palette)) sections++;
        chunkBlocks += added;
        nonAirBlocks += added;
        if (blocks.size > maxBlocks) {
          throw new McaFileError(`Region has more than ${maxBlocks.toLocaleString()} non-air blocks; the viewer's per-block builder needs a smaller region`, 'too-large');
        }
      }
      if (chunkBlocks) chunksWithBlocks++;
    } catch (err) {
      if (err instanceof McaFileError && err.code === 'too-large') throw err;
      chunksSkipped++;
      warnings.push(`Chunk slot ${slot}: ${err?.message || err}`);
    }
    report();
  }
  if (!chunksRead) {
    throw new McaFileError(warnings.length ? `No readable chunks found (${warnings[0]})` : 'No chunks found in this region file', 'empty');
  }
  if (!blocks.size) {
    throw new McaFileError('No non-air blocks found in this region file', 'empty');
  }
  report(true);
  return {
    blocks, bounds, chunks: chunksRead, chunksRead, chunksWithBlocks, chunksSkipped,
    sections, nonAirBlocks, warnings, compressionTypes: [...compressionTypes],
  };
}
