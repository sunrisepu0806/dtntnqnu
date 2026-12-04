import "server-only";
import { randomUUID } from "node:crypto";
import type { Transaction } from "firebase-admin/firestore";
import { AttendanceError } from "@/lib/attendance-service";
import { adminDb } from "@/lib/firebase-admin";
import { NHAT_KY_CO_SAN } from "@/lib/nhat-ky-co-san";
import type { readSession } from "@/lib/server-session";

/*
 * Quản trị web phụ: nội dung của web chính (dtntnqnu.io.vn) do Đội tự thêm, không cần sửa code.
 * Toàn bộ Nhật ký nằm trong một tài liệu web_phu/nhat_ky: web chính đọc 1 lần cho cả danh sách.
 * Chỉ máy chủ đọc ghi (Admin SDK); luật Firestore đóng mọi truy cập từ trình duyệt.
 */

export type Session = NonNullable<Awaited<ReturnType<typeof readSession>>>;
export const QUYEN_WEB_PHU = ["Quản trị viên", "Trưởng ban Truyền thông"] as const;

export type BaiNhatKy = {
  id: string;
  ngay: string; // yyyy-mm-dd
  chuongTrinh: string;
  tieuDe: string;
  link: string;
  video: boolean;
  an: boolean; // ẩn khỏi web chính nhưng vẫn giữ lại
  luc: string; // lần sửa cuối
  nguoiSua: string;
};
type SoNhatKy = { bai: BaiNhatKy[]; nhatKy: { luc: string; viec: string }[] };

export const TOI_DA_BAI = 500;
const NHAT_KY_TOI_DA = 60;
export const fail = (message: string, status = 400) => new AttendanceError(message, status);
const ref = () => adminDb().collection("web_phu").doc("nhat_ky");
const now = () => new Date().toISOString();
export const CHUONG_TRINH_GOI_Y = [...new Set(NHAT_KY_CO_SAN.map((b) => b.chuongTrinh))];

/** Chỉ nhận link bài, reel, video của Facebook. Bỏ phần theo dõi phía sau dấu ? (trừ link cần ?id, ?v). */
export function chuanLink(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 600) return null;
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (!["facebook.com", "www.facebook.com", "m.facebook.com", "web.facebook.com", "fb.watch"].includes(host)) return null;
  if (url.pathname === "/" || url.pathname.length < 3) return null;
  const giu = new URLSearchParams();
  for (const k of ["story_fbid", "id", "v", "fbid"]) { const v = url.searchParams.get(k); if (v) giu.set(k, v); }
  const q = giu.toString();
  return `https://${host === "fb.watch" ? host : "www.facebook.com"}${url.pathname.replace(/\/+$/, "/")}${q ? "?" + q : ""}`;
}

export const laVideo = (link: string) => /\/(reel|videos|watch)\b|fb\.watch/.test(link);

/** dd.mm.yyyy (web chính cũ) hoặc yyyy-mm-dd → yyyy-mm-dd, ngày phải có thật. */
export function chuanNgay(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const s = value.trim(), iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/), vn = s.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!iso && !vn) return null;
  const [y, mo, d] = iso ? [iso[1], iso[2], iso[3]] : [vn![3], vn![2], vn![1]];
  const date = new Date(`${y}-${mo}-${d}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== `${y}-${mo}-${d}`) return null;
  if (Number(y) < 2015 || Number(y) > new Date().getUTCFullYear() + 1) return null;
  return `${y}-${mo}-${d}`;
}

export const chu = (value: unknown, max: number) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max + 1) : "";

/** Kiểm tra một bài trước khi lưu. Trả lỗi bằng lời dễ hiểu. */
export function docBai(body: Record<string, unknown>): Omit<BaiNhatKy, "id" | "an" | "luc" | "nguoiSua"> {
  const tieuDe = chu(body.tieuDe, 150), chuongTrinh = chu(body.chuongTrinh, 40);
  if (!tieuDe) throw fail("Bạn nhập tiêu đề bài nhé.");
  if (tieuDe.length > 150) throw fail("Tiêu đề tối đa 150 ký tự.");
  if (!chuongTrinh) throw fail("Bạn chọn hoặc nhập chương trình nhé.");
  if (chuongTrinh.length > 40) throw fail("Tên chương trình tối đa 40 ký tự.");
  const ngay = chuanNgay(body.ngay);
  if (!ngay) throw fail("Ngày đăng chưa đúng.");
  const link = chuanLink(body.link);
  if (!link) throw fail("Link phải là bài viết, reel hoặc video trên Facebook (bắt đầu bằng https://).");
  return { ngay, chuongTrinh, tieuDe, link, video: typeof body.video === "boolean" ? body.video : laVideo(link) };
}

function sapXep(bai: BaiNhatKy[]) {
  return bai.sort((a, b) => b.ngay.localeCompare(a.ngay) || b.luc.localeCompare(a.luc));
}

function docSo(data: FirebaseFirestore.DocumentData | undefined): SoNhatKy {
  return { bai: Array.isArray(data?.bai) ? data.bai : [], nhatKy: Array.isArray(data?.nhatKy) ? data.nhatKy : [] };
}

/** Kiểm tra lại tài khoản và phiên ngay trong giao dịch: bị khóa hay đổi quyền thì dừng. */
export async function kiemTraNguoiSua(tx: Transaction, session: Session) {
  const [actor, login] = await Promise.all([tx.get(session.accountRef), tx.get(session.sessionRef)]);
  const data = actor.data();
  if (!data || data.disabled || data.authVersion !== session.authVersion || !login.exists || login.data()?.expiresAt.toMillis() <= Date.now()) throw fail("Phiên đăng nhập đã thay đổi.", 401);
  if (!(QUYEN_WEB_PHU as readonly string[]).includes(data.role)) throw fail("Chỉ quản trị viên hoặc Trưởng ban Truyền thông được sửa web phụ.", 403);
}

export function kiemTraQuyen(session: Session | null): Session {
  if (!session) throw fail("Vui lòng đăng nhập lại.", 401);
  if (!(QUYEN_WEB_PHU as readonly string[]).includes(session.user.role)) throw fail("Chỉ quản trị viên hoặc Trưởng ban Truyền thông được sửa web phụ.", 403);
  return session;
}

const xem = (so: SoNhatKy) => ({ bai: sapXep([...so.bai]), nhatKy: so.nhatKy.slice(0, 20), goiY: [...new Set([...CHUONG_TRINH_GOI_Y, ...so.bai.map((b) => b.chuongTrinh)])], toiDa: TOI_DA_BAI });
export type XemNhatKy = ReturnType<typeof xem>;

export async function xemNhatKy(session: Session) {
  kiemTraQuyen(session);
  return xem(docSo((await ref().get()).data()));
}

export async function suaNhatKy(session: Session, body: Record<string, unknown>) {
  kiemTraQuyen(session);
  const ai = session.user.name || session.user.mssv;
  return adminDb().runTransaction(async (tx) => {
    await kiemTraNguoiSua(tx, session);
    const snap = await tx.get(ref());
    const so = docSo(snap.data());
    const luc = now();
    const tim = (id: unknown) => {
      const i = so.bai.findIndex((b) => b.id === id);
      if (i < 0) throw fail("Không tìm thấy bài này. Có thể người khác vừa xóa.", 404);
      return i;
    };
    const trung = (link: string, boQua?: string) => so.bai.find((b) => b.link === link && b.id !== boQua);
    let thongBao: string;
    switch (body.viec) {
      case "them": {
        if (so.bai.length >= TOI_DA_BAI) throw fail(`Đã có ${TOI_DA_BAI} bài. Xóa bớt bài cũ trước khi thêm.`);
        const bai = docBai(body);
        const cu = trung(bai.link);
        if (cu) throw fail(`Link này đã có trong bài “${cu.tieuDe}”.`);
        so.bai.push({ ...bai, id: randomUUID().slice(0, 12), an: false, luc, nguoiSua: ai });
        thongBao = `Đã thêm “${bai.tieuDe}”. Web chính cập nhật sau khoảng 5 phút.`;
        break;
      }
      case "sua": {
        const i = tim(body.id), bai = docBai(body);
        const cu = trung(bai.link, so.bai[i].id);
        if (cu) throw fail(`Link này đã có trong bài “${cu.tieuDe}”.`);
        so.bai[i] = { ...so.bai[i], ...bai, luc, nguoiSua: ai };
        thongBao = `Đã lưu “${bai.tieuDe}”.`;
        break;
      }
      case "an": {
        const i = tim(body.id);
        so.bai[i] = { ...so.bai[i], an: body.an === true, luc, nguoiSua: ai };
        thongBao = body.an === true ? `Đã ẩn “${so.bai[i].tieuDe}” khỏi web chính.` : `Đã hiện lại “${so.bai[i].tieuDe}”.`;
        break;
      }
      case "xoa": {
        const i = tim(body.id);
        const [bo] = so.bai.splice(i, 1);
        thongBao = `Đã xóa “${bo.tieuDe}”.`;
        break;
      }
      case "nhap-co-san": {
        // Chỉ nhập khi sổ còn trống, để không nhân đôi bài
        if (so.bai.length) throw fail("Nhật ký đã có bài nên không nhập lại.");
        for (const b of NHAT_KY_CO_SAN) {
          const bai = docBai(b);
          so.bai.push({ ...bai, video: b.video, id: randomUUID().slice(0, 12), an: false, luc, nguoiSua: ai });
        }
        thongBao = `Đã nhập ${NHAT_KY_CO_SAN.length} bài có sẵn trên web chính.`;
        break;
      }
      default: throw fail("Thao tác chưa hợp lệ.");
    }
    so.nhatKy = [{ luc, viec: `${ai}: ${thongBao.split(".")[0]}` }, ...so.nhatKy].slice(0, NHAT_KY_TOI_DA);
    tx.set(ref(), { bai: so.bai, nhatKy: so.nhatKy, capNhat: luc });
    return { thongBao, duLieu: xem(so) };
  });
}

/** Danh sách công khai cho web chính: bỏ bài ẩn và người sửa, ngày dạng dd.mm.yyyy như cũ. */
export async function nhatKyCongKhai() {
  const so = docSo((await ref().get()).data());
  return sapXep(so.bai.filter((b) => !b.an)).map((b) => ({
    ngay: b.ngay.split("-").reverse().join("."), chuongTrinh: b.chuongTrinh, tieuDe: b.tieuDe, link: b.link, video: b.video,
  }));
}
