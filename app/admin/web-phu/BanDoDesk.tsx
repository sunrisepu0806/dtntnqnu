"use client";

import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { KHUNG, chieu, huyen, lanCan } from "@/lib/ban-do-binh-dinh";
import type { DiemMoi, XemBanDo } from "@/lib/web-phu-ban-do";
import base from "../sections.module.css";
import styles from "./web-phu.module.css";

const time = (s: string) => new Date(s).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
const TRONG = { ten: "", ngay: "", noi: "", moTa: "", the: "", baiViet: "", chuThichAnh: "", ganDung: false, lat: NaN, lon: NaN, anh: null as string | null, anhThem: [] as string[] };
type Form = typeof TRONG;
const ANH_TOI_DA = 580 * 1024;

// Ngược với chieu(): từ điểm trên khung SVG ra vĩ độ, kinh độ
const G = { minLon: 108.60128171800005, maxLat: 14.703202373000067, kx: 0.9698325594238776, s: 707.1591085070253, pad: 30 };
const nguoc = (x: number, y: number) => ({ lat: G.maxLat - (y - G.pad) / G.s, lon: G.minLon + (x - G.pad) / (G.kx * G.s) });
const TAM_QN = chieu(13.752, 109.255);
const KHUNG_QN = `${TAM_QN.x - 70} ${TAM_QN.y - 125} 150 175`;

/** Thu nhỏ ảnh trong trình duyệt: cạnh dài tối đa 1600px, WebP (máy không hỗ trợ thì JPEG), dưới 580 KB. */
async function nenAnh(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw Error("Tệp này không phải ảnh.");
  const bmp = await createImageBitmap(file);
  for (const canh of [1600, 1280, 1000]) {
    const ty = Math.min(1, canh / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * ty); c.height = Math.round(bmp.height * ty);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    for (const q of [0.82, 0.7, 0.58]) {
      let blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/webp", q));
      if (!blob || blob.type !== "image/webp") blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", q));
      if (blob && blob.size <= ANH_TOI_DA) return blob;
    }
  }
  throw Error("Ảnh quá lớn, nén không đủ nhỏ. Bạn chọn ảnh khác nhé.");
}

async function call(body?: Record<string, unknown>) {
  const response = await fetch("/api/admin/web-phu/ban-do", { cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(result.error || "Chưa xử lý được. Bạn thử lại nhé.");
  return result;
}

function ChonViTri({ form, diem, onChon }: { form: Form; diem: DiemMoi[]; onChon: (lat: number, lon: number) => void }) {
  const [gan, setGan] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const co = Number.isFinite(form.lat);
  const p = co ? chieu(form.lat, form.lon) : null;
  const ty = gan ? 0.25 : 1;
  function bam(e: MouseEvent<SVGSVGElement>) {
    const m = svg.current?.getScreenCTM();
    if (!m) return;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    const { lat, lon } = nguoc(pt.x, pt.y);
    onChon(Math.round(lat * 1e5) / 1e5, Math.round(lon * 1e5) / 1e5);
  }
  return <div className={styles.map}>
    <div className={`${styles.row} ${styles.between}`} style={{ marginTop: 0 }}>
      <span className={styles.meta}>{co ? `Đã cắm ghim: ${form.lat.toFixed(4)}, ${form.lon.toFixed(4)}` : "Bấm vào bản đồ để cắm ghim."}</span>
      <button type="button" className={base.secondary} onClick={() => setGan(!gan)}>{gan ? "Xem cả tỉnh" : "Phóng to Quy Nhơn"}</button>
    </div>
    <svg ref={svg} viewBox={gan ? KHUNG_QN : `0 0 ${KHUNG.rong} ${KHUNG.cao}`} onClick={bam} role="img" aria-label="Bản đồ Bình Định, bấm để cắm ghim" className={styles.mapSvg}>
      <rect x={-500} y={-500} width={2000} height={2000} fill="#a9c4ef" />
      <g fill="#f3f8f3" stroke="#cfe3d3" strokeWidth={1 * ty}>{lanCan.map((h) => <path key={h.ten} d={h.d} />)}</g>
      <g>{huyen.map((h) => <path key={h.ten} d={h.d} fill="#d3def8" stroke="#fff" strokeWidth={2 * ty} />)}</g>
      {huyen.map((h) => <text key={h.ten} x={h.cx} y={h.cy} textAnchor="middle" fontSize={16 * ty} fill="#1f45b5" opacity=".6">{h.ten}</text>)}
      {diem.filter((d) => !d.an).map((d) => { const q = chieu(d.lat, d.lon); return <g key={d.id}><circle cx={q.x} cy={q.y} r={7 * ty} fill="#1f45b5" stroke="#fff" strokeWidth={2 * ty} /><text x={q.x} y={q.y - 10 * ty} textAnchor="middle" fontSize={12 * ty} fill="#1f45b5" fontWeight="700">{d.so}</text></g>; })}
      {p && <g transform={`translate(${p.x} ${p.y}) scale(${ty})`}><path d="M-7 -7 L7 7 M7 -7 L-7 7" stroke="#16883f" strokeWidth="5" strokeLinecap="round" /><circle cx="0" cy="-30" r="13" fill="#16883f" stroke="#fff" strokeWidth="3" /><path d="M0 -5 V-17" stroke="#16883f" strokeWidth="3.5" /></g>}
    </svg>
  </div>;
}

function Anh({ id, onBo, nhan }: { id: string; onBo: () => void; nhan: string }) {
  return <figure className={styles.thumb}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={`/api/public/anh/${id}`} alt={nhan} />
    <button type="button" onClick={onBo} aria-label={`Bỏ ${nhan.toLowerCase()}`}>Bỏ</button>
  </figure>;
}

export default function BanDoDesk() {
  const [data, setData] = useState<XemBanDo | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [dangTai, setDangTai] = useState(0);
  const [form, setForm] = useState<Form>(TRONG);
  const [editing, setEditing] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    let live = true;
    call().then((d) => { if (live) setData(d); }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, []);

  async function send(body: Record<string, unknown>) {
    setBusy(true); setError(""); setNotice("");
    try { const r = await call(body); setData(r.duLieu); setNotice(r.thongBao); return true; }
    catch (e) { setError((e as Error).message); return false; }
    finally { setBusy(false); }
  }

  async function taiLen(files: FileList | null, chinh: boolean) {
    const ds = [...(files ?? [])].slice(0, chinh ? 1 : 4 - form.anhThem.length);
    if (!ds.length) return;
    setError(""); setDangTai((n) => n + ds.length);
    for (const file of ds) {
      try {
        const blob = await nenAnh(file);
        const r = await fetch("/api/admin/web-phu/anh", { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
        const kq = await r.json().catch(() => ({}));
        if (!r.ok) throw Error(kq.error || "Chưa tải được ảnh.");
        setForm((f) => chinh ? { ...f, anh: kq.id } : { ...f, anhThem: [...f.anhThem, kq.id].slice(0, 4) });
      } catch (e) { setError(`${file.name}: ${(e as Error).message}`); }
      finally { setDangTai((n) => n - 1); }
    }
  }

  if (!data) return <div aria-live="polite">{error ? <p role="alert" className={base.error}>{error}</p> : <p role="status" className={base.empty}>Đang tải bản đồ…</p>}</div>;

  const set = (k: keyof Form) => (v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));
  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = { ...form, the: form.the.split(",").map((t) => t.trim()).filter(Boolean) };
    if (await send({ viec: editing ? "sua" : "them", id: editing, ...body })) { setForm(TRONG); setEditing(null); }
  }
  function edit(d: DiemMoi) {
    setEditing(d.id); setAsking(null); setNotice(""); setError("");
    setForm({ ten: d.ten, ngay: d.ngay, noi: d.noi, moTa: d.moTa, the: d.the.join(", "), baiViet: d.baiViet ?? "", chuThichAnh: d.chuThichAnh, ganDung: d.ganDung, lat: d.lat, lon: d.lon, anh: d.anh, anhThem: d.anhThem });
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  const soTiep = Math.max(data.soDau - 1, ...data.diem.map((d) => d.so)) + 1;

  return <>
    <div aria-live="polite">
      {notice && <p className={base.notice}>{notice}</p>}
      {error && <p role="alert" className={base.error}>{error}</p>}
    </div>

    <form ref={formRef} noValidate onSubmit={submit} className={`${styles.card} ${editing ? styles.editing : ""}`}>
      <h2>{editing ? "Sửa điểm đến" : `Thêm điểm đến #${soTiep}`}</h2>
      <p className={styles.hint}>Điểm 1–11 có sẵn trong web chính. Điểm mới hiện tiếp trên Bản đồ tình nguyện và có trang riêng /diemden/số.</p>
      <div className={styles.mapForm}>
        <ChonViTri form={form} diem={data.diem} onChon={(lat, lon) => setForm((f) => ({ ...f, lat, lon }))} />
        <div>
          <label className={styles.field}>Tên hoạt động
            <input type="text" maxLength={80} value={form.ten} onChange={(e) => set("ten")(e.target.value)} placeholder="Ví dụ: Mùa hè xanh 2027" /></label>
          <div className={styles.two}>
            <label className={styles.field}>Thời gian
              <input type="text" maxLength={40} value={form.ngay} onChange={(e) => set("ngay")(e.target.value)} placeholder="07–11.07.2027" /></label>
            <label className={styles.field}>Nơi đến
              <input type="text" maxLength={120} value={form.noi} onChange={(e) => set("noi")(e.target.value)} placeholder="Thôn, xã, huyện" /></label>
          </div>
          <label className={styles.field}>Mô tả ngắn
            <textarea maxLength={600} value={form.moTa} onChange={(e) => set("moTa")(e.target.value)} placeholder="Đội đã làm gì, cùng ai, ý nghĩa ra sao" />
            <small>{form.moTa.length}/600 ký tự</small></label>
          <label className={styles.field}>Thẻ (tối đa 3, cách nhau bằng dấu phẩy)
            <input type="text" maxLength={80} value={form.the} onChange={(e) => set("the")(e.target.value)} placeholder="Mùa hè xanh, Thiếu nhi, 2027" /></label>
          <label className={styles.field}>Link bài viết trên Facebook (không bắt buộc)
            <input type="url" inputMode="url" value={form.baiViet} onChange={(e) => set("baiViet")(e.target.value)} placeholder="https://www.facebook.com/DTNTNQNU/posts/…" /></label>
          <label className={styles.check}><input type="checkbox" checked={form.ganDung} onChange={(e) => set("ganDung")(e.target.checked)} /> Vị trí chỉ gần đúng (ghim theo huyện, không đúng chỗ)</label>
        </div>
      </div>

      <h3 className={styles.sub}>Ảnh</h3>
      <p className={styles.hint}>Ảnh được tự thu nhỏ trước khi tải lên. Chọn ảnh rõ mặt, không có thông tin riêng tư của bà con.</p>
      <div className={styles.photos}>
        <div>
          <span className={styles.meta}>Ảnh chính</span>
          {form.anh ? <Anh id={form.anh} nhan="Ảnh chính" onBo={() => set("anh")("")} />
            : <label className={styles.upload}>Chọn ảnh<input type="file" accept="image/*" onChange={(e) => { void taiLen(e.target.files, true); e.target.value = ""; }} /></label>}
          <label className={styles.field}>Chú thích ảnh chính
            <input type="text" maxLength={150} value={form.chuThichAnh} onChange={(e) => set("chuThichAnh")(e.target.value)} placeholder="Ai, đang làm gì, ở đâu" /></label>
        </div>
        <div>
          <span className={styles.meta}>Ảnh thêm ({form.anhThem.length}/4)</span>
          <div className={styles.thumbs}>
            {form.anhThem.map((id, i) => <Anh key={id} id={id} nhan={`Ảnh thêm ${i + 1}`} onBo={() => setForm((f) => ({ ...f, anhThem: f.anhThem.filter((x) => x !== id) }))} />)}
            {form.anhThem.length < 4 && <label className={styles.upload}>Thêm ảnh<input type="file" accept="image/*" multiple onChange={(e) => { void taiLen(e.target.files, false); e.target.value = ""; }} /></label>}
          </div>
        </div>
      </div>
      {dangTai > 0 && <p role="status" className={styles.hint}>Đang nén và tải {dangTai} ảnh…</p>}
      <div className={styles.row}>
        <button type="submit" className={base.primary} disabled={busy || dangTai > 0}>{editing ? "Lưu thay đổi" : "Thêm điểm đến"}</button>
        {editing && <button type="button" className={base.secondary} disabled={busy} onClick={() => { setEditing(null); setForm(TRONG); }}>Thôi</button>}
      </div>
    </form>

    <div className={styles.card}>
      <h2>Điểm đến đã thêm ({data.diem.length})</h2>
      {data.diem.length === 0 ? <p className={base.empty}>Chưa có điểm mới. Bản đồ web chính đang hiện 11 điểm có sẵn.</p>
        : <ul className={styles.list}>{data.diem.map((d) => <li key={d.id} className={d.an ? styles.hidden : ""}>
          <div className={styles.main}>
            <span className={styles.meta}>#{d.so} · {d.ngay} · {d.noi}{d.an && <strong className={styles.tag}>Đang ẩn</strong>}</span>
            <span className={styles.title}>{d.ten}</span>
          </div>
          {asking === d.id
            ? <span className={styles.row}><span className={styles.meta}>Xóa hẳn điểm này và ảnh của nó?</span>
              <button type="button" className={base.danger} disabled={busy} onClick={async () => { if (await send({ viec: "xoa", id: d.id })) setAsking(null); }}>Xóa</button>
              <button type="button" className={base.secondary} onClick={() => setAsking(null)}>Thôi</button></span>
            : <span className={styles.actions}>
              <button type="button" disabled={busy} onClick={() => edit(d)} aria-label={`Sửa ${d.ten}`}>Sửa</button>
              <button type="button" disabled={busy} onClick={() => void send({ viec: "an", id: d.id, an: !d.an })} aria-label={`${d.an ? "Hiện" : "Ẩn"} ${d.ten}`}>{d.an ? "Hiện lại" : "Ẩn"}</button>
              <button type="button" disabled={busy} onClick={() => setAsking(d.id)} aria-label={`Xóa ${d.ten}`}>Xóa</button>
            </span>}
        </li>)}</ul>}
    </div>

    {data.nhatKy.length > 0 && <details className={styles.card}>
      <summary className={styles.summary}>Lịch sử thay đổi bản đồ</summary>
      <ul className={styles.log}>{data.nhatKy.map((n, i) => <li key={i}><span>{time(n.luc)}</span> {n.viec}</li>)}</ul>
    </details>}
  </>;
}
