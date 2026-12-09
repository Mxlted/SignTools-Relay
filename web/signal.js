// The six printed traces wrap around an availability dial. The needle measures
// the fraction of paired builders reachable on the most recent health check.
export function drawSignal(canvas, online, total) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.scale(dpr, dpr);
  const scale = Math.min(width / 535, height / 250);
  ctx.translate((width - 535 * scale) / 2, (height - 250 * scale) / 2);
  ctx.scale(scale, scale);
  const ink = "#292b26";
  const colors = [
    "#db6952",
    "#eb995a",
    "#e6be61",
    "#82a27f",
    "#6c9bab",
    "#a08cb3",
  ];
  const x = 358,
    y = 121;
  const base = 61;
  const cross = (cx, cy) => {
    ctx.beginPath();
    ctx.moveTo(cx - 4, cy);
    ctx.lineTo(cx + 4, cy);
    ctx.moveTo(cx, cy - 4);
    ctx.lineTo(cx, cy + 4);
    ctx.stroke();
  };
  ctx.lineWidth = 1;
  ctx.strokeStyle = "#aba898";
  cross(100, 27);
  cross(485, 217);
  for (let i = 0; i < colors.length; i++) {
    const r = base + (colors.length - 1 - i) * 10.5;
    const bend = 83 + (r - base);
    const top = y - r;
    const left = 214 - bend;
    ctx.lineWidth = 8.6;
    ctx.strokeStyle = colors[i];
    ctx.beginPath();
    ctx.moveTo(left, (height / scale + 250) / 2 + 1);
    ctx.arc(214, top + bend, bend, Math.PI, 1.5 * Math.PI);
    ctx.lineTo(x, top);
    ctx.arc(x, y, r, -Math.PI / 2, Math.PI / 2);
    const end = 212 + i * 7;
    ctx.lineTo(end, y + r);
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.fillRect(end - 5, y + r - 4.3, 4, 8.6);
  }
  const circle = (r, color) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.fill();
  };
  circle(52, "#beb9a9");
  circle(50.7, ink);
  circle(48, "#e2dcca");
  circle(46.6, ink);
  const start = Math.PI * 0.74,
    sweep = Math.PI * 1.52;
  for (let i = 0; i <= 20; i++) {
    const a = start + (sweep * i) / 20;
    const inner = i % 5 === 0 ? 36 : 39;
    ctx.strokeStyle = i % 5 === 0 ? "#e4dfce" : "#77786b";
    ctx.lineWidth = i % 5 === 0 ? 1.8 : 1;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * inner, y + Math.sin(a) * inner);
    ctx.lineTo(x + Math.cos(a) * 43, y + Math.sin(a) * 43);
    ctx.stroke();
  }
  circle(30, "#47483f");
  circle(28.7, "#30312b");
  const angle = start + (total ? online / total : 0) * sweep;
  ctx.strokeStyle = "#f7edcf";
  ctx.lineWidth = 3.6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x + Math.cos(angle) * 16, y + Math.sin(angle) * 16);
  ctx.lineTo(x + Math.cos(angle) * 28, y + Math.sin(angle) * 28);
  ctx.stroke();
  ctx.lineCap = "butt";
}
