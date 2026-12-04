"use client";

import { useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";

// Màn hình QR cho thành viên tự quét. Mã đổi mỗi 30 giây, tính trên máy này bằng khóa của ca
// (người mở đã có quyền điểm danh), nên màn hình không phải hỏi máy chủ mỗi lần đổi mã.
const WEB_CHINH = process.env.NODE_ENV === "development" ? "http://localhost:3002" : "https://dtntnqnu.io.vn";
type Mo = { id: string; khoa: string; buocGiay: number; hetLuc: number };

async function goi(body: Record<string, unknown>) {
  const r = await fetch("/api/attendance/self-checkin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(d.error || "Chưa xử lý được. Bạn thử lại nhé.");
  return d;
}

async function maTheoBuoc(khoa: string, buoc: number) {
  const raw = new Uint8Array(khoa.match(/../g)!.map(h => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(String(buoc))));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 10);
}

/** tuMo: hiện QR ngay khi vào chế độ chiếu mã, không cần bấm thêm. */
export default function QrTuQuet({ activityId, sessionId, password, tuMo = false }: { activityId: string; sessionId: string; password: string; tuMo?: boolean }) {
  const [mo, setMo] = useState<Mo | null>(null);
  const [link, setLink] = useState("");
  const [conLai, setConLai] = useState(0);
  const [soLuot, setSoLuot] = useState<number | null>(null);
  const [loi, setLoi] = useState("");
  const [dang, setDang] = useState(false);
  const khung = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!tuMo) return;
    let song = true;
    goi({ viec: "mo", activityId, sessionId, password }).then(d => { if (song) setMo(d); }, (e: Error) => { if (song) setLoi(e.message); });
    return () => { song = false; };
  }, [tuMo, activityId, sessionId, password]);

  // Đổi mã theo bước thời gian
  useEffect(() => {
    if (!mo) return;
    let song = true, buocCu = -1;
    async function nhip() {
      const now = Date.now(), buoc = Math.floor(now / 1000 / mo!.buocGiay);
      setConLai(mo!.buocGiay - Math.floor(now / 1000) % mo!.buocGiay);
      if (now >= mo!.hetLuc) { setMo(null); setLoi("QR đã hết thời hạn mở (6 giờ). Bấm mở lại nếu ca vẫn đang diễn ra."); return; }
      if (buoc === buocCu) return;
      buocCu = buoc;
      const ma = await maTheoBuoc(mo!.khoa, buoc);
      if (song) setLink(`${WEB_CHINH}/dang-nhap?diem-danh=${mo!.id}.${buoc}.${ma}`);
    }
    void nhip();
    const hen = setInterval(() => void nhip(), 1000);
    return () => { song = false; clearInterval(hen); };
  }, [mo]);

  // Đếm số bạn đã tự điểm danh, mỗi 15 giây
  useEffect(() => {
    if (!mo) return;
    let song = true;
    const dem = () => { if (!document.hidden) goi({ viec: "dem", id: mo.id }).then(d => { if (song) { setSoLuot(d.soLuot); if (!d.dangMo) { setMo(null); setLoi("QR đã được đóng ở thiết bị khác."); } } }, () => {}); };
    dem();
    const hen = setInterval(dem, 15000);
    return () => { song = false; clearInterval(hen); };
  }, [mo]);

  async function batDau() {
    setDang(true); setLoi("");
    try { setMo(await goi({ viec: "mo", activityId, sessionId, password })); }
    catch (e) { setLoi((e as Error).message); }
    finally { setDang(false); }
  }
  async function dong() {
    if (!mo || !window.confirm("Đóng QR? Thành viên sẽ không tự điểm danh ca này được nữa, kể cả trên thiết bị khác đang hiện QR.")) return;
    setDang(true);
    try { await goi({ viec: "dong", id: mo.id }); setMo(null); setLink(""); setSoLuot(null); }
    catch (e) { setLoi((e as Error).message); }
    finally { setDang(false); }
  }
  const toanManHinh = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void khung.current?.requestFullscreen?.(); };

  return <section className="scanner-panel space-y-3" aria-labelledby="qr-tu-quet">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="qr-tu-quet" className="font-bold text-lg">QR cho thành viên tự quét</h2>
      {!mo ? <button type="button" className="scanner-btn" disabled={dang} onClick={batDau}>{dang ? "Đang mở…" : "Hiện QR"}</button>
        : <span className="flex flex-wrap gap-2">
          <button type="button" className="scanner-btn-secondary" onClick={toanManHinh}>Toàn màn hình</button>
          <button type="button" className="scanner-btn-secondary" disabled={dang} onClick={dong}>Đóng QR</button>
        </span>}
    </div>
    {loi && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-700">{loi}</p>}
    {!mo ? <p className="text-sm text-slate-500">{tuMo && !loi && "Đang mở mã QR… "}Dùng cho buổi đông người: chiếu QR lên màn hình, thành viên mở camera điện thoại quét rồi bấm Điểm danh trong khu thành viên. Mã đổi mỗi 30 giây nên ảnh chụp gửi cho người ở nhà sẽ không dùng được. Lượt tự quét vào cùng sổ với lượt quét ở trên, mỗi bạn chỉ được tính một lần.</p>
      : <div ref={khung} className="grid justify-items-center gap-3 rounded-2xl bg-white p-4 text-center">
        <p className="text-lg font-bold text-slate-800">Quét để điểm danh</p>
        {link ? <QRCodeSVG value={link} level="M" marginSize={4} title="Mã QR tự điểm danh" className="h-auto w-full max-w-[min(26rem,70vh)]" /> : <p>Đang tạo mã…</p>}
        <p className="text-base text-slate-700" aria-live="off">Mã mới sau <strong className="tabular-nums">{conLai}</strong> giây</p>
        <p role="status" className="text-base text-slate-700"><strong className="text-2xl scanner-accent">{soLuot ?? "…"}</strong> bạn đã tự điểm danh</p>
      </div>}
  </section>;
}
