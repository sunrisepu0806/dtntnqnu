"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAdminUser } from "@/components/admin/FirebaseSessionGate";
import type { ThongBao, XemThongBao } from "@/lib/thong-bao";
import base from "../sections.module.css";
import styles from "../web-phu/web-phu.module.css";

const LOAI = { "hoat-dong": "Hoạt động", quy: "Quỹ", chung: "Chung" } as const;
const homNay = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const time = (s: string) => new Date(s).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", timeZone: "Asia/Ho_Chi_Minh" }).replace(/-/g, "/");
const ngayVN = (iso: string) => iso.split("-").reverse().join("/");
const TRONG = { tieuDe: "", noiDung: "", loai: "hoat-dong", pham: "", ghim: false, hetHan: "" };
type Form = typeof TRONG;

async function call(body?: Record<string, unknown>) {
  const response = await fetch("/api/admin/thong-bao", { cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(result.error || "Chưa xử lý được. Bạn thử lại nhé.");
  return result;
}

export default function ThongBaoDesk() {
  const user = useAdminUser();
  const allowed = user?.role === "Quản trị viên" || user?.role === "Tổ trưởng";
  const [data, setData] = useState<XemThongBao | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Form>(TRONG);
  const [editing, setEditing] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!allowed) return;
    let live = true;
    call().then(d => { if (live) { setData(d); if (!d.admin) setForm(f => ({ ...f, pham: d.to })); } }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [allowed]);

  if (!user) return null;
  if (!allowed) return <p role="alert" className={base.error}>Chỉ quản trị viên hoặc tổ trưởng mở được trang này.</p>;

  const moi = () => ({ ...TRONG, pham: data?.admin ? "" : data?.to ?? "" });
  async function send(body: Record<string, unknown>) {
    setBusy(true); setError(""); setNotice("");
    try { const r = await call(body); setData(r.duLieu); setNotice(r.thongBao); return true; }
    catch (e) { setError((e as Error).message); return false; }
    finally { setBusy(false); }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await send({ viec: editing ? "sua" : "them", id: editing, ...form, hetHan: form.hetHan || null })) { setForm(moi()); setEditing(null); }
  }
  function edit(t: ThongBao) {
    setEditing(t.id); setAsking(null); setNotice(""); setError("");
    setForm({ tieuDe: t.tieuDe, noiDung: t.noiDung, loai: t.loai, pham: t.pham, ghim: t.ghim, hetHan: t.hetHan ?? "" });
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  const set = (k: keyof Form) => (value: string | boolean) => setForm(f => ({ ...f, [k]: value }));
  const hom = homNay();

  return <>
    <header className={base.header}><h1>{data && !data.admin ? `Thông báo cho Tổ ${data.to}` : "Thông báo cho thành viên"}</h1></header>
    <p className={styles.hint}>Thành viên thấy thông báo ở mục Tổng quan của khu thành viên ngay sau khi đăng. {data && !data.admin && "Bạn đăng cho tổ mình; thông báo cả đội do ban điều hành đăng."}</p>

    <div aria-live="polite">
      {notice && <p className={base.notice}>{notice}</p>}
      {error && <p role="alert" className={base.error}>{error}</p>}
      {!data && !error && <p role="status" className={base.empty}>Đang tải thông báo…</p>}
    </div>

    {data && <>
      <form ref={formRef} noValidate onSubmit={submit} className={`${styles.card} ${editing ? styles.editing : ""}`}>
        <h2>{editing ? "Sửa thông báo" : "Đăng thông báo mới"}</h2>
        <label className={styles.field}>Tiêu đề
          <input type="text" required maxLength={80} value={form.tieuDe} placeholder="Ví dụ: Đổi giờ tập trung Chủ nhật xanh" onChange={e => set("tieuDe")(e.target.value)} />
          <small>{form.tieuDe.length}/80 ký tự</small></label>
        <label className={styles.field}>Nội dung
          <textarea required maxLength={600} value={form.noiDung} placeholder="Ghi rõ ngày, giờ, địa điểm, cần mang gì…" onChange={e => set("noiDung")(e.target.value)} />
          <small>{form.noiDung.length}/600 ký tự</small></label>
        <div className={styles.two}>
          <label className={styles.field}>Loại
            <select className={styles.select} value={form.loai} onChange={e => set("loai")(e.target.value)}>
              {Object.entries(LOAI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className={styles.field}>Gửi cho
            <select className={styles.select} value={form.pham} disabled={!data.admin} onChange={e => set("pham")(e.target.value)}>
              {data.admin ? <><option value="">Cả đội</option>{[1, 2, 3, 4, 5].map(n => <option key={n} value={String(n)}>Tổ {n}</option>)}</>
                : <option value={data.to ?? ""}>Tổ {data.to}</option>}</select></label>
        </div>
        <label className={styles.field}>Ẩn sau ngày (không bắt buộc)
          <input type="date" min={hom} value={form.hetHan} onChange={e => set("hetHan")(e.target.value)} />
          <small>Ví dụ thông báo đổi giờ cho buổi Chủ nhật thì chọn ngày Chủ nhật đó.</small></label>
        <label className={styles.check}><input type="checkbox" checked={form.ghim} onChange={e => set("ghim")(e.target.checked)} /> Ghim lên đầu</label>
        <div className={styles.row}>
          <button type="submit" className={base.primary} disabled={busy}>{editing ? "Lưu thay đổi" : "Đăng thông báo"}</button>
          {editing && <button type="button" className={base.secondary} disabled={busy} onClick={() => { setEditing(null); setForm(moi()); }}>Thôi</button>}
        </div>
      </form>

      <div className={styles.card}>
        <h2>Đã đăng ({data.ds.length})</h2>
        {!data.ds.length ? <p className={base.empty}>Chưa có thông báo nào.</p> :
          <ul className={styles.list}>{data.ds.map(t => {
            const het = !!t.hetHan && t.hetHan < hom;
            return <li key={t.id} className={t.an || het ? styles.hidden : ""}>
              <div className={styles.main}>
                <span className={styles.meta}>{time(t.luc)} · {LOAI[t.loai]} · {t.pham ? `Tổ ${t.pham}` : "Cả đội"}{t.hetHan && ` · ẩn sau ${ngayVN(t.hetHan)}`}
                  {t.ghim && <strong className={styles.tag}>Ghim</strong>}{t.an && <strong className={styles.tag}>Đang ẩn</strong>}{het && <strong className={styles.tag}>Hết hạn</strong>}</span>
                <span className={styles.title}>{t.tieuDe}</span>
                <span className={styles.meta} style={{ whiteSpace: "pre-line" }}>{t.noiDung}</span>
              </div>
              {asking === t.id
                ? <span className={styles.row}><span className={styles.meta}>Xóa hẳn thông báo này?</span>
                  <button type="button" className={base.danger} disabled={busy} onClick={async () => { if (await send({ viec: "xoa", id: t.id })) setAsking(null); }}>Xóa</button>
                  <button type="button" className={base.secondary} onClick={() => setAsking(null)}>Thôi</button></span>
                : <span className={styles.actions}>
                  <button type="button" disabled={busy} onClick={() => edit(t)} aria-label={`Sửa ${t.tieuDe}`}>Sửa</button>
                  <button type="button" disabled={busy} onClick={() => void send({ viec: "ghim", id: t.id, ghim: !t.ghim })} aria-label={`${t.ghim ? "Bỏ ghim" : "Ghim"} ${t.tieuDe}`}>{t.ghim ? "Bỏ ghim" : "Ghim"}</button>
                  <button type="button" disabled={busy} onClick={() => void send({ viec: "an", id: t.id, an: !t.an })} aria-label={`${t.an ? "Hiện" : "Ẩn"} ${t.tieuDe}`}>{t.an ? "Hiện lại" : "Ẩn"}</button>
                  <button type="button" disabled={busy} onClick={() => setAsking(t.id)} aria-label={`Xóa ${t.tieuDe}`}>Xóa</button>
                </span>}
            </li>;
          })}</ul>}
      </div>

      {data.nhatKy.length > 0 && <details className={styles.card}>
        <summary className={styles.summary}>Lịch sử thay đổi</summary>
        <ul className={styles.log}>{data.nhatKy.map((n, i) => <li key={i}><span>{time(n.luc)}</span> {n.viec}</li>)}</ul>
      </details>}
    </>}
  </>;
}
