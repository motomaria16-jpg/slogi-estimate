(function repairWorkspaceCodec(root, factory) {
  'use strict';
  const commonJs = typeof module === 'object' && module.exports;
  const api = factory(commonJs ? require('./pako.min.js') : root.pako);
  if (commonJs) module.exports = api;
  else root.SlogiRepairWorkspaceCodec = api;
})(typeof window !== 'undefined' ? window : globalThis, function createRepairWorkspaceCodec(pako) {
  'use strict';

  const marker = 'slogi-repair-gzip-v1:';
  const minBytes = 32 * 1024;
  const maxBytes = 16 * 1024 * 1024;
  const maxCachedTextLength = 1024 * 1024;
  const chunkSize = 8 * 1024;
  const fields = ['estimate', 'documentPack'];
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const packedByJson = new Map();
  const jsonByPacked = new Map();

  function remember(cache, key, value) {
    cache.delete(key);
    cache.set(key, value);
    if (cache.size > 6) cache.delete(cache.keys().next().value);
  }

  function toBase64(bytes) {
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
  }

  function isPacked(value) {
    return typeof value === 'string' && value.startsWith(marker);
  }

  function pack(value) {
    if (!value || typeof value !== 'object') return value;
    const text = JSON.stringify(value);
    if (text.length < minBytes / 3) return value;
    if (packedByJson.has(text)) return packedByJson.get(text);
    const bytes = encoder.encode(text);
    if (bytes.length < minBytes) return value;
    if (bytes.length > maxBytes) throw new Error('Смета ремонта превышает размер, который можно сохранить.');
    const compressed = marker + toBase64(pako.gzip(bytes, { level: 3 }));
    if (compressed.length >= bytes.length) return value;
    if (text.length <= maxCachedTextLength) {
      remember(packedByJson, text, compressed);
      remember(jsonByPacked, compressed, text);
    }
    return compressed;
  }

  function unpack(value) {
    if (!isPacked(value)) return value;
    try {
      if (jsonByPacked.has(value)) return JSON.parse(jsonByPacked.get(value));
      if (value.length > Math.ceil(maxBytes * 4 / 3) + marker.length) throw new Error('Encoded payload too large');
      const binary = atob(value.slice(marker.length));
      const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
      const expectedLength = new DataView(bytes.buffer).getUint32(bytes.length - 4, true);
      if (expectedLength > maxBytes) throw new Error('Workspace payload too large');
      const expanded = new Uint8Array(expectedLength);
      const inflate = new pako.Inflate({ chunkSize });
      let written = 0;
      inflate.onData = chunk => {
        expanded.set(chunk, written);
        written += chunk.length;
      };
      if (!inflate.push(bytes, true) || written !== expectedLength) throw new Error('Workspace payload length mismatch');
      const text = decoder.decode(expanded);
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Malformed repair record');
      if (text.length <= maxCachedTextLength) {
        remember(packedByJson, text, value);
        remember(jsonByPacked, value, text);
      }
      return parsed;
    } catch (error) {
      throw new Error('Не удалось прочитать сохранённые документы ремонта.', { cause: error });
    }
  }

  function mapLocation(location, transform) {
    const phase0 = location?.phase0;
    const card = phase0?.spaceCard;
    const work = card?.work;
    const repair = work?.repair;
    if (!repair) return location;
    const values = fields.map(field => transform(repair[field]));
    if (fields.every((field, index) => repair[field] === values[index])) return location;
    const updatedRepair = { ...repair };
    fields.forEach((field, index) => {
      if (values[index] !== undefined) updatedRepair[field] = values[index];
    });
    return {
      ...location,
      phase0: { ...phase0, spaceCard: { ...card, work: { ...work, repair: updatedRepair } } }
    };
  }

  function packLocations(locations) {
    return locations.map(location => mapLocation(location, pack));
  }

  function unpackLocations(locations) {
    return locations.map(location => mapLocation(location, unpack));
  }

  return Object.freeze({ packLocations, unpackLocations });
});
