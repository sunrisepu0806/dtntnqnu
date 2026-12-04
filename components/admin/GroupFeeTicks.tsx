"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { SIZE, TEN_KHOAN, TEN_KIEU, type KieuAo, type Khoan } from "@/lib/fee-logic";
import type { GroupFeeView } from "@/lib/fees";

/*
 * Ô tích đóng tiền Dây · Áo · Quỹ trong danh sách tổ. Dùng chung API với trang Thu theo tổ:
 * tổ trưởng chỉ tích được bạn trong tổ mình, máy chủ kiểm tra lại. Bản thử: chỉ hiện khi chạy dev:test.
 */
// Cột đóng tiền trong danh sách tổ: bản thử trên máy, hoặc web thật khi đã mở khu thành viên
export const FEE_TRIAL = (process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_TEST_MODE === "true") || process.env.NEXT_PUBLIC_MEMBER_AREA === "on";
export const COT_TIEN: Khoan[] = ["day", "ao", "quy"];
type Row = GroupFeeView["thanhVien"][number];
const money = (n: number) => n.toLocaleString("vi-VN") + "đ";

async function call(body?: Record<string, unknown>, to?: string) {
  const response = await fetch("/api/admin/fees/to" + (body ? "" : `?to=${encodeURIComponent(to ?? "")}`), { cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Chưa tải được phần đóng tiền.");
  return result;
}

export function useGroupFees(to: string) {
  const [data, setData] = useState<GroupFeeView | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!FEE_TRIAL) return;
    let live = true;
    call(undefined, to).then((d) => { if (live) setData(d); }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [to]);

  const byMssv = useMemo(() => new Map((data?.thanhVien ?? []).map((r) => [r.mssv.toLowerCase(), r])), [data]);
  const send = useCallback(async (body: Record<string, unknown>) => {
    if (!data?.ky) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await call({ ...body, ky: data.ky.so, to });
      setData(result.duLieu); setNotice(result.thongBao);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }, [data, to]);

  const enabled = FEE_TRIAL && !!data?.ky;
  return { data, enabled, rowFor: (mssv: string) => byMssv.get(mssv.toLowerCase()), send, busy, error, notice };
}
export type GroupFees = ReturnType<typeof useGroupFees>;

/** Dòng tóm tắt phía trên danh sách. */
export function GroupFeeSummary({ fees }: { fees: GroupFees }) {
  if (!FEE_TRIAL || (!fees.data && !fees.error)) return null;
  const { data } = fees, t = data?.tong;
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-700 shadow-xs" aria-live="polite">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <strong className="text-slate-900">Đóng tiền{data?.ky ? `: ${data.ky.ten}` : ""}</strong>
      {data?.ky && t ? <>
        <span>{data.ky.trangThai === "mo" ? "Đang mở thu" : "Đã đóng thu, không sửa được"}</span>
        <span>Đóng đủ {t.du}/{t.soNguoi} bạn</span>
        <span>Đang giữ <strong className="tabular-nums">{money(t.tienGiu)}</strong></span>
        <span>Đã nộp thủ quỹ <strong className="tabular-nums">{money(t.tienTich - t.tienGiu)}</strong></span>
      </> : data && <span>Thủ quỹ chưa mở kỳ thu nào.</span>}
    </div>
    {data?.ky && <p className="mt-1 text-slate-500">Nhận tiền mục nào thì tích mục đó. Tích nhầm thì bỏ tích được tới khi nộp tiền cho thủ quỹ. Bản thử, không có tiền thật.</p>}
    {data?.canDongBo && <p className="mt-1 text-amber-800">Danh sách đóng tiền chưa cập nhật tổ của một số bạn. Nhờ thủ quỹ mở trang Thu tiền một lần.</p>}
    {fees.notice && <p className="mt-1 text-emerald-700">{fees.notice}</p>}
    {fees.error && <p role="alert" className="mt-1 text-red-700">{fees.error}</p>}
  </div>;
}

/** Một ô của một mục: ô tích, hoặc chọn size trước nếu là áo chưa có size. */
export function FeeCell({ fees, mssv, ten, khoan, mobile = false }: { fees: GroupFees; mssv: string; ten: string; khoan: Khoan; mobile?: boolean }) {
  const r: Row | undefined = fees.rowFor(mssv);
  const x = r?.khoan.find((k) => k.khoan === khoan);
  const label = mobile ? <span className="min-w-0 truncate">{TEN_KHOAN[khoan]}</span> : null;
  if (!r || !x) return mobile ? <span className="flex min-h-11 min-w-0 items-center px-3 text-sm text-slate-400" aria-label={`${ten} không đóng ${TEN_KHOAN[khoan].toLowerCase()}`}>{TEN_KHOAN[khoan]} –</span> : <span className="text-slate-300" aria-label={`${ten} không đóng ${TEN_KHOAN[khoan].toLowerCase()}`}>–</span>;
  const open = fees.data?.ky?.trangThai === "mo";
  if (khoan === "ao" && r.canSize && !x.da) {
    if (!r.doiSize) return <span className="text-xs text-amber-800">Chưa có size, báo thủ quỹ</span>;
    return <select aria-label={`Chọn size áo của ${ten}`} value="" disabled={fees.busy || !open} className={`rounded-lg border border-slate-300 bg-white px-2 text-sm ${mobile ? "min-h-11 w-full min-w-0" : "min-h-9"}`}
      onChange={(e) => { const [kieu, size] = e.target.value.split(":"); if (kieu && size) void fees.send({ viec: "size", so: r.so, kieu, size }); }}>
      <option value="">{mobile ? "Size áo" : "Chọn size áo"}</option>
      {(Object.keys(SIZE) as KieuAo[]).map((kieu) => <optgroup key={kieu} label={TEN_KIEU[kieu]}>{SIZE[kieu].map((sz) => <option key={sz} value={`${kieu}:${sz}`}>{TEN_KIEU[kieu]} {sz}</option>)}</optgroup>)}
    </select>;
  }
  const disabled = fees.busy || !open || r.duNgoai || x.khoa;
  const title = r.duNgoai ? "Thủ quỹ đã ghi nhận đủ cả phiếu" : x.nopQuy ? "Đã nộp thủ quỹ" : `${TEN_KHOAN[khoan]} ${money(x.soTien)}${khoan === "ao" && r.ao ? `, ${TEN_KIEU[r.ao.kieu].toLowerCase()} ${r.ao.size}` : ""}`;
  return <label title={title} className={mobile ? `flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-sm ${x.da ? "bg-emerald-50 text-emerald-800" : "bg-slate-50"}` : "inline-flex cursor-pointer items-center justify-center p-1"}>
    <input type="checkbox" aria-label={`${ten} đã nộp ${TEN_KHOAN[khoan].toLowerCase()}`} checked={x.da} disabled={disabled} className="h-5 w-5 shrink-0 accent-emerald-700"
      onChange={(e) => {
        if (!e.target.checked && !window.confirm(`Bỏ tích ${TEN_KHOAN[khoan].toLowerCase()} của ${ten}? Chỉ bỏ khi tích nhầm.`)) return;
        void fees.send({ viec: "tich", so: r.so, khoan, tich: e.target.checked });
      }} />
    {label}{mobile && x.nopQuy && <span className="sr-only">đã nộp thủ quỹ</span>}
  </label>;
}
