"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useAdminUser } from "@/components/admin/FirebaseSessionGate";
import { WorkspaceIcon } from "@/components/admin/workspace-navigation";
import { HUONG_DAN_MAC_DINH, HUONG_DAN_TOI_DA, KHOAN, SIZE, TEN_KHOAN, TEN_KIEU, type Gia, type KieuAo, type Khoan } from "@/lib/fee-logic";
import type { FeeView, GroupFeeView } from "@/lib/fees";
import { searchKey } from "@/lib/search-text";
import base from "../sections.module.css";
import styles from "./fees.module.css";

type Member = FeeView["thanhVien"][number];
type Term = NonNullable<FeeView["ky"]>;
type Send = (body: Record<string, unknown>) => Promise<boolean>;

const PAGE = 30;
// Bản thử trên máy: có nhãn thử và nút xóa sổ. Web thật thu tiền thật nên không có hai thứ này.
const THU = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_TEST_MODE === "true";
const money = (n: number) => n.toLocaleString("vi-VN") + "đ";
const time = (s: string) => new Date(s).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
const TERM_STATE = { nhap: "Bản nháp, chưa thu", mo: "Đang mở thu", dong: "Đã đóng thu" };
const STEPS = ["Tạo kỳ thu", "Mở đăng ký áo, dây", "Chốt danh sách gửi xưởng", "Nhập giá, mở thu", "Tổ trưởng thu tiền"];

/** Danh sách áo theo kiểu và size, tạo ngay trong trình duyệt để gửi xưởng. Ô chữ ghi dạng chữ, không thành công thức. */
async function exportSizes(term: Term, members: Member[]) {
  const { Workbook } = await import("exceljs");
  const book = new Workbook(), sheet = book.addWorksheet("Đăng ký áo");
  sheet.addRow([`Đăng ký áo, dây ${term.ten}${term.chotSize ? " (đã chốt)" : " (chưa chốt)"}`]).font = { bold: true };
  sheet.addRow([]);
  sheet.addRow(["Họ và tên", "Mã sinh viên", "Tổ", "Thành viên", "Kiểu áo", "Size", "Dây", "Đã đóng tiền"]).font = { bold: true };
  const hasDay = (m: Member) => m.khoan.some(k => k.khoan === "day");
  const rows = members.filter(m => !m.nghi && (m.coAo || hasDay(m))).sort((a, b) => (a.ao?.kieu ?? "z").localeCompare(b.ao?.kieu ?? "z") || (a.ao?.size ?? "").localeCompare(b.ao?.size ?? "") || a.ten.localeCompare(b.ten, "vi"));
  for (const m of rows) sheet.addRow([m.ten, m.mssv, m.group ? `Tổ ${m.group}` : "", m.loai === "moi" ? "Mới" : "Cũ, mua thêm", m.coAo ? (m.ao ? TEN_KIEU[m.ao.kieu] : "Chưa chọn") : "Không mua", m.ao?.size ?? "", hasDay(m) ? "Có" : "", term.trangThai === "nhap" ? "Chưa thu" : m.dongDu ? "Đã đóng" : m.daNop > 0 ? `Đã đóng ${m.daTich.map(k => TEN_KHOAN[k].toLowerCase()).join(", ")}` : "Chưa đóng"]);
  [26, 14, 8, 14, 10, 8, 6, 14].forEach((width, i) => { sheet.getColumn(i + 1).width = width; });
  const url = URL.createObjectURL(new Blob([await book.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url; a.download = `dang-ky-ao-day-${term.so}.xlsx`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function status(m: Member) {
  if (m.nghi) return "Nghỉ kỳ này";
  if (m.dongDu) return "Đã đóng đủ";
  if (m.daNop > 0) return "Đã đóng một phần";
  return m.dangKiemTra ? "Đang kiểm tra" : "Chưa đóng";
}

async function call(body?: Record<string, unknown>, term?: number) {
  const response = await fetch("/api/admin/fees" + (term && !body ? `?ky=${term}` : ""), { cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(result.error || "Chưa xử lý được. Bạn thử lại nhé.");
  return result;
}

/** Giá nhập theo báo giá của xưởng. Phải lưu rồi mới mở thu, để không chốt nhầm giá chưa lưu. */
function Prices({ term, data, send, busy }: { term: Term; data: FeeView; send: Send; busy: boolean }) {
  const [text, setText] = useState(() => Object.fromEntries(KHOAN.map(k => [k, term.gia[k] ? String(term.gia[k]) : ""])) as Record<Khoan, string>);
  const [note, setNote] = useState(term.huongDan || HUONG_DAN_MAC_DINH);
  const price = Object.fromEntries(KHOAN.map(k => [k, Number(text[k])])) as Gia;
  const unsaved = KHOAN.some(k => price[k] !== term.gia[k]);
  const extra = (k: Khoan) => data.tongHop!.khoan.find(x => x.khoan === k)!.muaThem;
  function save(event: FormEvent) {
    event.preventDefault();
    void send({ viec: "dat-gia", ky: term.so, gia: price });
  }
  async function open() {
    const t = data.tongHop!;
    if (!note.trim()) return;
    if (!window.confirm(`Chốt giá và mở thu ${term.ten}?\n\n${t.dem.moi} thành viên mới: ${money(term.gia.ao + term.gia.day + term.gia.quy)} mỗi bạn\n${t.dem.cu} thành viên cũ: ${money(term.gia.quy)} mỗi bạn, cộng áo hoặc dây nếu đã đăng ký (áo ${extra("ao")}, dây ${extra("day")})\nTổng phải thu: ${money(t.phaiThu)}\n\nKhi đã có người nộp tiền thì không đổi giá được nữa.`)) return;
    // Luôn thu thủ công qua tổ trưởng; lưu lời nhắn trước rồi mới mở thu
    if (term.cachThu !== "thu-cong" || note.trim() !== term.huongDan) { if (!await send({ viec: "cach-thu", ky: term.so, cach: "thu-cong", huongDan: note })) return; }
    void send({ viec: "mo-thu", ky: term.so });
  }
  return <form onSubmit={save} noValidate>
    <div className={styles.prices}>
      {KHOAN.map(k => <label key={k}>{TEN_KHOAN[k]} (đồng)
        <input inputMode="numeric" autoComplete="off" placeholder="Chưa có giá" value={text[k] && Number(text[k]).toLocaleString("vi-VN")}
          onChange={e => setText({ ...text, [k]: e.target.value.replace(/\D/g, "").slice(0, 8) })} />
        <small>{k === "quy" ? "Ai cũng đóng" : "Mới bắt buộc, cũ nếu đăng ký"}</small></label>)}
    </div>
    <p className={styles.note}>Thành viên mới đóng <strong className={styles.money}>{KHOAN.every(k => price[k] > 0) ? money(price.ao + price.day + price.quy) : "(chưa đủ giá)"}</strong>. Thành viên cũ đóng <strong className={styles.money}>{price.quy ? money(price.quy) : "(chưa có giá)"}</strong>, cộng áo hoặc dây nếu đã đăng ký. Áo một giá cho mọi size.</p>
    <label className={styles.field}>Lời nhắn hiện cho thành viên
      <textarea maxLength={HUONG_DAN_TOI_DA} value={note} onChange={e => setNote(e.target.value)} style={{ minHeight: 64 }} /></label>
    <div className={styles.row} style={{ marginTop: 12 }}>
      {unsaved
        ? <button type="submit" className={base.primary} disabled={busy}>Lưu giá</button>
        : <button type="button" className={base.primary} disabled={busy || term.thieuGia.length > 0 || !note.trim()} onClick={() => void open()}>Chốt giá và mở thu</button>}
    </div>
    {!unsaved && term.thieuGia.length > 0 && <p className={styles.hint}>Nhập đủ giá {term.thieuGia.map(k => TEN_KHOAN[k].toLowerCase()).join(", ")} rồi bấm Lưu giá.</p>}
    {unsaved && <p className={styles.hint}>Bấm Lưu giá, sau đó nút Chốt giá và mở thu sẽ hiện ra.</p>}
  </form>;
}

/** Dán mã sinh viên của thành viên mới. Mới thì bắt buộc đóng áo, dây, quỹ. */
function NewMembers({ term, send, busy, open = false }: { term: Term; send: Send; busy: boolean; open?: boolean }) {
  const [list, setList] = useState("");
  return <details className={styles.more} open={open}>
    <summary>Có thành viên mới? Dán mã sinh viên</summary>
    <form noValidate onSubmit={async e => { e.preventDefault(); if (await send({ viec: "danh-dau-moi", ky: term.so, danhSach: list })) setList(""); }}>
      <label className={styles.field}>Mỗi mã một dòng hoặc cách nhau bằng dấu phẩy{term.maKy && ". Kỳ vào Đội trong hồ sơ cũng được ghi lại"}
        <textarea value={list} onChange={e => setList(e.target.value)} placeholder="Ví dụ: 4551050001, 4551050002" /></label>
      <button type="submit" className={base.secondary} disabled={busy || !list.trim()} style={{ marginTop: 8 }}>Đánh dấu là thành viên mới</button>
    </form>
  </details>;
}

/** Bảng số áo theo kiểu, size. */
function SizeTable({ data }: { data: FeeView }) {
  const a = data.aoTheoSize!;
  return <div style={{ overflowX: "auto" }}>
    <table className={styles.sizes}>
      <caption className="sr-only">Số áo theo kiểu và size</caption>
      <tbody>{(Object.keys(SIZE) as KieuAo[]).map(k => <tr key={k}>
        <th scope="row">{TEN_KIEU[k]}</th>
        {SIZE[k].map(size => <td key={size}><span>{size}</span><strong>{a.count[k][size]}</strong></td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

/** Tiền tổ trưởng đang giữ theo từng tổ. Thủ quỹ nhận tiền thì bấm Đã nhận, các mục đó bị khóa. */
function TeamCash({ term, version }: { term: Term; version: string }) {
  const [rows, setRows] = useState<GroupFeeView["theoTo"] | null>(null);
  const [msg, setMsg] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    fetch(`/api/admin/fees/to?ky=${term.so}`, { cache: "no-store" }).then(r => r.json()).then((d: GroupFeeView) => { if (live) setRows(d.theoTo ?? []); }, () => { if (live) setErr("Chưa tải được tiền theo tổ."); });
    return () => { live = false; };
  }, [term.so, version]);
  async function receive(to: string, tien: number) {
    if (!window.confirm(`Xác nhận đã nhận ${money(tien)} từ tổ ${to}? Sau đó tổ trưởng không bỏ tích các mục này được nữa.`)) return;
    setBusy(true); setErr(""); setMsg("");
    try {
      const r = await fetch("/api/admin/fees/to", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ viec: "nhan-tien", ky: term.so, toNhan: to }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw Error(d.error || "Chưa xử lý được.");
      setRows(d.duLieu.theoTo); setMsg(d.thongBao);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return <>
    <h3>Tiền từng tổ</h3>
    <p className={styles.hint} style={{ marginTop: 0 }}>Tổ trưởng tích Dây · Áo · Quỹ trong danh sách tổ khi nhận tiền của thành viên. Khi tổ trưởng đưa tiền cho bạn, bấm Đã nhận.</p>
    {msg && <p className={styles.hint} style={{ color: "#17603a" }}>{msg}</p>}
    {err && <p role="alert" className={styles.hint} style={{ color: "#a93638" }}>{err}</p>}
    {!rows ? <p className={styles.hint}>Đang tải…</p> : <ul className={styles.lines} style={{ marginTop: 8 }}>{rows.filter(x => x.to || x.soNguoi).map(x => <li key={x.to || "khac"} className={styles.member}>
      <span><strong>{x.to ? `Tổ ${x.to}` : "Chưa xếp tổ"}</strong> <span className={styles.meta}>· {x.du}/{x.soNguoi} bạn đóng đủ · đã đưa thủ quỹ {money(x.tienTich - x.tienGiu)} · còn thu {money(x.conLai)}</span></span>
      <span className={styles.row}>{x.tienGiu > 0 && x.to
        ? <button type="button" className={base.primary} disabled={busy} onClick={() => void receive(x.to, x.tienGiu)}>Đã nhận {money(x.tienGiu)}</button>
        : <span className={styles.meta}>Tổ trưởng không giữ tiền</span>}</span>
    </li>)}</ul>}
  </>;
}

function Facts({ items }: { items: [string, string][] }) {
  return <dl className={styles.facts}>{items.map(([k, v]) => <div key={k} className={styles.fact}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

export default function FeeDesk() {
  const user = useAdminUser();
  const allowed = user?.role === "Quản trị viên";
  const [data, setData] = useState<FeeView | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("");
  const [state, setState] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [newTerm, setNewTerm] = useState("");
  const [manual, setManual] = useState(false);
  const [skipReg, setSkipReg] = useState(0);
  const [editing, setEditing] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!allowed) return;
    let stop = false;
    call().then(result => { if (!stop) setData(result); }).catch(cause => { if (!stop) setError(cause.message); });
    return () => { stop = true; };
  }, [allowed]);

  async function run(work: () => Promise<void>) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true); setError(""); setNotice("");
    try { await work(); return true; } catch (cause) { setError(cause instanceof Error ? cause.message : "Chưa xử lý được."); return false; } finally { lock.current = false; setBusy(false); }
  }
  const send: Send = body => run(async () => { const r = await call(body); setData(r.duLieu); setNotice(r.thongBao); });
  const showTerm = (so: number) => run(async () => { setData(await call(undefined, so)); setShown(PAGE); });

  const matches = useMemo(() => {
    const q = searchKey(search);
    return (data?.thanhVien ?? []).filter(m => (!kind || m.loai === kind) && (!state || (state === "Chưa chọn size" ? m.coAo && !m.ao : status(m) === state)) && searchKey(`${m.ten} ${m.mssv}`).includes(q))
      .sort((a, b) => a.ten.localeCompare(b.ten, "vi", { numeric: true }));
  }, [data, search, kind, state]);

  if (!allowed) return <p role="alert">Chỉ quản trị viên có quyền mở trang này.</p>;
  const term = data?.ky, totals = data?.tongHop, draft = term?.trangThai === "nhap";
  const payers = (data?.thanhVien ?? []).filter(m => !m.nghi);
  const pending = (data?.giaoDich ?? []).filter(g => g.trangThai === "can-kiem-tra" && !g.daXem);
  const debts = (data?.cacKy ?? []).filter(k => k.so !== term?.so && k.conNo > 0);
  const sizes = data?.aoTheoSize;
  // Bước đang làm: 0 tạo kỳ, 1 mở đăng ký, 2 chờ đăng ký rồi chốt, 3 nhập giá, 4 đang thu, 5 đã đóng thu
  const step = !term ? 0 : term.trangThai === "dong" ? 5 : term.trangThai === "mo" ? 4
    : term.chotSize || skipReg === term.so ? 3 : term.dangKy ? 2 : 1;
  const showMissing = () => { setState("Chưa chọn size"); setShown(PAGE); listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); };

  const createForm = data && <form noValidate className={styles.row} style={{ marginTop: 12 }} onSubmit={async e => {
    e.preventDefault();
    const hocKy = manual ? undefined : newTerm || data.hocKyTiep[0]?.ma;
    if (await send(hocKy ? { viec: "tao-ky", hocKy } : { viec: "tao-ky", ten: newTerm })) setNewTerm("");
  }}>
    {manual ? <label className={styles.field} style={{ flex: "1 1 220px", marginTop: 0 }}>Tên kỳ
      <input type="text" maxLength={60} value={newTerm} onChange={e => setNewTerm(e.target.value)} placeholder="Ví dụ: Đợt thu bổ sung" /></label>
      : <label className={styles.field} style={{ flex: "1 1 220px", marginTop: 0 }}>Học kỳ
        <select value={newTerm || data.hocKyTiep[0]?.ma || ""} onChange={e => setNewTerm(e.target.value)}>{data.hocKyTiep.map(k => <option key={k.ma} value={k.ma}>{k.ten}</option>)}</select></label>}
    <button type="submit" className={base.primary} disabled={busy} style={{ alignSelf: "end", minHeight: 40 }}>Tạo kỳ</button>
    <p className={styles.hint} style={{ flexBasis: "100%" }}>Ai có Kỳ vào Đội trùng học kỳ này là thành viên mới. Chưa cần biết giá.{" "}
      <button type="button" className={styles.link} onClick={() => { setManual(!manual); setNewTerm(""); }}>{manual ? "Chọn theo học kỳ" : "Đặt tên tự do"}</button></p>
  </form>;

  return <section className={base.page}>
    <header className={base.header}><div><h1>Thu tiền</h1><p>Làm lần lượt từng bước bên dưới. Tiền do tổ trưởng thu và tích trong danh sách tổ.</p></div></header>
    {THU && <p className={styles.trial}><strong>Bản thử trên máy</strong>, không có tiền thật.</p>}
    <div aria-live="polite">
      {notice && <p className={base.notice}>{notice}</p>}
      {error && <p role="alert" className={base.error}>{error}</p>}
      {!data && !error && <p role="status" className={base.empty}>Đang mở sổ thu…</p>}
    </div>

    {data && <>
      {term && <div className={`${styles.row} ${styles.between}`} style={{ marginTop: 16 }}>
        <div className={styles.row}>
          <select aria-label="Chọn kỳ thu" value={term.so} disabled={busy} onChange={e => void showTerm(Number(e.target.value))} className={styles.termSelect}>
            {data.cacKy.map(k => <option key={k.so} value={k.so}>{k.ten}</option>)}
          </select>
          <span className={styles.badge} data-k={term.trangThai}>{TERM_STATE[term.trangThai]}</span>
        </div>
        {draft && term.laMoiNhat && !term.coTien && <button type="button" className={styles.link} disabled={busy} onClick={() => {
          if (window.confirm(`Xóa bản nháp ${term.ten}? Đăng ký áo, dây của kỳ này cũng mất. Hồ sơ thành viên không bị ảnh hưởng.`)) void send({ viec: "xoa-ky", ky: term.so });
        }}>Xóa kỳ này</button>}
      </div>}

      {term?.laMoiNhat && <div className={styles.card}>
        <h2>Đăng kí làm thẻ thành viên <span className={styles.badge} data-k={term.trangThai !== "dong" && term.dangKyThe && !term.chotThe ? "mo" : term.chotThe ? "dong" : "nhap"}>
          {term.trangThai === "dong" ? "Đã đóng cùng kỳ" : term.chotThe ? "Đã chốt" : term.dangKyThe ? "Đang mở" : "Chưa mở"}</span></h2>
        <p className={styles.hint} style={{ marginTop: 0 }}>Thẻ miễn phí. Mở thì thành viên vào tab Thẻ trên trang thành viên để gửi ảnh và đăng kí; chốt để không nhận thêm rồi duyệt, in ở trang{" "}
          <a className={styles.link} href="/admin/the-thanh-vien">Thẻ thành viên</a>. Đóng thu kỳ này thì đăng kí thẻ cũng đóng.</p>
        {term.trangThai !== "dong" && <div className={styles.row} style={{ marginTop: 12 }}>
          {!term.dangKyThe && !term.chotThe && <button type="button" className={base.primary} disabled={busy} onClick={() => void send({ viec: "mo-dang-ky-the", ky: term.so, mo: true })}>Mở đăng kí thẻ</button>}
          {term.dangKyThe && !term.chotThe && <>
            <button type="button" className={base.primary} disabled={busy} onClick={() => { if (window.confirm("Chốt danh sách thẻ? Thành viên sẽ không gửi hay sửa đăng kí được nữa.")) void send({ viec: "chot-the", ky: term.so, chot: true }); }}>Chốt danh sách thẻ</button>
            <button type="button" className={styles.link} disabled={busy} onClick={() => { if (window.confirm("Tạm đóng đăng kí thẻ? Đăng kí đã gửi vẫn được giữ.")) void send({ viec: "mo-dang-ky-the", ky: term.so, mo: false }); }}>Tạm đóng</button>
          </>}
          {term.chotThe && <button type="button" className={styles.link} disabled={busy} onClick={() => void send({ viec: "chot-the", ky: term.so, chot: false })}>Mở lại đăng kí thẻ</button>}
        </div>}
      </div>}

      <ol className={styles.steps} aria-label="Các bước thu tiền">
        {STEPS.map((name, i) => <li key={name} data-s={i < step ? "xong" : i === step ? "dang" : "chua"} aria-current={i === step ? "step" : undefined}>
          <span className={styles.dot}>{i < step ? "✓" : i + 1}</span><span>{name}</span>
        </li>)}
      </ol>

      <div className={`${styles.card} ${styles.now}`}>
        {step === 0 && <>
          <h2>Bước 1 · Tạo kỳ thu</h2>
          <p className={styles.hint} style={{ marginTop: 0 }}>Mỗi học kỳ tạo một kỳ thu. Mọi hồ sơ hiện có là thành viên cũ, trừ ai có Kỳ vào Đội trùng học kỳ.</p>
          {createForm}
        </>}

        {step === 1 && term && <>
          <h2>Bước 2 · Mở đăng ký áo, dây</h2>
          <p className={styles.hint} style={{ marginTop: 0 }}>Thành viên vào tab Quỹ trên trang thành viên: <strong>thành viên mới chọn size áo</strong>, <strong>thành viên cũ tích mua thêm áo, dây nếu muốn</strong>. Chưa cần giá.</p>
          <NewMembers term={term} send={send} busy={busy} open />
          <div className={styles.row} style={{ marginTop: 16 }}>
            <button type="button" className={base.primary} disabled={busy} onClick={() => void send({ viec: "mo-dang-ky", ky: term.so, mo: true })}>Mở đăng ký áo, dây</button>
            <button type="button" className={styles.link} onClick={() => setSkipReg(term.so)}>Kỳ này không đặt áo, dây? Nhập giá luôn</button>
          </div>
        </>}

        {step === 2 && term && sizes && <>
          <h2>Bước 3 · Đang nhận đăng ký</h2>
          <Facts items={[["Áo cần đặt", `${sizes.total} áo`], ["Dây cần đặt", `${sizes.day} dây`], ["Chưa chọn size", `${sizes.missing} bạn`]]} />
          <SizeTable data={data} />
          <p className={styles.hint}>Đủ người thì chốt để gửi xưởng. Sau khi chốt, thành viên không tự đổi được; bạn vẫn sửa giúp được trong danh sách bên dưới.</p>
          <div className={styles.row} style={{ marginTop: 12 }}>
            <button type="button" className={base.primary} disabled={busy} onClick={() => {
              if (window.confirm(`Chốt danh sách gửi xưởng?${sizes.missing ? `\n\nCòn ${sizes.missing} bạn chưa chọn size.` : ""}`)) void send({ viec: "chot-size", ky: term.so, chot: true });
            }}>Chốt danh sách gửi xưởng</button>
            <button type="button" className={base.secondary} disabled={busy} onClick={() => void run(() => exportSizes(term, data.thanhVien))}>Tải Excel áo, dây</button>
            {sizes.missing > 0 && <button type="button" className={styles.link} onClick={showMissing}>Xem {sizes.missing} bạn chưa chọn size</button>}
          </div>
          <NewMembers term={term} send={send} busy={busy} />
          <button type="button" className={styles.link} style={{ marginTop: 8 }} disabled={busy} onClick={() => { if (window.confirm("Tạm đóng đăng ký? Những gì thành viên đã đăng ký vẫn được giữ.")) void send({ viec: "mo-dang-ky", ky: term.so, mo: false }); }}>Tạm đóng đăng ký</button>
        </>}

        {step === 3 && term && totals && <>
          <h2>Bước 4 · Nhập giá và mở thu</h2>
          {term.chotSize && sizes && <p className={styles.hint} style={{ marginTop: 0 }}>Đã chốt <strong>{sizes.total} áo, {sizes.day} dây</strong>.{" "}
            <button type="button" className={styles.link} disabled={busy} onClick={() => void run(() => exportSizes(term, data.thanhVien))}>Tải Excel</button>{" · "}
            <button type="button" className={styles.link} disabled={busy} onClick={() => void send({ viec: "chot-size", ky: term.so, chot: false })}>Mở lại đăng ký</button></p>}
          {!term.chotSize && <p className={styles.hint} style={{ marginTop: 0 }}>Không mở đăng ký: chỉ thành viên mới đóng áo, dây.{" "}
            <button type="button" className={styles.link} onClick={() => setSkipReg(0)}>Quay lại mở đăng ký</button></p>}
          <div style={{ marginTop: 12 }}><Prices key={`${term.so}-${KHOAN.map(k => term.gia[k]).join("-")}`} term={term} data={data} send={send} busy={busy} /></div>
          <h3>Dự kiến thu</h3>
          <Facts items={[["Tổng phải thu", money(totals.phaiThu)], ["Thành viên mới", `${totals.dem.moi} bạn`], ["Thành viên cũ", `${totals.dem.cu} bạn`]]} />
        </>}

        {(step === 4 || step === 5) && term && totals && <>
          <h2>{step === 4 ? "Bước 5 · Tổ trưởng đang thu tiền" : "Đã đóng thu"}</h2>
          <Facts items={[["Đã thu", money(totals.daThu)], ["Còn phải thu", money(totals.phaiThu - totals.daThu)], ["Đã đóng đủ", `${totals.dem.du}/${payers.length} bạn`]]} />
          <ul className={styles.lines} style={{ marginTop: 12 }}>{totals.khoan.filter(k => k.soNguoi > 0).map(k => <li key={k.khoan}>
            <strong>{TEN_KHOAN[k.khoan]} {money(term.gia[k.khoan])}</strong> · {k.nguoiDu}/{k.soNguoi} bạn đã nộp · <span className={`${styles.money} ${styles.paid}`}>{money(k.daThu)}</span> / {money(k.phaiThu)}
          </li>)}</ul>
          <div className={styles.row} style={{ marginTop: 12 }}>
            {step === 4
              ? <button type="button" className={base.danger} disabled={busy} onClick={() => { if (window.confirm(`Đóng thu ${term.ten}? Tổ trưởng sẽ không tích thêm được.`)) void send({ viec: "dong-thu", ky: term.so }); }}>Đóng thu</button>
              : <button type="button" className={base.secondary} disabled={busy} onClick={() => void send({ viec: "mo-thu", ky: term.so })}>Mở thu lại</button>}
            {term.laMoiNhat && !term.coTien && <button type="button" className={styles.link} disabled={busy} onClick={() => { if (window.confirm("Quay lại sửa giá?")) void send({ viec: "ve-nhap", ky: term.so }); }}>Sửa lại giá</button>}
          </div>
          <TeamCash term={term} version={`${totals.daThu}-${data.nhatKy[0]?.luc ?? ""}`} />
          {step === 4 && term.laMoiNhat && <NewMembers term={term} send={send} busy={busy} />}
          {step === 5 && term.laMoiNhat && <><h3>Kỳ tiếp theo</h3>{createForm}</>}
        </>}
      </div>

      {data.xungDot.length > 0 && <div className={styles.debt}>
        <strong>{data.xungDot.length} bạn có Kỳ vào Đội chưa khớp với phiếu.</strong> Hãy kiểm tra lại hồ sơ.
        <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{data.xungDot.slice(0, 10).map(c => <li key={c.so}>{c.ten} ({c.mssv}): hồ sơ ghi là thành viên {c.muon === "moi" ? "mới" : "cũ"}. {c.lyDo}</li>)}</ul>
      </div>}
      {debts.map(k => <p key={k.so} className={styles.debt}>{k.ten} còn {k.nguoiNo} bạn chưa đóng, tổng {money(k.conNo)}. <button type="button" className={styles.link} disabled={busy} onClick={() => void showTerm(k.so)}>Xem {k.ten}</button></p>)}
      {pending.length > 0 && term && <div className={styles.debt}>
        <strong>{pending.length} khoản chuyển khoản cũ cần xem lại</strong>
        <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{pending.map(g => <li key={g.id}>{g.lyDo} · {money(g.soTien)} · {[g.tenNguoi, time(g.luc)].filter(Boolean).join(" · ")}{" "}
          <button type="button" className={styles.link} disabled={busy} onClick={() => void send({ viec: "da-xem", ky: term.so, id: g.id })}>Đã xem</button></li>)}</ul>
      </div>}

      {term && <div className={styles.card} ref={listRef}>
        <h2>Thành viên ({matches.length})</h2>
        <div className={base.toolbar} style={{ margin: 0 }}>
          <label className={base.search}><WorkspaceIcon name="search" /><input type="search" aria-label="Tìm thành viên" placeholder="Tên hoặc mã sinh viên" value={search} onChange={e => { setSearch(e.target.value); setShown(PAGE); }} /></label>
          <select aria-label="Lọc mới hoặc cũ" value={kind} onChange={e => { setKind(e.target.value); setShown(PAGE); }} style={{ width: "auto" }}><option value="">Mới và cũ</option><option value="moi">Thành viên mới</option><option value="cu">Thành viên cũ</option></select>
          <select aria-label="Lọc trạng thái" value={state} onChange={e => { setState(e.target.value); setShown(PAGE); }} style={{ width: "auto" }}><option value="">Mọi trạng thái</option>{[...(draft ? [] : ["Đã đóng đủ", "Đã đóng một phần", "Chưa đóng"]), "Nghỉ kỳ này", ...(draft && !term.dangKy && !term.chotSize ? [] : ["Chưa chọn size"])].map(s => <option key={s}>{s}</option>)}</select>
        </div>
        <ul className={styles.lines} style={{ marginTop: 12 }}>{matches.slice(0, shown).map(m => {
          const s = status(m), extra = m.loai === "cu" ? m.khoan.filter(k => k.khoan !== "quy").map(k => TEN_KHOAN[k.khoan].toLowerCase()) : [];
          // Size không đổi số tiền, nên thủ quỹ đổi giúp được cả khi đã chốt hay đã thu tiền
          const sizeEdit = m.coAo && term.trangThai !== "dong" && (!draft || term.dangKy || term.chotSize);
          const canEdit = m.doiDuoc || draft || sizeEdit;
          const open = editing === m.so;
          return <li key={m.so} className={styles.member}>
            <span><strong>{m.ten}</strong> <span className={styles.badge} data-k={m.loai === "moi" ? "Mới" : "Cũ"}>{m.loai === "moi" ? "Mới" : "Cũ"}</span>
              <span className={styles.meta}> {[m.mssv, m.group && `Tổ ${m.group}`, m.coAo && (m.ao ? `${TEN_KIEU[m.ao.kieu].toLowerCase()} ${m.ao.size}` : "chưa chọn size"), extra.length && `mua thêm ${extra.join(", ")}`, m.roiDoi && "đã rời Đội"].filter(Boolean).join(" · ")}</span></span>
            <span className={styles.row}>
              {!m.nghi && <span className={styles.money}>{money(m.tong)}</span>}
              {(!draft || m.nghi) && <span className={styles.badge} data-k={s}>{s}</span>}
              {canEdit && <button type="button" className={styles.link} aria-expanded={open} aria-label={`${open ? "Đóng" : "Sửa"} ${m.ten}`} onClick={() => setEditing(open ? 0 : m.so)}>{open ? "Xong" : "Sửa"}</button>}
            </span>
            {open && <span className={styles.links}>
              {sizeEdit && <select aria-label={`Size áo của ${m.ten}`} value={m.ao ? `${m.ao.kieu}:${m.ao.size}` : ""} disabled={busy} style={{ width: "auto", minHeight: 36, padding: "4px 8px" }}
                onChange={e => { const [kieu, size] = e.target.value.split(":"); if (size) void send({ viec: "dat-size", ky: term.so, so: m.so, kieu, size }); }}>
                <option value="">Chọn size</option>
                {(Object.keys(SIZE) as KieuAo[]).map(k => <optgroup key={k} label={TEN_KIEU[k]}>{SIZE[k].map(size => <option key={size} value={`${k}:${size}`}>{TEN_KIEU[k]} {size}</option>)}</optgroup>)}
              </select>}
              {m.doiDuoc && <button type="button" disabled={busy} onClick={() => void send({ viec: "doi-loai", ky: term.so, so: m.so })}>Đổi thành thành viên {m.loai === "moi" ? "cũ" : "mới"}</button>}
              {m.doiDuoc && m.loai === "cu" && KHOAN.filter(k => k !== "quy").map(k => {
                const has = m.khoan.some(x => x.khoan === k);
                return <button key={k} type="button" disabled={busy} onClick={() => void send({ viec: "mua-them", ky: term.so, so: m.so, khoan: k, mua: !has })}>{has ? "Bỏ" : "Thêm"} {TEN_KHOAN[k].toLowerCase()}</button>;
              })}
              {draft && <button type="button" disabled={busy} onClick={() => void send({ viec: "doi-nghi", ky: term.so, so: m.so })}>{m.nghi ? "Cho tham gia lại" : "Cho nghỉ kỳ này"}</button>}
              {!sizeEdit && !m.doiDuoc && !draft && <span className={styles.meta}>Đã có tiền nên không đổi được.</span>}
            </span>}
          </li>;
        })}</ul>
        {!matches.length && <p className={base.empty}>Không có thành viên phù hợp.</p>}
        {matches.length > shown && <button type="button" className={base.secondary} style={{ width: "100%", marginTop: 12 }} onClick={() => setShown(shown + PAGE)}>Xem thêm ({matches.length - shown} bạn)</button>}
      </div>}

      <details className={styles.card}>
        <summary className={styles.summary}>Nhật ký thay đổi</summary>
        <ul className={styles.lines} style={{ marginTop: 8 }}>{data.nhatKy.map((n, i) => <li key={i}><span className={styles.money}>{time(n.luc)}</span> · {n.viec}</li>)}</ul>
        {THU && <button type="button" className={base.danger} style={{ marginTop: 12 }} disabled={busy} onClick={() => { if (window.confirm("Xóa sổ thu thử? Mọi kỳ, phiếu và tích đóng tiền sẽ mất. Hồ sơ thành viên không bị ảnh hưởng.")) void send({ viec: "lam-lai" }); }}>Làm lại sổ thử</button>}
      </details>
    </>}
  </section>;
}
