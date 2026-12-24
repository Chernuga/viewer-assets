// Off-main-thread MCA index and column decoder. The main thread never inflates
// or parses region NBT; it sends the region bytes once, then requests columns.
import { indexRegionFile, readIndexedRegionChunk } from './mca.js';

const readers = new Map();

self.onmessage = async (event) => {
  const msg = event.data || {};
  const id = msg.id;
  try {
    if (msg.type === 'index') {
      const reader = indexRegionFile(msg.buffer, { regionX: msg.regionX, regionZ: msg.regionZ });
      readers.set(msg.readerId, reader);
      self.postMessage({
        id, ok: true, readerId: msg.readerId, warnings: reader.warnings,
        entries: reader.entries, regionX: reader.regionX, regionZ: reader.regionZ,
      });
    } else if (msg.type === 'read') {
      const reader = readers.get(msg.readerId);
      if (!reader) throw new Error('Region reader is no longer available');
      const data = await readIndexedRegionChunk(reader, msg.entry);
      if (msg.readerId !== null && !readers.has(msg.readerId)) {
        self.postMessage({ id, ok: false, error: 'Region reader was released while decoding' });
        return;
      }
      self.postMessage({ id, ok: true, data });
    } else if (msg.type === 'release') {
      readers.delete(msg.readerId);
      self.postMessage({ id, ok: true });
    } else {
      throw new Error(`Unknown MCA worker message: ${msg.type}`);
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
