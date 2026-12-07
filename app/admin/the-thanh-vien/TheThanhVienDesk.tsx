"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAdminUser } from "@/components/admin/FirebaseSessionGate";
import type { CardMember } from "@/lib/member-card";
import type { dsDangKyThe } from "@/lib/the-thanh-vien";
import base from "../sections.module.css";
import styles from "../web-phu/web-phu.module.css";
import s from "./the.module.css";

type DuLieu = Awaited<ReturnType<typeof dsDangKyThe>>;
type DangKy = DuLieu["ds"][number];
const TEN = { cho: "Chờ duyệt", duyet: "Đã duyệt", "tra-lai": "Đã trả lại" } as const;
const MAU = { cho: s.cho, duyet: s.duyet, "tra-lai": s.traLai } as const;
const time = (v: string) => (v ? new Date(v).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", timeZone: "Asia/Ho_Chi_Minh" }) : "");

async function call(body?: Record<string, unknown>, query = "") {
  const response = await fetch("/api/admin/the-thanh-vien" + query, { cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(result.error || "Chưa xử lý được. Bạn thử lại nhé.");
  return result;
}

/** Thẻ của một đăng kí, đã kèm ảnh. */
async function theCua(d: DangKy): Promise<CardMember> {
  const { anh, loai } = await call(undefined, "?anh=" + encodeURIComponent(d.hoSo));
  return { ...d.the, portrait: anh ? `data:${loai};base64,${anh}` : "", zoom: d.zoom, x: d.x, y: d.y };
}

export default function TheThanhVienDesk() {
  const user = useAdminUser();
  const allowed = user?.role === "Quản trị viên" || user?.role === "Tổ trưởng";
  const [data, setData] = useState<DuLieu | null>(null);
  const [loc, setLoc] = useState<keyof typeof TEN | "" | "chua-gui">("cho");
  const [chon, setChon] = useState<string | null>(null);
  const [phanHoi, setPhanHoi] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [inAnh, setInAnh] = useState<string[]>([]);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!allowed) return;
    let live = true;
    call().then(d => { if (live) setData(d); }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [allowed]);

  const dang = data?.ds.find(d => d.hoSo === chon) ?? null;
  useEffect(() => {
    if (!dang || !canvas.current) return;
    let live = true;
    const target = canvas.current;
    (async () => {
      const [{ drawCard }, the] = await Promise.all([import("@/lib/draw-member-card"), theCua(dang)]);
      const buffer = document.createElement("canvas");
      await drawCard(buffer, the);
      if (!live) return;
      target.width = buffer.width; target.height = buffer.height;
      target.getContext("2d")!.drawImage(buffer, 0, 0);
    })().catch(() => { if (live) setError("Chưa dựng được thẻ xem trước."); });
    return () => { live = false; };
  }, [dang]);

  useEffect(() => {
    if (!inAnh.length) return;
    document.body.classList.add("dang-in-the");
    const xong = () => { document.body.classList.remove("dang-in-the"); inAnh.forEach(u => URL.revokeObjectURL(u)); setInAnh([]); };
    window.addEventListener("afterprint", xong, { once: true });
    // Chờ mọi ảnh giải mã xong rồi mới mở hộp in
    const t = setTimeout(() => {
      void Promise.all([...document.querySelectorAll<HTMLImageElement>("." + s.printArea + " img")].map(i => i.decode().catch(() => {}))).then(() => window.print());
    }, 50);
    return () => { clearTimeout(t); window.removeEventListener("afterprint", xong); document.body.classList.remove("dang-in-the"); };
  }, [inAnh]);

  if (!user) return null;
  if (!allowed) return <p role="alert" className={base.error}>Chỉ quản trị viên hoặc tổ trưởng mở được trang này.</p>;

  const ds = data?.ds.filter(d => !loc || d.trangThai === loc) ?? [];
  const chuaGui = data?.chuaGui ?? [];
  const dem = (k: keyof typeof TEN) => data?.ds.filter(d => d.trangThai === k).length ?? 0;

  async function xuLy(viec: "duyet" | "tra-lai") {
    if (!dang) return;
    setBusy(true); setError(""); setNotice("");
    try { const r = await call({ viec, hoSo: dang.hoSo, phanHoi }); setData(r.duLieu); setNotice(`${r.thongBao} (${dang.the.name})`); setPhanHoi(""); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function inThe() {
    const can = data?.ds.filter(d => d.trangThai === "duyet") ?? [];
    if (!can.length) return setError("Chưa có thẻ nào đã duyệt để in.");
    setBusy(true); setError(""); setNotice("");
    try {
      const { drawCard } = await import("@/lib/draw-member-card");
      const anh: string[] = [];
      // Dựng lần lượt từng thẻ để không giữ nhiều canvas lớn cùng lúc
      for (const [i, d] of can.entries()) {
        setNotice(`Đang dựng thẻ ${i + 1}/${can.length}…`);
        const c = document.createElement("canvas");
        await drawCard(c, await theCua(d), { inBan: true });
        // JPEG chất lượng cao, giữ bằng đường dẫn tạm: nhẹ hơn nhiều so với PNG dạng chữ khi in cả trăm thẻ
        const blob = await new Promise<Blob | null>(xong => c.toBlob(xong, "image/jpeg", 0.95));
        if (!blob) throw Error("toBlob");
        anh.push(URL.createObjectURL(blob));
      }
      setNotice(`Đã dựng ${anh.length} thẻ. Trong hộp in chọn khổ A4, tỉ lệ 100% (không co giãn), hoặc Lưu thành PDF.`);
      setInAnh(anh);
    } catch { setError("Chưa dựng được thẻ để in. Bạn thử lại nhé."); }
    finally { setBusy(false); }
  }

  return <>
    <header className={base.header}><h1>{data && !data.admin ? `Thẻ thành viên Tổ ${data.to}` : "Thẻ thành viên"}</h1>
      <button type="button" className={base.primary} disabled={busy || !dem("duyet")} onClick={inThe}>In / lưu PDF thẻ đã duyệt ({dem("duyet")})</button></header>
    <p className={styles.hint}>Thành viên đăng kí trong khu thành viên. Thông tin trên thẻ lấy từ hồ sơ; nếu thành viên ghi chú chỗ sai, sửa hồ sơ ở Danh sách thành viên rồi mới duyệt. Duyệt thì ảnh mới thay ảnh chính của hồ sơ. PDF xếp 4 thẻ một trang A4, mỗi thẻ 77 × 114 mm.</p>
    {data && <p className={styles.hint}><strong>Đợt làm thẻ{data.dot.ten && ` (${data.dot.ten})`}: {data.dot.mo ? "đang mở đăng kí" : data.dot.chot ? "đã chốt danh sách" : "chưa mở đăng kí"}.</strong>{" "}
      {data.admin ? <>Mở, chốt đăng kí ở trang <a href="/admin/thu-tien">Thu tiền</a>, giống đăng ký áo.</> : "Thủ quỹ mở, chốt đăng kí ở trang Thu tiền."}
      {" "}Ai có dây trong kỳ (thành viên mới, thành viên cũ mua thêm dây) được tặng thẻ và bắt buộc làm thẻ; các bạn này gửi được cả khi đợt thẻ chưa mở.</p>}

    <div aria-live="polite">
      {notice && <p className={base.notice}>{notice}</p>}
      {error && <p role="alert" className={base.error}>{error}</p>}
      {!data && !error && <p role="status" className={base.empty}>Đang tải đăng kí…</p>}
    </div>

    {data && <>
      <div className={s.filters} role="group" aria-label="Lọc theo trạng thái">
        {(["cho", "duyet", "tra-lai"] as const).map(k => <button key={k} type="button" aria-pressed={loc === k} onClick={() => setLoc(k)}>{TEN[k]} ({dem(k)})</button>)}
        <button type="button" aria-pressed={loc === ""} onClick={() => setLoc("")}>Tất cả ({data.ds.length})</button>
        <button type="button" aria-pressed={loc === "chua-gui"} onClick={() => setLoc("chua-gui")}>Có dây, chưa gửi ({chuaGui.length})</button>
      </div>
      <div className={s.layout}>
        <div className={styles.card}>
          {loc === "chua-gui" ? (!chuaGui.length ? <p className={base.empty}>Ai có dây trong kỳ cũng đã gửi đăng kí thẻ.</p> : <>
            <p className={styles.meta}>Các bạn có dây trong kỳ nhưng chưa gửi đăng kí thẻ. Nhắc các bạn vào tab Thẻ ở khu thành viên để gửi ảnh.</p>
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{chuaGui.map(d => <li key={d.hoSo} className={s.item}>
              <strong>{d.the.name || d.the.id}</strong><span>{d.the.id} · Tổ {d.the.team || "?"} · {d.the.role}</span></li>)}</ul></>) :
          !ds.length ? <p className={base.empty}>Không có đăng kí nào ở mục này.</p> :
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{ds.map(d => <li key={d.hoSo}>
              <button type="button" className={s.item} aria-current={d.hoSo === chon} onClick={() => { setChon(d.hoSo); setPhanHoi(""); setNotice(""); }}>
                <strong>{d.the.name || d.the.id}<span className={`${s.badge} ${MAU[d.trangThai]}`}>{TEN[d.trangThai]}</span>{d.batBuoc && d.kyNay && <span className={`${s.badge} ${s.duyet}`}>Kèm dây</span>}{d.ghiChu && <span className={`${s.badge} ${s.cho}`}>Có ghi chú</span>}</strong>
                <span>{d.the.id} · Tổ {d.the.team || "?"} · {d.the.role} · gửi {time(d.guiLuc)}{d.anhMoi && " · ảnh mới"}</span>
              </button></li>)}</ul>}
        </div>
        <div className={styles.card}>
          {!dang ? <p className={base.empty}>Chọn một đăng kí để xem thẻ.</p> : <>
            <canvas ref={canvas} width={770} height={1140} className={s.canvas} aria-label={`Thẻ của ${dang.the.name}`} />
            {dang.ghiChu && <p className={s.note}><strong>Thành viên ghi chú:</strong> {dang.ghiChu}</p>}
            {dang.nguoiXuLy && <p className={styles.meta}>{TEN[dang.trangThai]} bởi {dang.nguoiXuLy} lúc {time(dang.xuLyLuc)}{dang.phanHoi && `: ${dang.phanHoi}`}</p>}
            <label className={styles.field}>Phản hồi cho thành viên (bắt buộc khi trả lại)
              <textarea maxLength={300} value={phanHoi} onChange={e => setPhanHoi(e.target.value)} placeholder="Ví dụ: Ảnh bị mờ, bạn chụp lại giúp nhé." /></label>
            <div className={styles.row}>
              <button type="button" className={base.primary} disabled={busy} onClick={() => xuLy("duyet")}>Duyệt thẻ</button>
              <button type="button" className={base.danger} disabled={busy} onClick={() => xuLy("tra-lai")}>Trả lại</button>
            </div>
          </>}
        </div>
      </div>
    </>}
    {/* eslint-disable-next-line @next/next/no-img-element -- ảnh thẻ dựng trong trình duyệt để in */}
    {inAnh.length > 0 && createPortal(<div className={s.printArea} aria-hidden="true">{inAnh.map((a, i) => <img key={i} src={a} alt="" />)}</div>, document.body)}
  </>;
}
