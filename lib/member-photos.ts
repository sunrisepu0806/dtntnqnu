import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { verifyAdmin, type requireAdmin } from "@/lib/admin-guard";
import { AttendanceError } from "@/lib/attendance-service";
import { adminDb } from "@/lib/firebase-admin";

/*
 * Ảnh thành viên: mỗi hồ sơ một ảnh nhỏ (đã thu nhỏ trước khi gửi lên), lưu trong member_photos/{id hồ sơ}.
 * Quy tắc Firestore không cho trình duyệt đọc; chỉ máy chủ đọc để trả ảnh của chính người đang đăng nhập.
 */
export const PHOTO_MAX_BYTES = 200_000;
const ref = (id: string) => adminDb().collection("member_photos").doc(id);
type Session = Awaited<ReturnType<typeof requireAdmin>>;

/** Nhận ảnh dạng base64. Chỉ nhận WebP hoặc JPEG, tối đa PHOTO_MAX_BYTES. */
export function photoBytes(base64: unknown) {
  if (typeof base64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length > Math.ceil(PHOTO_MAX_BYTES / 3) * 4) {
    throw new AttendanceError("Ảnh chưa hợp lệ hoặc quá lớn.");
  }
  const bytes = Buffer.from(base64, "base64");
  const webp = bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP";
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!bytes.length || bytes.length > PHOTO_MAX_BYTES || (!webp && !jpeg)) throw new AttendanceError("Ảnh phải là WebP hoặc JPEG, tối đa 200 KB.");
  return { bytes, loai: webp ? "image/webp" : "image/jpeg" };
}

/** Admin gắn ảnh cho hồ sơ có mã sinh viên này. Ghi đè ảnh cũ nếu có. */
export async function saveMemberPhoto(session: Session, mssv: unknown, base64: unknown) {
  const code = String(mssv ?? "").trim().toLowerCase();
  if (!/^[a-z0-9_-]{1,64}$/.test(code)) throw new AttendanceError("Mã sinh viên chưa hợp lệ.");
  const { bytes, loai } = photoBytes(base64);
  const db = adminDb();
  return db.runTransaction(async (tx) => {
    await verifyAdmin(tx, session);
    // Hồ sơ cũ có thể ghi mã ở ô mssv, studentId hoặc msv, dạng chữ hoặc số
    const users = db.collection("users"), values: (string | number)[] = [code];
    if (/^\d{1,15}$/.test(code)) values.push(Number(code));
    const [byId, ...found] = await Promise.all([tx.get(users.doc(code)), ...["mssv", "studentId", "msv"].map((f) => tx.get(users.where(f, "in", values)))]);
    const ids = new Set(found.flatMap((q) => q.docs.filter((d) => !d.data().archived).map((d) => d.id)));
    if (byId.exists && !byId.data()?.archived) ids.add(byId.id);
    if (!ids.size) throw new AttendanceError(`Không có hồ sơ mã ${code}.`, 404);
    if (ids.size > 1) throw new AttendanceError(`Mã ${code} có ${ids.size} hồ sơ. Cần đối soát trước.`, 409);
    const [id] = ids;
    tx.set(ref(id), { data: bytes, loai, mssv: code, updatedAt: FieldValue.serverTimestamp(), updatedBy: session.user.name || session.user.mssv });
    tx.create(db.collection("operation_logs").doc(), { action: "member.photo", actorId: session.accountRef.id, actorName: session.user.name, memberId: id, timestamp: FieldValue.serverTimestamp() });
    return { id, size: bytes.length };
  });
}

/** Ảnh của một hồ sơ, dạng base64; null nếu chưa có. */
export async function readMemberPhoto(id: string) {
  const d = (await ref(id).get()).data();
  if (!d || !(d.data instanceof Buffer || d.data instanceof Uint8Array)) return null;
  return { anh: Buffer.from(d.data).toString("base64"), loai: d.loai === "image/jpeg" ? "image/jpeg" : "image/webp" };
}
