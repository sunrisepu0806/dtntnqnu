"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useAdminUser } from "@/components/admin/FirebaseSessionGate";
import { WorkspaceIcon } from "@/components/admin/workspace-navigation";
import WorkspaceDialog from "@/components/admin/WorkspaceDialog";
import { searchKey } from "@/lib/search-text";
import styles from "../sections.module.css";

type Account = {
  id: string; mssv: string; name: string; group: string; email: string;
  disabled: boolean; hasPassword: boolean; missingMember: boolean; revision: number;
};
type Mail = { email: string; token: string; expiresAt: number; kind: "password" | "email" };
type Data = { accounts: Account[]; outbox: Mail[]; created?: number; skipped?: number };
type Mode = "add" | "all" | "edit" | "reset";

const THU = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_TEST_MODE === "true";
const MAIN_SITE = process.env.NODE_ENV === "development" ? "http://localhost:3002" : "https://dtntnqnu.io.vn";
const PAGE_SIZE = 25;
const empty = { id: "", mssv: "", email: "", disabled: false, revision: 0 };

async function request(body?: Record<string, unknown>, signal?: AbortSignal): Promise<Data> {
  const response = await fetch("/api/admin/member-accounts", { signal, cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(result.error || "Chưa xử lý được tài khoản.");
  return result;
}

const state = (a: Account) => a.missingMember ? "Không còn hồ sơ" : a.disabled ? "Đã khóa" : a.hasPassword ? "Đang hoạt động" : "Chưa đổi mật khẩu";

export default function MemberAccounts() {
  const user = useAdminUser();
  const allowed = user?.role === "Quản trị viên";
  const [data, setData] = useState<Data | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(1);
  const [mode, setMode] = useState<Mode | null>(null);
  const [draft, setDraft] = useState(empty);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    request(undefined, controller.signal).then(result => {
      if (!controller.signal.aborted) { setData(result); setLoadError(""); }
    }).catch(cause => { if (!controller.signal.aborted) setLoadError(cause.message); });
    return () => controller.abort();
  }, [allowed, attempt]);

  const matches = useMemo(() => {
    const q = searchKey(search);
    return (data?.accounts || []).filter(a => (!filter || state(a) === filter) &&
      searchKey([a.mssv, a.name, a.email].join(" ")).includes(q))
      .sort((a, b) => a.name.localeCompare(b.name, "vi") || a.mssv.localeCompare(b.mssv));
  }, [data, search, filter]);
  const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const saved = data?.accounts.find(a => a.id === draft.id);

  function open(account?: Account) {
    setDraft(account ? { id: account.id, mssv: account.mssv, email: account.email, disabled: account.disabled, revision: account.revision } : empty);
    setError(""); setNotice(""); setMode(account ? "edit" : "add");
  }
  async function send(body: Record<string, unknown>, done: string | ((result: Data) => string)) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setError("");
    try {
      const result = await request(body);
      setData(result);
      setNotice(typeof done === "string" ? done : done(result)); setMode(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Chưa lưu được thay đổi."); }
    finally { lock.current = false; setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { id, mssv, email, disabled, revision } = draft;
    if (mode === "all") void send({ action: "create-missing" }, ({ created = 0, skipped = 0 }) =>
      (created ? `Đã tạo ${created} tài khoản.` : "Không có tài khoản nào được tạo thêm.") +
      (skipped ? ` Bỏ qua ${skipped} hồ sơ vì mã sinh viên sai, bị trùng hoặc hồ sơ vừa thay đổi.` : ""));
    else if (mode === "reset") void send({ action: "reset", id }, `Đã đặt lại mật khẩu của ${saved?.name || mssv} về mã sinh viên.`);
    else if (mode === "add") void send({ action: "create", mssv, email }, "Đã tạo tài khoản. Mật khẩu lần đầu là mã sinh viên.");
    else void send({ action: "update", id, email, disabled, revision }, "Đã lưu. Nếu có thay đổi, thành viên cần đăng nhập lại.");
  }

  if (!allowed) return <p role="alert">Chỉ quản trị viên có quyền mở trang này.</p>;
  return <section className={styles.page}>
    <header className={styles.header}><div><h1>Tài khoản thành viên</h1><p>{THU ? "Bản thử, dùng dữ liệu giả" : "Thành viên đăng nhập ở dtntnqnu.io.vn/dang-nhap"}{data && ` · ${data.accounts.length} tài khoản`}</p></div>
      <div className={styles.actions}><button className={styles.secondary} disabled={!data} onClick={() => { setError(""); setNotice(""); setMode("all"); }}>Tạo cho tất cả</button>
        <button className={styles.primary} disabled={!data} onClick={() => open()}>Tạo tài khoản</button></div></header>
    <div className={styles.toolbar}><label className={styles.search}><WorkspaceIcon name="search" /><input type="search" aria-label="Tìm tài khoản thành viên" placeholder="Tên, mã số sinh viên hoặc email" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></label>
      <select aria-label="Lọc tài khoản" value={filter} onChange={e => { setFilter(e.target.value); setPage(1); }}><option value="">Tất cả trạng thái</option>
        {["Đang hoạt động", "Chưa đổi mật khẩu", "Đã khóa", "Không còn hồ sơ"].map(s => <option key={s}>{s}</option>)}</select></div>
    {loadError ? <p className={styles.error} role="alert">{loadError} <button className={styles.textButton} onClick={() => { setLoadError(""); setAttempt(n => n + 1); }}>Thử lại</button></p>
      : !data && <p role="status" className={styles.empty}>Đang tải tài khoản…</p>}
    {notice && <p role="status" className={styles.notice}>{notice}</p>}
    {data && <><ul className={styles.list}>{matches.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map(a =>
      <li key={a.id}><button className={styles.row} onClick={() => open(a)} aria-label={`Sửa tài khoản ${a.name || a.mssv}, ${a.mssv}`}>
        <span className={styles.identity}><span aria-hidden="true" className={styles.avatar}><WorkspaceIcon name="member" /></span>
          <span><strong>{a.name || a.mssv}</strong><small>{a.mssv}</small>{a.email && <small>{a.email}</small>}</span></span>
        <span>{state(a)}</span>
        <span className={styles.optional}>{a.group && `Tổ ${a.group}`}</span>
        <span className={styles.arrow}><WorkspaceIcon name="next" /></span></button></li>)}</ul>
      {!matches.length && <p className={styles.empty}>{data.accounts.length ? "Không tìm thấy tài khoản phù hợp." : "Chưa có tài khoản nào."}</p>}
      <div className={styles.footer}><span>{matches.length} tài khoản phù hợp</span>
        {pages > 1 && <nav className={styles.actions} aria-label="Trang danh sách tài khoản"><button className={styles.secondary} disabled={current === 1} onClick={() => setPage(current - 1)}>Trước</button>
          <span>{current} / {pages}</span><button className={styles.secondary} disabled={current === pages} onClick={() => setPage(current + 1)}>Sau</button></nav>}</div>
      {THU && <section className={styles.preview} aria-labelledby="hop-thu-thu">
        <h2 id="hop-thu-thu" className={styles.subheading}>Hộp thư thử</h2>
        <p className={styles.muted}>Không có email nào được gửi đi. Khi dùng thật, chỉ chủ email nhận được link, quản trị viên không xem được.</p>
        {data.outbox.length ? <ul className={styles.list}>{data.outbox.map(mail => <li key={mail.token} className={styles.option}>
          <span><WorkspaceIcon name="link" /></span><span>{mail.email}<small>{mail.kind === "email" ? "Xác nhận email" : "Đặt mật khẩu"} · dùng một lần, hết hạn lúc {new Date(mail.expiresAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}</small></span>
          <a className={styles.secondary} href={`${MAIN_SITE}/dang-nhap#${mail.kind === "email" ? "xac-nhan-email" : "dat-mat-khau"}=${mail.token}`} target="_blank" rel="noopener noreferrer" aria-label={`Mở link của ${mail.email} trong tab mới`}>Mở link</a></li>)}</ul>
          : <p className={styles.empty}>Không có link nào còn hạn.</p>}
        <button className={styles.textButton} onClick={() => setAttempt(n => n + 1)}><WorkspaceIcon name="refresh" />Tải lại</button>
      </section>}</>}
    {mode && <WorkspaceDialog key={mode} title={mode === "add" ? "Tạo tài khoản thành viên" : mode === "all" ? "Tạo tài khoản cho tất cả" : mode === "reset" ? "Đặt lại mật khẩu" : `Tài khoản của ${saved?.name || draft.mssv}`} busy={busy} onDismiss={() => setMode(null)}>
      <form onSubmit={submit}>
        {mode === "all" ? <p>Tạo tài khoản cho mọi thành viên chưa có. Tên đăng nhập và mật khẩu lần đầu đều là mã sinh viên. Thành viên phải đổi mật khẩu rồi mới xem được thông tin.</p>
        : mode === "reset" ? <p>Mật khẩu của <strong>{saved?.name || draft.mssv}</strong> ({draft.mssv}) sẽ trở về mã sinh viên. Tài khoản bị đăng xuất khỏi mọi thiết bị và phải đặt mật khẩu mới ở lần đăng nhập tới.</p>
        : <fieldset className={styles.fields} disabled={busy} style={{ border: 0, margin: 0, padding: 0 }}>
          <label className={styles.full}>Mã số sinh viên<input required readOnly={mode === "edit"} autoComplete="off" value={draft.mssv} onChange={e => setDraft({ ...draft, mssv: e.target.value })} />
            {mode === "add" && <small>Phải trùng với một hồ sơ trong danh sách thành viên.</small>}</label>
          <label className={styles.full}>Email (không bắt buộc)<input type="email" autoComplete="off" value={draft.email} onChange={e => setDraft({ ...draft, email: e.target.value })} />
            {mode === "add" && <small>Dùng để gửi link đặt lại mật khẩu. Thành viên cũng tự thêm được sau khi đăng nhập.</small>}</label>
          {mode === "edit" && <label className={`${styles.full} ${styles.option}`} style={{ display: "flex" }}><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={draft.disabled} onChange={e => setDraft({ ...draft, disabled: e.target.checked })} />
            <span><strong>Khóa tài khoản</strong><small>Thành viên bị đăng xuất khỏi mọi thiết bị.</small></span></label>}
        </fieldset>}
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div className={styles.actions}><button className={mode === "reset" ? styles.danger : styles.primary} disabled={busy}>{busy ? "Đang lưu…" : mode === "add" ? "Tạo tài khoản" : mode === "all" ? "Tạo cho tất cả" : mode === "reset" ? "Đặt lại mật khẩu" : "Lưu thay đổi"}</button>
          <button type="button" className={styles.secondary} disabled={busy} onClick={() => { setError(""); setMode(mode === "reset" ? "edit" : null); }}>Hủy</button>
          {mode === "edit" && saved?.hasPassword && <button type="button" className={styles.textButton} disabled={busy} onClick={() => { setError(""); setMode("reset"); }}>Đặt lại mật khẩu</button>}
          {mode === "edit" && saved?.email && !saved.disabled && !saved.missingMember && <button type="button" className={styles.textButton} disabled={busy}
            onClick={() => void send({ action: "link", id: draft.id }, THU ? "Đã tạo link mới trong hộp thư thử. Link cũ không dùng được nữa." : `Đã gửi link đặt mật khẩu tới ${saved.email}. Link cũ không dùng được nữa.`)}>Gửi link đặt mật khẩu qua email</button>}
        </div>
      </form>
    </WorkspaceDialog>}
  </section>;
}
