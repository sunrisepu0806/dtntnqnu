import QRCode from "qrcode";
import type { CardMember } from "@/lib/member-card";
function normalizeClass(value: unknown) {
  const text = String(value ?? "")
    .trim()
    .normalize("NFC");
  if (!text || /^(không( có)?|khong( co)?|none|n\/a|-)$/i.test(text)) return "";
  return text
    .replace(/^lớp\s*/i, "")
    .replace(/^K\d+\s*/i, "")
    .toUpperCase();
}
function formatMajor(m: { major: string; className?: string }) {
  const major = m.major
    .trim()
    .replace(/\s+(\d{2,3})\s*([A-Z])?$/i, (_, n, c) => " K" + n + (c || ""));
  const match = major.match(/^(.*?\bK\d{2,3})\s*([A-Z])?$/i);
  const cls =
    m.className === undefined ? match?.[2] || "" : normalizeClass(m.className);
  return match ? match[1] + cls : major + (cls ? " " + cls : "");
}

const imageCache = new Map<string, Promise<HTMLImageElement>>();
const img = (src: string) => {
  let cached = imageCache.get(src);
  if (cached) return cached;
  cached = new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.referrerPolicy = "no-referrer";
    i.onload = () => resolve(i);
    i.onerror = () => {
      imageCache.delete(src);
      reject(new Error("Không tải được ảnh"));
    };
    i.src = src;
  });
  imageCache.set(src, cached);
  if (imageCache.size > 16) imageCache.delete(imageCache.keys().next().value!);
  return cached;
};
const qrCache = new Map<string, Promise<HTMLImageElement>>();
function qrImage(id: string) {
  let cached = qrCache.get(id);
  if (cached) return cached;
  cached = QRCode.toDataURL(id, {
    margin: 4,
    width: 300,
    errorCorrectionLevel: "M",
    color: { dark: "#55c4ff", light: "#00000000" },
  })
    .then(img)
    .catch((error) => {
      qrCache.delete(id);
      throw error;
    });
  qrCache.set(id, cached);
  if (qrCache.size > 16) qrCache.delete(qrCache.keys().next().value!);
  return cached;
}
let cardFontReady: Promise<void> | undefined;
function loadCardFont() {
  return (cardFontReady ??= (async () => {
    const face = await new FontFace(
      "QNU Card Faustina",
      'url("/member-card/faustina-bold.ttf")',
      { weight: "700", style: "normal" },
    ).load();
    document.fonts.add(face);
  })());
}
/** inBan: bản in 1540 × 2280 px (77 × 114 mm), không có dấu xem trước. */
export async function drawCard(canvas: HTMLCanvasElement, m: CardMember, { inBan = false } = {}) {
  await loadCardFont();
  canvas.width = inBan ? 1540 : 770;
  canvas.height = inBan ? 2280 : 1140;
  const c = canvas.getContext("2d")!;
  const scale = canvas.width / 455,
    cardHeight = canvas.height / scale;
  c.scale(scale, scale);
  c.fillStyle = "white";
  c.fillRect(0, 0, 455, cardHeight);
  const polygon = (points: number[][], color: string) => {
    c.fillStyle = color;
    c.beginPath();
    points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.closePath();
    c.fill();
  };
  polygon(
    [
      [0, 0],
      [402, 0],
      [0, 326],
    ],
    "#dfedff",
  );
  polygon(
    [
      [0, 0],
      [298, 0],
      [0, 248],
    ],
    "#9fd4ff",
  );
  polygon(
    [
      [0, 0],
      [199, 0],
      [0, 167],
    ],
    "#4989c2",
  );
  polygon(
    [
      [0, cardHeight],
      [455, 389],
      [455, cardHeight],
    ],
    "#dcedff",
  );
  for (const [x, y, r, n] of [
    [18, 459, 67, 12],
    [427, 316, 28, 8],
    [313, 167, 43, 12],
  ]) {
    const pts = Array.from({ length: n * 2 }, (_, i) => {
      const a = (i * Math.PI) / n;
      return [
        x + Math.cos(a) * r * (i % 2 ? 0.75 : 1),
        y + Math.sin(a) * r * (i % 2 ? 0.75 : 1),
      ];
    });
    polygon(pts, "#e2f1ff");
  }
  // Preserve the original header and logos directly from the supplied reference.
  const reference = await img("/member-card/header.png");
  c.drawImage(reference, 0, 0, 455, 70, 0, 0, 455, 70);
  c.textAlign = "center";
  c.font = 'bold 39.5px "QNU Card Faustina"';
  c.lineWidth = 3;
  c.strokeStyle = "white";
  c.strokeText("THẺ THÀNH VIÊN", 227.5, 120);
  c.fillStyle = "red";
  c.fillText("THẺ THÀNH VIÊN", 227.5, 120);
  c.save();
  c.beginPath();
  c.arc(227.5, 285, 148, 0, Math.PI * 2);
  c.clip();
  c.fillStyle = "#edf3fa";
  c.fillRect(79, 137, 297, 297);
  const p = m.portrait ? await img(m.portrait).catch(() => null) : null;
  if (p) {
    const scale = Math.max(297 / p.width, 297 / p.height) * (m.zoom || 1);
    const w = p.width * scale,
      h = p.height * scale;
    // x, y = -1 đưa mép trái/trên của ảnh vào khung, 1 đưa mép phải/dưới vào khung
    c.drawImage(p, 79 + (297 - w) / 2 + ((w - 297) / 2) * (m.x || 0), 137 + (297 - h) / 2 + ((h - 297) / 2) * (m.y || 0), w, h);
  } else {
    c.fillStyle = "#c1d2e5";
    c.beginPath();
    c.arc(227.5, 250, 48, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.ellipse(227.5, 371, 92, 67, 0, 0, Math.PI * 2);
    c.fill();
  }
  if (!inBan) {
    const logo = await img("/member-card/seal.png");
    c.save();
    c.beginPath();
    c.arc(164, 395, 20, 0, Math.PI * 2);
    c.clip();
    c.globalAlpha = 0.26;
    c.drawImage(logo, 144, 375, 40, 40);
    c.restore();
    c.save();
    c.globalAlpha = 0.42;
    c.textAlign = "left";
    c.font = '700 14.5px "QNU Card Faustina"';
    c.lineWidth = 1.5;
    c.strokeStyle = "rgba(255,255,255,.85)";
    c.strokeText("BẢN XEM TRƯỚC", 194, 402);
    c.fillStyle = "#17488b";
    c.fillText("BẢN XEM TRƯỚC", 194, 402);
    c.restore();
  }
  c.restore();
  c.strokeStyle = "#17488b";
  c.lineWidth = 1.5;
  c.beginPath();
  c.arc(227.5, 285, 148, 0, Math.PI * 2);
  c.stroke();
  // Match the Canva type: Faustina Bold, name without tracking; information at 70/1000 em.
  const font = (size: number) => {
    c.font = `700 ${size}px "QNU Card Faustina"`;
  };
  let size = 34.5;
  font(size);
  while (c.measureText(m.name).width > 415 && size > 16) font(--size);
  c.save();
  c.fillStyle = "#ff0000";
  c.shadowColor = "rgba(255,255,255,.99)";
  c.shadowOffsetX = -size * 0.093;
  c.shadowOffsetY = -size * 0.078;
  c.shadowBlur = size * 0.106;
  c.fillText(m.name, 227.5, 470, 415);
  c.restore();
  const tracking = 0.07;
  const width = (text: string, size: number) => {
    font(size);
    return (
      Array.from(text).reduce((sum, ch) => sum + c.measureText(ch).width, 0) +
      Math.max(0, Array.from(text).length - 1) * size * tracking
    );
  };
  const trackedText = (text: string, x: number, y: number, size: number) => {
    font(size);
    c.save();
    c.textAlign = "left";
    c.fillStyle = "#000";
    c.shadowColor = "rgba(0,0,0,.325)";
    c.shadowOffsetY = size * 0.0375;
    c.shadowBlur = size * 0.1594;
    for (const ch of Array.from(text)) {
      c.fillText(ch, x, y);
      x += c.measureText(ch).width + size * tracking;
    }
    c.restore();
  };
  for (const [label, value, start, y] of [
    ["Chi hội:", formatMajor(m) || "Chưa cập nhật", 139, 514],
    ["Chức vụ:", m.role || "Chưa cập nhật", 146, 545],
    [
      "Thành viên:",
      `${/^\d+$/.test(m.team) ? "Tổ " + m.team : m.team || "Chưa cập nhật"}`,
      184,
      576,
    ],
  ] as [string, string, number, number][]) {
    const labelSize = 23.7;
    trackedText(label, 41, y, labelSize);
    const x = Math.max(start, 41 + width(label, labelSize) + 5);
    let valueSize = 23.7;
    while (width(value, valueSize) > 430 - x && valueSize > 13)
      valueSize -= 0.25;
    if (width(value, valueSize) > 430 - x) {
      c.save();
      c.translate(x, 0);
      c.scale((430 - x) / width(value, valueSize), 1);
      trackedText(value, 0, y, valueSize);
      c.restore();
    } else trackedText(value, x, y, valueSize);
  }
  polygon(
    [
      [0, 597],
      [297, 597],
      [455, 550],
      [455, cardHeight],
      [0, cardHeight],
    ],
    "#174d98",
  );
  polygon(
    [
      [0, cardHeight],
      [455, 550],
      [455, cardHeight],
    ],
    "#2d358c",
  );
  if (/^\d{10}$/.test(m.id))
    c.drawImage(await qrImage(m.id), 350, 570, 100, 100);
  return Boolean(p);
}
