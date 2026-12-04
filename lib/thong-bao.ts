import "server-only";
import { randomUUID } from "node:crypto";
import type { Transaction } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import { groupNumber } from "@/lib/permissions";
import { chu, fail, type Session } from "@/lib/web-phu";

// Thông báo cho thành viên: ban điều hành đăng cho cả đội hoặc một tổ, tổ trưởng đăng cho tổ mình.
// Cả kho nằm trong một tài liệu để thành viên đọc chỉ tốn một lượt.

export const LOAI = { "hoat-dong": "Hoạt động", quy: "Quỹ", chung: "Chung" } as const;
export type Loai = keyof typeof LOAI;
export const TOI_DA = 200;

export type ThongBao = {
  id: string;
  tieuDe: string;
  noiDung: string;
  loai: Loai;
  pham: string; // "" là cả đội, "1".."5" là một tổ
  ghim: boolean;
  hetHan: string | null; // yyyy-mm-dd: sau ngày này thành viên không thấy nữa
  an: boolean;
  luc: string;
  nguoiDang: string;
};
type Kho = { ds: ThongBao[]; nhatKy: { luc: string; viec: string }[] };

const ref = () => adminDb().doc("thong_bao/main");
const homNay = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

function docKho(data: unknown): Kho {
  const d = (data ?? {}) as Partial<Kho>;
  return { ds: Array.isArray(d.ds) ? d.ds : [], nhatKy: Array.isArray(d.nhatKy) ? d.nhatKy : [] };
}

const sapXep = (ds: ThongBao[]) => ds.sort((a, b) => Number(b.ghim) - Number(a.ghim) || b.luc.localeCompare(a.luc));

/** Người đăng: quản trị viên đăng mọi phạm vi, tổ trưởng chỉ tổ của mình. Đọc lại tài khoản trong giao dịch. */
async function nguoiDang(tx: Transaction, session: Session) {
  const [actor, login] = await Promise.all([tx.get(session.accountRef), tx.get(session.sessionRef)]);
  const data = actor.data();
  if (!data || data.disabled || data.authVersion !== session.authVersion || !login.exists || login.data()?.expiresAt.toMillis() <= Date.now()) throw fail("Phiên đăng nhập đã thay đổi.", 401);
  if (data.role === "Quản trị viên") return { admin: true, to: null as string | null };
  const to = groupNumber(data.to_id || data.to || data.group);
  if (data.role === "Tổ trưởng" && to) return { admin: false, to };
  throw fail("Chỉ quản trị viên hoặc tổ trưởng được đăng thông báo.", 403);
}

export function kiemTraQuyenThongBao(session: Session | null): Session {
  if (!session) throw fail("Vui lòng đăng nhập lại.", 401);
  if (session.user.role !== "Quản trị viên" && !(session.user.role === "Tổ trưởng" && groupNumber(session.user.to))) throw fail("Chỉ quản trị viên hoặc tổ trưởng được đăng thông báo.", 403);
  return session;
}

function chuanHetHan(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value + "T00:00:00Z"))) throw fail("Ngày hết hạn chưa đúng.");
  if (value < homNay()) throw fail("Ngày hết hạn đã qua.");
  return value;
}

function docNoiDung(body: Record<string, unknown>, quyen: { admin: boolean; to: string | null }) {
  const tieuDe = chu(body.tieuDe, 80);
  // Nội dung giữ xuống dòng, bỏ dòng trống thừa
  const noiDung = typeof body.noiDung === "string" ? body.noiDung.replace(/\r/g, "").split("\n").map((d) => d.replace(/[ \t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim() : "";
  if (!tieuDe) throw fail("Bạn nhập tiêu đề nhé.");
  if (tieuDe.length > 80) throw fail("Tiêu đề tối đa 80 ký tự.");
  if (!noiDung) throw fail("Bạn nhập nội dung nhé.");
  if (noiDung.length > 600) throw fail("Nội dung tối đa 600 ký tự.");
  const loai = String(body.loai);
  if (!Object.hasOwn(LOAI, loai)) throw fail("Loại thông báo chưa đúng.");
  const pham = body.pham === "" || body.pham === undefined ? "" : groupNumber(body.pham);
  if (pham === null) throw fail("Phạm vi chưa đúng.");
  if (!quyen.admin && pham !== quyen.to) throw fail(`Tổ trưởng chỉ đăng cho Tổ ${quyen.to}.`, 403);
  return { tieuDe, noiDung, loai: loai as Loai, pham, ghim: body.ghim === true, hetHan: chuanHetHan(body.hetHan) };
}

const xem = (kho: Kho, quyen: { admin: boolean; to: string | null }) => ({
  ds: sapXep(kho.ds.filter((t) => quyen.admin || t.pham === quyen.to)),
  nhatKy: kho.nhatKy.slice(0, 20),
  admin: quyen.admin, to: quyen.to, toiDa: TOI_DA,
});
export type XemThongBao = ReturnType<typeof xem>;

export async function xemThongBao(session: Session) {
  kiemTraQuyenThongBao(session);
  return adminDb().runTransaction(async (tx) => {
    const quyen = await nguoiDang(tx, session);
    return xem(docKho((await tx.get(ref())).data()), quyen);
  });
}

export async function suaThongBao(session: Session, body: Record<string, unknown>) {
  kiemTraQuyenThongBao(session);
  const ten = session.user.name || session.user.mssv;
  return adminDb().runTransaction(async (tx) => {
    const quyen = await nguoiDang(tx, session);
    const snap = await tx.get(ref());
    const kho = docKho(snap.data());
    const luc = new Date().toISOString();
    const tim = () => {
      const t = kho.ds.find((x) => x.id === body.id);
      if (!t) throw fail("Không tìm thấy thông báo này.", 404);
      if (!quyen.admin && t.pham !== quyen.to) throw fail("Thông báo này không thuộc tổ của bạn.", 403);
      return t;
    };
    let thongBao: string;
    switch (body.viec) {
      case "them": {
        if (kho.ds.length >= TOI_DA) throw fail(`Đã có ${TOI_DA} thông báo. Hãy xóa bớt thông báo cũ.`);
        const t: ThongBao = { id: randomUUID(), ...docNoiDung(body, quyen), an: false, luc, nguoiDang: ten };
        kho.ds.push(t);
        thongBao = `Đã đăng “${t.tieuDe}”.`;
        break;
      }
      case "sua": {
        const t = tim();
        Object.assign(t, docNoiDung(body, quyen), { nguoiDang: ten });
        thongBao = `Đã sửa “${t.tieuDe}”.`;
        break;
      }
      case "an": { const t = tim(); t.an = body.an === true; thongBao = `${t.an ? "Đã ẩn" : "Đã hiện lại"} “${t.tieuDe}”.`; break; }
      case "ghim": { const t = tim(); t.ghim = body.ghim === true; thongBao = `${t.ghim ? "Đã ghim" : "Đã bỏ ghim"} “${t.tieuDe}”.`; break; }
      case "xoa": { const t = tim(); kho.ds = kho.ds.filter((x) => x !== t); thongBao = `Đã xóa “${t.tieuDe}”.`; break; }
      default: throw fail("Thao tác chưa đúng.");
    }
    kho.nhatKy = [{ luc, viec: `${ten}: ${thongBao}` }, ...kho.nhatKy].slice(0, 50);
    tx.set(ref(), { ds: kho.ds, nhatKy: kho.nhatKy, capNhat: luc });
    return { thongBao, duLieu: xem(kho, quyen) };
  });
}

/** Thông báo một thành viên thấy: của cả đội hoặc tổ mình, đang hiện, chưa hết hạn. Không kèm người đăng. */
export async function thongBaoChoThanhVien(group: string) {
  const to = groupNumber(group);
  const hom = homNay();
  const kho = docKho((await ref().get()).data());
  return sapXep(kho.ds.filter((t) => !t.an && (t.pham === "" || t.pham === to) && (!t.hetHan || t.hetHan >= hom)))
    .slice(0, 30)
    .map((t) => ({ id: t.id, tieuDe: t.tieuDe, noiDung: t.noiDung, loai: t.loai, ghim: t.ghim, luc: t.luc, nguon: t.pham ? `Tổ ${t.pham}` : "Ban điều hành" }));
}
