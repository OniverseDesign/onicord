import { worldToScreen } from "./whiteboardConstants";

function renderInProgressStroke(ctx, st) {
  const pts = st.points || [];
  if (pts.length === 0) return;
  const w = st.w || 1;
  const h = st.h || 1;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = st.style?.stroke || "#FFFFFF";
  ctx.lineWidth = st.style?.strokeWidth || 4;
  if (st.style?.isHighlighter) ctx.globalAlpha = 0.35;
  ctx.beginPath();
  pts.forEach((pt, idx) => {
    const px = pt.rx !== undefined ? (st.x || 0) + pt.rx * w : pt.x;
    const py = pt.ry !== undefined ? (st.y || 0) + pt.ry * h : pt.y;
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  if (pts.length === 1) {
    const px = pts[0].rx !== undefined ? (st.x || 0) + pts[0].rx * w : pts[0].x;
    const py = pts[0].ry !== undefined ? (st.y || 0) + pts[0].ry * h : pts[0].y;
    ctx.lineTo(px + 0.1, py + 0.1);
  }
  ctx.stroke();
  ctx.restore();
}

export function renderStrokesCanvas({
  canvas,
  canvasSize,
  pan,
  zoom,
  strokes,
  currentStroke,
  remoteStrokes,
}) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const targetW = Math.floor(canvasSize.w * dpr);
  const targetH = Math.floor(canvasSize.h * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, canvasSize.w, canvasSize.h);
  ctx.save();
  ctx.translate(pan.x, pan.y);
  ctx.scale(zoom, zoom);

  for (const st of strokes) {
    if (st.w === undefined) renderInProgressStroke(ctx, st);
  }
  if (currentStroke) renderInProgressStroke(ctx, currentStroke);
  if (remoteStrokes) remoteStrokes.forEach((st) => renderInProgressStroke(ctx, st));
  ctx.restore();
}

export function renderCursorsCanvas({
  canvas,
  canvasSize,
  pan,
  zoom,
  remoteCursors,
}) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const targetW = Math.floor(canvasSize.w * dpr);
  const targetH = Math.floor(canvasSize.h * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, canvasSize.w, canvasSize.h);

  for (const cur of Object.values(remoteCursors || {})) {
    const pos = worldToScreen(cur.x, cur.y, pan, zoom);
    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.fillStyle = cur.color || "#38BDF8";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 14);
    ctx.lineTo(10, 10);
    ctx.closePath();
    ctx.fill();

    const label = cur.nickname || "User";
    ctx.font = "600 11px sans-serif";
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = cur.color || "#38BDF8";
    ctx.beginPath();
    ctx.roundRect(10, 10, tw + 12, 20, 6);
    ctx.fill();
    ctx.fillStyle = "#09090B";
    ctx.fillText(label, 16, 24);
    ctx.restore();
  }
}
