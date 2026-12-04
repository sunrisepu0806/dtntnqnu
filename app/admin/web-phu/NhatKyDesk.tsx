"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useAdminUser } from "@/components/admin/FirebaseSessionGate";
import { WorkspaceIcon } from "@/components/admin/workspace-navigation";
import { searchKey } from "@/lib/search-text";
import type { BaiNhatKy, XemNhatKy } from "@/lib/web-phu";
import base from "../sections.module.css";
import styles from "./web-phu.module.css";

const QUYEN = ["Quản trị viên", "Trưởng ban Truyền thông"];
const ngayVN = (iso: string) => iso.split("-").reverse().join("/");
const homNay = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const time = (s: string) => new Date(s).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
const TRONG = { link: "", ngay: "", chuongTrinh: "", tieuDe: "", video: false };
type Form = typeof TRONG;

async function call(body?: Record<string, unknown>) {
  const response = await fetch("/api/admin/web-phu/nhat-ky", { cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(result.error || "Chưa xử lý được. Bạn thử lại nhé.");
  return result;
}

export default function NhatKyDesk() {
  const user = useAdminUser();
  const allowed = !!user && QUYEN.includes(user.role);
  const [data, setData] = useState<XemNhatKy | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Form>({ ...TRONG, ngay: homNay() });
  const [editing, setEditing] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null); // bài đang hỏi xác nhận xóa
  const [search, setSearch] = useState("");
  const [year, setYear] = useState("");
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!allowed) return;
    let live = true;
    call().then(d => { if (live) setData(d); }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [allowed]);

  async function send(body: Record<string, unknown>) {
    setBusy(true); setError(""); setNotice("");
    try { const r = await call(body); setData(r.duLieu); setNotice(r.thongBao); return true; }
    catch (e) { setError((e as Error).message); return false; }
    finally { setBusy(false); }
  }

  const years = useMemo(() => [...new Set((data?.bai ?? []).map(b => b.ngay.slice(0, 4)))], [data]);
  const shown = useMemo(() => {
    const q = searchKey(search.trim());
    return (data?.bai ?? []).filter(b => (!year || b.ngay.startsWith(year)) && (!q || searchKey(`${b.tieuDe} ${b.chuongTrinh}`).includes(q)));
  }, [data, search, year]);

  if (!user) return null;
  if (!allowed) return <p role="alert" className={base.error}>Chỉ quản trị viên hoặc Trưởng ban Truyền thông mở được trang này.</p>;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await send({ viec: editing ? "sua" : "them", id: editing, ...form })) { setForm({ ...TRONG, ngay: homNay() }); setEditing(null); }
  }
  function edit(b: BaiNhatKy) {
    setEditing(b.id); setAsking(null); setNotice(""); setError("");
    setForm({ link: b.link, ngay: b.ngay, chuongTrinh: b.chuongTrinh, tieuDe: b.tieuDe, video: b.video });
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  const set = (k: keyof Form) => (value: string | boolean) => setForm(f => ({ ...f, [k]: value }));

  return <>

    <div aria-live="polite">
      {notice && <p className={base.notice}>{notice}</p>}
      {error && <p role="alert" className={base.error}>{error}</p>}
      {!data && !error && <p role="status" className={base.empty}>Đang tải nhật ký…</p>}
    </div>

    {data && <>
      <form ref={formRef} noValidate onSubmit={submit} className={`${styles.card} ${editing ? styles.editing : ""}`}>
        <h2>{editing ? "Sửa bài" : "Thêm bài mới"}</h2>
        <p className={styles.hint}>Đăng bài lên fanpage trước, sau đó bấm “…” trên bài, chọn <strong>Sao chép liên kết</strong> và dán vào đây.</p>
        <label className={styles.field}>Link bài trên Facebook
          <input type="url" inputMode="url" required value={form.link} placeholder="https://www.facebook.com/DTNTNQNU/posts/…"
            onChange={e => { const link = e.target.value; setForm(f => ({ ...f, link, video: /\/(reel|videos|watch)\b|fb\.watch/.test(link) || (f.link ? f.video : false) })); }} /></label>
        <div className={styles.two}>
          <label className={styles.field}>Ngày đăng
            <input type="date" required value={form.ngay} max={homNay()} onChange={e => set("ngay")(e.target.value)} /></label>
          <label className={styles.field}>Chương trình
            <input type="text" list="goi-y-chuong-trinh" required maxLength={40} value={form.chuongTrinh} placeholder="Ví dụ: Mùa hè xanh" onChange={e => set("chuongTrinh")(e.target.value)} />
            <datalist id="goi-y-chuong-trinh">{data.goiY.map(c => <option key={c} value={c} />)}</datalist></label>
        </div>
        <label className={styles.field}>Tiêu đề hiện trên web
          <input type="text" required maxLength={150} value={form.tieuDe} placeholder="Ví dụ: Mùa hè xanh 2026 · Ngày 1 khởi đầu hành trình" onChange={e => set("tieuDe")(e.target.value)} />
          <small>{form.tieuDe.length}/150 ký tự. Viết ngắn, đủ ý, không cần dán cả bài.</small></label>
        <label className={styles.check}><input type="checkbox" checked={form.video} onChange={e => set("video")(e.target.checked)} /> Đây là video hoặc reel</label>
        <div className={styles.row}>
          <button type="submit" className={base.primary} disabled={busy}>{editing ? "Lưu thay đổi" : "Thêm bài"}</button>
          {editing && <button type="button" className={base.secondary} disabled={busy} onClick={() => { setEditing(null); setForm({ ...TRONG, ngay: homNay() }); }}>Thôi</button>}
        </div>
      </form>

      <div className={styles.card}>
        <div className={`${styles.row} ${styles.between}`}>
          <h2 style={{ margin: 0 }}>Nhật ký trên web ({data.bai.length} bài)</h2>
        </div>
        {data.bai.length === 0 ? <div className={base.empty}>
          <p style={{ margin: "0 0 8px" }}>Chưa có bài nào. Web chính đang hiện 52 bài có sẵn trong code. Nhập chúng vào đây để sửa, ẩn được và thêm bài mới tiếp theo.</p>
          <button type="button" className={base.primary} disabled={busy} onClick={() => void send({ viec: "nhap-co-san" })}>Nhập 52 bài có sẵn</button>
        </div> : <>
          <div className={base.toolbar} style={{ margin: "12px 0 0" }}>
            <label className={base.search}><WorkspaceIcon name="search" /><input type="search" aria-label="Tìm bài" placeholder="Tìm theo tiêu đề, chương trình" value={search} onChange={e => setSearch(e.target.value)} /></label>
            <select aria-label="Lọc theo năm" value={year} onChange={e => setYear(e.target.value)} className={styles.select}><option value="">Mọi năm</option>{years.map(y => <option key={y}>{y}</option>)}</select>
          </div>
          <ul className={styles.list}>{shown.map(b => <li key={b.id} className={b.an ? styles.hidden : ""}>
            <div className={styles.main}>
              <span className={styles.meta}>{ngayVN(b.ngay)} · {b.chuongTrinh}{b.video && " · Video"}{b.an && <strong className={styles.tag}>Đang ẩn</strong>}</span>
              <a href={b.link} target="_blank" rel="noopener noreferrer" className={styles.title}>{b.tieuDe}</a>
            </div>
            {asking === b.id
              ? <span className={styles.row}><span className={styles.meta}>Xóa hẳn bài này?</span>
                <button type="button" className={base.danger} disabled={busy} onClick={async () => { if (await send({ viec: "xoa", id: b.id })) setAsking(null); }}>Xóa</button>
                <button type="button" className={base.secondary} onClick={() => setAsking(null)}>Thôi</button></span>
              : <span className={styles.actions}>
                <button type="button" disabled={busy} onClick={() => edit(b)} aria-label={`Sửa ${b.tieuDe}`}>Sửa</button>
                <button type="button" disabled={busy} onClick={() => void send({ viec: "an", id: b.id, an: !b.an })} aria-label={`${b.an ? "Hiện" : "Ẩn"} ${b.tieuDe}`}>{b.an ? "Hiện lại" : "Ẩn"}</button>
                <button type="button" disabled={busy} onClick={() => setAsking(b.id)} aria-label={`Xóa ${b.tieuDe}`}>Xóa</button>
              </span>}
          </li>)}</ul>
          {!shown.length && <p className={base.empty}>Không có bài phù hợp.</p>}
        </>}
      </div>

      {data.nhatKy.length > 0 && <details className={styles.card}>
        <summary className={styles.summary}>Lịch sử thay đổi</summary>
        <ul className={styles.log}>{data.nhatKy.map((n, i) => <li key={i}><span>{time(n.luc)}</span> {n.viec}</li>)}</ul>
      </details>}
    </>}
  </>;
}
