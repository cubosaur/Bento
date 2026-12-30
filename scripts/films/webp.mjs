// Joins pictures to a moving webp. Each stands at its own place over what was there and was made with
// its own quality: the packer of sharp has one for all, and leaves smears behind small changes.
const u24 = (n) => Buffer.from([n & 255, (n >> 8) & 255, (n >> 16) & 255]);
const chunk = (name, data) => { const h = Buffer.alloc(8); h.write(name, 0, 'latin1'); h.writeUInt32LE(data.length, 4); return Buffer.concat([h, data, Buffer.alloc(data.length & 1)]); };
export function webp(frames, w, h, loop = 0) {
  const parts = frames.map((f) => {
    const keep = [];
    for (let i = 12; i < f.data.length; ) { const name = f.data.toString('latin1', i, i + 4), n = f.data.readUInt32LE(i + 4), end = i + 8 + n + (n & 1); if (['ALPH', 'VP8 ', 'VP8L'].includes(name)) keep.push(f.data.subarray(i, end)); i = end; }
    return chunk('ANMF', Buffer.concat([u24(f.x / 2), u24(f.y / 2), u24(f.w - 1), u24(f.h - 1), u24(Math.round(f.ms)), Buffer.from([2]), ...keep]));
  });
  const body = Buffer.concat([Buffer.from('WEBP'), chunk('VP8X', Buffer.concat([Buffer.from([0x12, 0, 0, 0]), u24(w - 1), u24(h - 1)])), chunk('ANIM', Buffer.from([0, 0, 0, 0, loop & 255, loop >> 8])), ...parts]);
  const head = Buffer.alloc(8); head.write('RIFF', 0); head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
