// The wireframe is drawn locally. Each paired builder gets a node on the map.
export function drawTerrain(canvas, builders = []) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const g = canvas.getContext("2d");
  if (!g) return;
  g.scale(ratio, ratio);
  const glow = g.createRadialGradient(
    width * 0.59,
    height * 0.46,
    3,
    width * 0.59,
    height * 0.46,
    width * 0.65,
  );
  glow.addColorStop(0, "#293924");
  glow.addColorStop(1, "#101711");
  g.fillStyle = glow;
  g.fillRect(0, 0, width, height);

  g.fillStyle = "rgba(192,220,164,.14)";
  for (let x = 7; x < width; x += 16) {
    for (let y = 7; y < height; y += 16) g.fillRect(x, y, 1, 1);
  }

  // Project a sampled height field into an oblique view. Draw back to front
  // with filled cells so far-side mesh lines disappear behind each ridge.
  const scale = Math.max(width / 35, height / 16);
  function elevation(x, y) {
    const peak = (cx, cy, spread, h) =>
      h * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / spread);
    return (
      peak(-3, -2, 15, 3.8) +
      peak(5, -5, 13, 5.2) +
      peak(6, 7, 16, 3.0) +
      peak(-9, 6, 18, 2.5) +
      0.43 * Math.sin(x * 0.51 + y * 0.35) +
      0.18 * Math.cos(x * 0.93 - y * 0.6)
    );
  }
  function project(x, y, z = elevation(x, y)) {
    return [
      (x - y) * scale * 0.78 + width * 0.54,
      (x + y) * scale * 0.34 - z * scale + height * 0.66,
    ];
  }
  const step = 0.72;
  const extent = 19;
  const points = new Map();
  function point(i, j) {
    const k = i * 150 + j;
    if (!points.has(k)) points.set(k, project(i * step, j * step));
    return points.get(k);
  }
  for (let sum = -extent * 2; sum <= extent * 2; sum++) {
    for (
      let i = Math.max(-extent, sum - extent);
      i <= Math.min(extent, sum + extent);
      i++
    ) {
      const j = sum - i;
      const a = point(i, j),
        b = point(i + 1, j),
        c = point(i + 1, j + 1),
        d = point(i, j + 1);
      if (
        c[0] < -scale * 2 ||
        c[0] > width + scale * 2 ||
        c[1] < -scale * 2 ||
        a[1] > height + scale * 2
      )
        continue;
      const h = elevation(i * step, j * step);
      const light = Math.min(1, Math.max(0, h / 5));
      g.beginPath();
      g.moveTo(...a);
      g.lineTo(...b);
      g.lineTo(...c);
      g.lineTo(...d);
      g.closePath();
      g.fillStyle =
        "rgb(" +
        Math.round(18 + 17 * light) +
        "," +
        Math.round(31 + 31 * light) +
        "," +
        Math.round(24 + 5 * light) +
        ")";
      g.fill();
      g.strokeStyle = "rgba(165,218,111," + (0.15 + light * 0.53) + ")";
      g.lineWidth = 0.65;
      g.stroke();
    }
  }

  const center = project(0, 0);
  function beacon([x, y], bright, relay = false) {
    const top = y - (relay ? 36 : 17);
    const color = bright ? "#d2ff96" : "#849080";
    g.strokeStyle = color;
    g.lineWidth = 1;
    g.beginPath();
    g.ellipse(x, y, relay ? 10 : 6, relay ? 4 : 2.5, 0, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x, top);
    g.stroke();
    g.shadowBlur = bright ? 12 : 0;
    g.shadowColor = color;
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, top, relay ? 3.6 : 2.6, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    if (relay) {
      g.strokeStyle = "rgba(210,255,150,.42)";
      g.beginPath();
      g.arc(x, top, 7, 0, Math.PI * 2);
      g.stroke();
    }
  }

  builders.slice(0, 20).forEach((b, i, visible) => {
    const angle = i * 2.4 + 0.5;
    const radius = visible.length < 5 ? 6 : 4.5 + (i % 4) * 1.45;
    const p = project(Math.cos(angle) * radius, Math.sin(angle) * radius);
    const online = ["idle", "busy"].includes(b.status);
    g.strokeStyle = online ? "rgba(203,248,135,.68)" : "rgba(149,162,143,.38)";
    g.setLineDash([3, 4]);
    g.beginPath();
    g.moveTo(...center);
    g.lineTo(...p);
    g.stroke();
    g.setLineDash([]);
    beacon(p, online);
  });
  beacon(center, true, true);
}
