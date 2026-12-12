// Small pixel helpers the scan files share, each kept once, so a fix to
// one can't miss a second copy.

/** How much a pixel looks like paper: its brightness, less half of how
 *  colored it is. White paper scores high; a tan desk or a yellow hard hat
 *  scores low. */
export function paperScore(r: number, g: number, b: number): number {
  const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
  const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
  return 0.299 * r + 0.587 * g + 0.114 * b - 0.5 * (mx - mn);
}

/** Mean over a (2R+1) square window (edges repeat), as two running sums. */
export function boxMean(v: Float32Array, w: number, h: number, R: number): Float32Array {
  const inv = 1 / (2 * R + 1);
  const t = new Float32Array(v.length), o = new Float32Array(v.length);
  for (let y = 0; y < h; y++) {
    const r = y * w, last = r + w - 1;
    let acc = v[r] * (R + 1);
    for (let k = 1; k <= R; k++) acc += v[k < w ? r + k : last];
    for (let x = 0; x < w; x++) {
      t[r + x] = acc * inv;
      const add = x + R + 1, sub = x - R;
      acc += v[add < w ? r + add : last] - v[sub > 0 ? r + sub : r];
    }
  }
  const col = new Float64Array(w);
  for (let k = -R; k <= R; k++) { const r = (k < 0 ? 0 : k >= h ? h - 1 : k) * w; for (let x = 0; x < w; x++) col[x] += t[r + x]; }
  for (let y = 0; y < h; y++) {
    const r = y * w, add = (y + R + 1 < h ? y + R + 1 : h - 1) * w, sub = (y - R > 0 ? y - R : 0) * w;
    for (let x = 0; x < w; x++) {
      o[r + x] = col[x] * inv;
      col[x] += t[add + x] - t[sub + x];
    }
  }
  return o;
}
