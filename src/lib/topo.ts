/** Procedural topographic contour lines, used as the paper background. */
export function topoSvg(size = 900, seed = 7): string {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  const hills = Array.from({ length: 5 }, () => ({ x: rnd() * size, y: rnd() * size, r: 90 + rnd() * 160, ph: rnd() * 6.28, k: 2 + Math.floor(rnd() * 3) }));
  const paths: string[] = [];
  for (const h of hills) {
    const rings = 6 + Math.floor(rnd() * 5);
    for (let i = 1; i <= rings; i++) {
      const rr = (h.r * i) / rings;
      const pts: string[] = [];
      for (let a = 0; a <= 64; a++) {
        const t = (a / 64) * Math.PI * 2;
        const wob = 1 + 0.16 * Math.sin(h.k * t + h.ph + i * 0.35) + 0.07 * Math.sin(5 * t - h.ph);
        // Draw each hill at the 9 wrap positions so the tile repeats seamlessly.
        pts.push(`${(h.x + Math.cos(t) * rr * wob).toFixed(1)},${(h.y + Math.sin(t) * rr * wob).toFixed(1)}`);
      }
      const d = `M${pts.join('L')}Z`;
      const w = i % 5 === 0 ? 1.4 : 0.7;
      for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) paths.push(`<path d="${d}" transform="translate(${dx} ${dy})" stroke-width="${w}"/>`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><g fill="none" stroke="#b49c76" stroke-opacity="0.32">${paths.join('')}</g></svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
}
