import "server-only";
import { FieldValue, type DocumentData } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import { dotLamThe } from "@/lib/fees";
import { photoBytes, readMemberPhoto } from "@/lib/member-photos";
import { groupNumber } from "@/lib/permissions";
import { chu, fail, type Session } from "@/lib/web-phu";

/*
 * Đăng kí làm thẻ thành viên. Mỗi hồ sơ một đăng kí trong the_thanh_vien/{id hồ sơ}.
 * Thông tin in trên thẻ luôn đọc từ hồ sơ users, thành viên chỉ chọn ảnh, căn ảnh và ghi chú chỗ sai.
 * Ảnh mới thành viên gửi nằm trong đăng kí; chỉ khi BCH duyệt mới thay ảnh chính ở member_photos.
 * Mở, đóng đăng kí theo kỳ thu mới nhất trong sổ Thu tiền (giống đăng ký áo), thẻ không thu tiền.
 */

export type TrangThaiThe = "cho" | "duyet" | "tra-lai";
export type ThongTinThe = { id: string; name: string; major: string; className?: string; team: string; role: string };
export type DangKyThe = {
  trangThai: TrangThaiThe; ghiChu: string; phanHoi: string; zoom: number; x: number; y: number;
  anhMoi: boolean; guiLuc: string; xuLyLuc: string; nguoiXuLy: string; ky: number; kyId: string;
};
type Dot = Awaited<ReturnType<typeof dotLamThe>>;

/**
 * Ai có dây trong kỳ thì bắt buộc làm thẻ mới (tặng kèm dây), và được gửi đăng kí cả khi BCH chưa mở đợt thẻ,
 * miễn kỳ chưa đóng thu và BCH chưa chốt danh sách thẻ. Người khác chỉ gửi được khi đợt thẻ đang mở.
 */
function quyenGui(accountId: string, dot: Dot) {
  const batBuoc = dot.batBuoc.includes(accountId);
  return { batBuoc, duocGui: dot.mo || (batBuoc && !dot.dong && !dot.chot) };
}

const ref = (id: string) => adminDb().collection("the_thanh_vien").doc(id);
const text = (...values: unknown[]) => String(values.find((v) => v != null && String(v).trim()) ?? "").normalize("NFC").trim();
const iso = (v: unknown) => (v && typeof v === "object" && "toDate" in v ? (v as { toDate(): Date }).toDate().toISOString() : "");

export function thongTinThe(id: string, d: DocumentData): ThongTinThe {
  const major = text(d.majorAndClass, d.major, d.nganhHoc, d.nganh);
  const className = text(d.className, d.class, d.lop);
  return {
    id: text(d.mssv, d.studentId, d.msv, id),
    name: text(d.fullName, d.name, d.hoTen).toLocaleUpperCase("vi"),
    major: major || className,
    // Hồ sơ cũ có khi đã ghép lớp vào ngành, khi đó không ghép lần nữa
    className: major && className && !major.toLowerCase().endsWith(className.toLowerCase()) ? className : undefined,
    team: groupNumber(d.accessGroup || d.to_id || d.to || d.group) || "",
    role: text(d.chucVu, d.chuc_vu, d.position) || "Thành viên",
  };
}

function docDangKy(d: DocumentData | undefined): DangKyThe | null {
  if (!d) return null;
  return {
    trangThai: d.trangThai === "duyet" || d.trangThai === "tra-lai" ? d.trangThai : "cho",
    ghiChu: String(d.ghiChu || ""), phanHoi: String(d.phanHoi || ""),
    zoom: Number(d.zoom) || 1, x: Number(d.x) || 0, y: Number(d.y) || 0,
    anhMoi: d.anhMoi instanceof Buffer || d.anhMoi instanceof Uint8Array,
    guiLuc: iso(d.guiLuc), xuLyLuc: iso(d.xuLyLuc), nguoiXuLy: String(d.nguoiXuLy || ""), ky: Number(d.ky) || 0,
    // Đăng kí cũ chỉ lưu số kỳ
    kyId: String(d.kyId || d.ky || ""),
  };
}

async function anhCua(id: string, d?: DocumentData) {
  if (d && (d.anhMoi instanceof Buffer || d.anhMoi instanceof Uint8Array)) {
    return { anh: Buffer.from(d.anhMoi).toString("base64"), loai: d.loaiAnhMoi === "image/jpeg" ? "image/jpeg" : "image/webp" };
  }
  return readMemberPhoto(id);
}

/** Thành viên xem thẻ của mình: thông tin, ảnh đang dùng (ảnh mới đang chờ nếu có) và đăng kí. */
export async function xemTheCuaToi(accountId: string) {
  const [user, dk, dot] = await Promise.all([adminDb().collection("users").doc(accountId).get(), ref(accountId).get(), dotLamThe()]);
  if (!user.exists || user.data()?.archived) throw fail("Không tìm thấy hồ sơ thành viên.", 404);
  const dangKy = docDangKy(dk.data());
  // Web chính so số kỳ để biết đã gửi thẻ kỳ này chưa; đăng kí của kỳ khác (kể cả kỳ nháp đã xóa) trả số 0
  if (dangKy) dangKy.ky = dangKy.kyId === dot.id ? dot.so : 0;
  return { the: thongTinThe(accountId, user.data()!), dangKy, anh: await anhCua(accountId, dk.data()), dot: { so: dot.so, id: dot.id, ten: dot.ten, mo: dot.mo, chot: dot.chot, ...quyenGui(accountId, dot) } };
}

const so = (v: unknown, min: number, max: number) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw fail("Căn ảnh chưa hợp lệ.");
  return Math.round(n * 1000) / 1000;
};

/** Thành viên gửi (hoặc gửi lại) đăng kí. Gửi lại sau khi đã duyệt sẽ chờ BCH duyệt lại. */
export async function dangKyThe(accountId: string, body: Record<string, unknown>) {
  const zoom = so(body.zoom ?? 1, 1, 3), x = so(body.x ?? 0, -1, 1), y = so(body.y ?? 0, -1, 1);
  const ghiChu = chu(body.ghiChu, 300);
  if (ghiChu.length > 300) throw fail("Ghi chú tối đa 300 ký tự.");
  const moi = body.anh ? photoBytes(body.anh) : null;
  const db = adminDb();
  await db.runTransaction(async (tx) => {
    const [user, dk, anhChinh] = await Promise.all([tx.get(db.collection("users").doc(accountId)), tx.get(ref(accountId)), tx.get(db.collection("member_photos").doc(accountId))]);
    if (!user.exists || user.data()?.archived) throw fail("Không tìm thấy hồ sơ thành viên.", 404);
    const dot = await dotLamThe(tx);
    if (!quyenGui(accountId, dot).duocGui) throw fail(dot.chot ? "BCH đã chốt danh sách thẻ đợt này." : "Chưa mở đăng kí làm thẻ.");
    const cu = dk.data();
    const coAnhCho = cu && (cu.anhMoi instanceof Buffer || cu.anhMoi instanceof Uint8Array);
    if (!moi && !coAnhCho && !anhChinh.exists) throw fail("Bạn tải ảnh chân dung lên trước nhé.");
    tx.set(ref(accountId), {
      mssv: thongTinThe(accountId, user.data()!).id, ky: dot.so, kyId: dot.id, trangThai: "cho", ghiChu, phanHoi: "", zoom, x, y,
      ...(moi ? { anhMoi: moi.bytes, loaiAnhMoi: moi.loai } : {}),
      guiLuc: FieldValue.serverTimestamp(), xuLyLuc: null, nguoiXuLy: "",
    }, { merge: true });
  });
  return xemTheCuaToi(accountId);
}

// ---- BCH ----

export function kiemTraQuyenThe(session: Session | null): Session {
  if (!session) throw fail("Vui lòng đăng nhập lại.", 401);
  if (session.user.role !== "Quản trị viên" && !(session.user.role === "Tổ trưởng" && groupNumber(session.user.to))) throw fail("Chỉ quản trị viên hoặc tổ trưởng xem được đăng kí thẻ.", 403);
  return session;
}
const toCuaToi = (s: Session) => (s.user.role === "Quản trị viên" ? null : groupNumber(s.user.to));

/** Danh sách đăng kí (không kèm ảnh). Tổ trưởng chỉ thấy tổ mình. */
export async function dsDangKyThe(session: Session) {
  kiemTraQuyenThe(session);
  const db = adminDb(), to = toCuaToi(session);
  const dks = await db.collection("the_thanh_vien").select("trangThai", "ghiChu", "phanHoi", "zoom", "x", "y", "guiLuc", "xuLyLuc", "nguoiXuLy", "loaiAnhMoi", "ky", "kyId").get();
  const dot = await dotLamThe();
  // Bạn có dây trong kỳ mà chưa gửi đăng kí thẻ của kỳ này, để BCH nhắc
  const daGui = new Set(dks.docs.filter((d) => docDangKy(d.data())!.kyId === dot.id).map((d) => d.id));
  const chuaGuiIds = dot.batBuoc.filter((id) => !daGui.has(id));
  const ids = [...dks.docs.map((d) => d.id), ...chuaGuiIds];
  const users = ids.length ? await db.getAll(...ids.map((id) => db.collection("users").doc(id))) : [];
  const theCua = (u: (typeof users)[number]) => (u.exists && !u.data()?.archived ? thongTinThe(u.id, u.data()!) : null);
  const chuaGui = users.slice(dks.size).flatMap((u) => { const the = theCua(u); return the && (!to || the.team === to) ? [{ hoSo: u.id, the }] : []; })
    .sort((a, b) => a.the.team.localeCompare(b.the.team) || a.the.name.localeCompare(b.the.name, "vi"));
  const dotXem = { so: dot.so, ten: dot.ten, mo: dot.mo, chot: dot.chot, soBatBuoc: dot.batBuoc.length };
  const ds = dks.docs.flatMap((d, i) => {
    const the = theCua(users[i]);
    if (!the || (to && the.team !== to)) return [];
    const dk = docDangKy(d.data())!;
    return [{ hoSo: d.id, the, ...dk, anhMoi: !!d.data().loaiAnhMoi, batBuoc: dot.batBuoc.includes(d.id), kyNay: dk.kyId === dot.id }];
  }).sort((a, b) => (a.trangThai === "cho" ? 0 : 1) - (b.trangThai === "cho" ? 0 : 1) || b.guiLuc.localeCompare(a.guiLuc));
  return { ds, chuaGui, admin: !to, to, dot: dotXem };
}

async function kiemTraHoSo(session: Session, hoSo: unknown) {
  if (typeof hoSo !== "string" || !/^[\w-]{1,128}$/.test(hoSo)) throw fail("Hồ sơ chưa hợp lệ.");
  const to = toCuaToi(session);
  if (to) {
    const u = await adminDb().collection("users").doc(hoSo).get();
    if (!u.exists || thongTinThe(hoSo, u.data()!).team !== to) throw fail("Hồ sơ này không thuộc tổ của bạn.", 403);
  }
  return hoSo;
}

/** Ảnh dùng cho thẻ của một đăng kí: ảnh mới đang chờ nếu có, không thì ảnh chính. */
export async function anhDangKyThe(session: Session, hoSo: unknown) {
  kiemTraQuyenThe(session);
  const id = await kiemTraHoSo(session, hoSo);
  return (await anhCua(id, (await ref(id).get()).data())) ?? { anh: null };
}

/** Duyệt hoặc trả lại. Duyệt thì ảnh mới thay ảnh chính của hồ sơ. */
export async function xuLyDangKyThe(session: Session, body: Record<string, unknown>) {
  kiemTraQuyenThe(session);
  const id = await kiemTraHoSo(session, body.hoSo);
  const phanHoi = chu(body.phanHoi, 300);
  if (body.viec !== "duyet" && body.viec !== "tra-lai") throw fail("Thao tác chưa đúng.");
  if (body.viec === "tra-lai" && !phanHoi) throw fail("Bạn ghi lý do trả lại để thành viên sửa nhé.");
  const db = adminDb(), ten = session.user.name || session.user.mssv;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref(id));
    const d = snap.data();
    if (!d) throw fail("Không tìm thấy đăng kí này.", 404);
    const anhMoi = d.anhMoi instanceof Buffer || d.anhMoi instanceof Uint8Array;
    if (body.viec === "duyet" && anhMoi) {
      tx.set(db.collection("member_photos").doc(id), { data: d.anhMoi, loai: d.loaiAnhMoi, mssv: d.mssv, updatedAt: FieldValue.serverTimestamp(), updatedBy: ten });
    }
    tx.update(ref(id), {
      trangThai: body.viec, phanHoi, xuLyLuc: FieldValue.serverTimestamp(), nguoiXuLy: ten,
      ...(body.viec === "duyet" && anhMoi ? { anhMoi: FieldValue.delete(), loaiAnhMoi: FieldValue.delete() } : {}),
    });
    tx.create(db.collection("operation_logs").doc(), { action: `member-card.${body.viec}`, actorId: session.accountRef.id, actorName: ten, memberId: id, timestamp: FieldValue.serverTimestamp() });
  });
  return { thongBao: body.viec === "duyet" ? "Đã duyệt thẻ." : "Đã trả lại để thành viên sửa.", duLieu: await dsDangKyThe(session) };
}
