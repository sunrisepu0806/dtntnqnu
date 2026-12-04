import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import { AttendanceError, documentId } from "@/lib/attendance-service";
import { activityFlow, activitySessions } from "@/lib/activity-model";
import { memberScope } from "@/lib/member-scope";
import { validateScannerActivity } from "@/lib/scanner-activity";

// Thành viên tự quét QR hoạt động. Ban tổ chức mở một màn hình QR cho một ca; mã trên màn hình đổi mỗi
// BUOC_GIAY giây (HMAC của khóa bí mật theo bước thời gian), nên ảnh chụp gửi cho người ở nhà sớm hết hạn.
// Lượt ghi vào cùng sổ và cùng mã chống trùng với lượt người quét, nên một bạn chỉ được tính một lần mỗi ca.

export const BUOC_GIAY = 30;
const NHAN_TRE = 2; // nhận thêm hai mã liền trước, cho người quét chậm hay mạng yếu (tối đa khoảng 90 giây)
const MO_TOI_DA = 6 * 3600_000;
const VAI_TRO = ["Quản trị viên", "Quét mã"];

type Session = { user: { role: string; name: string; mssv: string }; accountRef: FirebaseFirestore.DocumentReference; authVersion?: string };
const kho = () => adminDb().collection("self_checkins");
const buocHienTai = (now = Date.now()) => Math.floor(now / 1000 / BUOC_GIAY);

/** Mã của một bước: 10 ký tự base64url đầu của HMAC-SHA256. Màn hình QR tính đúng như vậy bằng WebCrypto. */
export function maTheoBuoc(khoa: string, buoc: number) {
  return createHmac("sha256", Buffer.from(khoa, "hex")).update(String(buoc)).digest("base64url").slice(0, 10);
}
const maCa = (activityId: string, sessionId: string) => createHash("sha256").update(`${activityId}/${sessionId}`).digest("hex").slice(0, 20);

function kiemTraNguoiMo(session: Session | null): Session {
  if (!session) throw new AttendanceError("Vui lòng đăng nhập lại.", 401);
  if (!VAI_TRO.includes(session.user.role)) throw new AttendanceError("Chỉ quản trị viên hoặc người quét mã được mở QR tự điểm danh.", 403);
  return session;
}

/** Mở (hoặc mở lại) QR của một ca. Nhiều màn hình cùng ca dùng chung một khóa nên hiện cùng một mã. */
export async function moQr(sessionInput: Session | null, body: Record<string, unknown>) {
  const session = kiemTraNguoiMo(sessionInput);
  const activityId = documentId(body.activityId), sessionId = documentId(body.sessionId);
  await validateScannerActivity(activityId, sessionId, body.password);
  const db = adminDb(), id = maCa(activityId, sessionId), ref = kho().doc(id);
  return db.runTransaction(async (tx) => {
    const [actor, activitySnap, cu] = await Promise.all([tx.get(session.accountRef), tx.get(db.collection("activities").doc(activityId)), tx.get(ref)]);
    const a = actor.data();
    if (!a || a.disabled === true || a.role !== session.user.role || (session.authVersion !== undefined && a.authVersion !== session.authVersion)) throw new AttendanceError("Phiên đăng nhập đã hết hiệu lực.", 401);
    const activity = activitySnap.data();
    const ca = activity && activitySessions(activity).find((s) => s.id === sessionId);
    if (!activity || !ca) throw new AttendanceError("Hoạt động đã đóng hoặc không tồn tại.", 409);
    const now = Date.now(), old = cu.data();
    const conMo = old && !old.closed && old.expiresAt.toMillis() > now;
    const khoa = conMo ? String(old.secret) : randomBytes(32).toString("hex");
    const expiresAt = Timestamp.fromMillis(now + MO_TOI_DA);
    tx.set(ref, {
      activityId, sessionId, activityName: String(activity.name || ""), sessionName: ca.name, sessionDate: ca.date,
      secret: khoa, closed: false, expiresAt, openedAt: conMo ? old.openedAt : FieldValue.serverTimestamp(),
      openedBy: session.accountRef.path, openedByName: session.user.name, openedByAuth: a.authVersion ?? null,
    });
    if (!conMo) tx.create(db.collection("operation_logs").doc(), { action: "attendance.self-open", activityId, sessionId, actorId: session.accountRef.id, actorName: session.user.name, description: String(activity.name || ""), timestamp: FieldValue.serverTimestamp() });
    return { id, khoa, buocGiay: BUOC_GIAY, hetLuc: expiresAt.toMillis(), hoatDong: String(activity.name || ""), buoi: ca.name, ngay: ca.date };
  });
}

export async function dongQr(sessionInput: Session | null, body: Record<string, unknown>) {
  const session = kiemTraNguoiMo(sessionInput);
  const ref = kho().doc(documentId(body.id));
  await adminDb().runTransaction(async (tx) => {
    const [actor, snap] = await Promise.all([tx.get(session.accountRef), tx.get(ref)]);
    const a = actor.data();
    if (!a || a.disabled === true || a.role !== session.user.role) throw new AttendanceError("Phiên đăng nhập đã hết hiệu lực.", 401);
    if (!snap.exists) throw new AttendanceError("Không tìm thấy QR này.", 404);
    tx.update(ref, { closed: true, closedBy: session.user.name, closedAt: FieldValue.serverTimestamp() });
  });
  return { dong: true };
}

/** Số bạn đã tự điểm danh qua QR này (một lượt đếm, không đọc từng dòng). */
export async function demQr(sessionInput: Session | null, body: Record<string, unknown>) {
  kiemTraNguoiMo(sessionInput);
  const id = documentId(body.id);
  const [snap, count] = await Promise.all([kho().doc(id).get(), adminDb().collection("attendance").where("selfCheckIn", "==", id).count().get()]);
  const d = snap.data();
  return { soLuot: count.data().count, dangMo: !!d && !d.closed && d.expiresAt.toMillis() > Date.now() };
}

const loiHetHan = () => new AttendanceError("Mã QR đã hết hạn. Bạn quét lại mã đang hiện trên màn hình nhé.", 410);

/** Thành viên tự điểm danh. memberId lấy từ phiên của thành viên, không bao giờ từ yêu cầu. */
export async function tuDiemDanh(memberId: string, ma: unknown) {
  const m = typeof ma === "string" ? ma.match(/^([a-f0-9]{20})\.(\d{1,12})\.([A-Za-z0-9_-]{10})$/) : null;
  if (!m) throw new AttendanceError("Mã QR không đúng. Bạn quét lại mã trên màn hình nhé.");
  const [, id, buocChu, code] = m;
  const buoc = Number(buocChu), hienTai = buocHienTai();
  if (buoc > hienTai + 1 || buoc < hienTai - NHAN_TRE) throw loiHetHan();
  const db = adminDb(), ref = kho().doc(id);
  const truoc = (await ref.get()).data();
  if (!truoc) throw new AttendanceError("Mã QR không đúng. Bạn quét lại mã trên màn hình nhé.");
  const dung = Buffer.from(maTheoBuoc(String(truoc.secret), buoc)), gui = Buffer.from(code);
  if (dung.length !== gui.length || !timingSafeEqual(dung, gui)) throw new AttendanceError("Mã QR không đúng. Bạn quét lại mã trên màn hình nhé.");

  const activityId = documentId(truoc.activityId), sessionId = documentId(truoc.sessionId);
  const memberRef = db.collection("users").doc(documentId(memberId));
  // Cùng mã chống trùng với lượt người quét (attendance-service)
  const recordId = createHash("sha256").update(`${activityId}${sessionId === "legacy" ? "" : "/" + sessionId}/${memberRef.id}`).digest("hex");
  const recordRef = db.collection("attendance").doc(recordId);
  const legacyRef = (await db.collection("attendance").where("dedupKey", "==", recordId).limit(1).get()).docs[0]?.ref;

  return db.runTransaction(async (tx) => {
    const [cua, member, activitySnap, existing, legacy] = await Promise.all([
      tx.get(ref), tx.get(memberRef), tx.get(db.collection("activities").doc(activityId)), tx.get(recordRef), legacyRef ? tx.get(legacyRef) : Promise.resolve(null),
    ]);
    const w = cua.data();
    if (!w || w.closed || w.expiresAt.toMillis() <= Date.now() || w.secret !== truoc.secret) throw new AttendanceError("QR này đã đóng. Bạn báo người phụ trách điểm danh nhé.", 409);
    // Người mở QR bị khóa hay đổi vai trò thì QR hết hiệu lực
    const opener = (await tx.get(db.doc(String(w.openedBy)))).data();
    if (!opener || opener.disabled === true || !VAI_TRO.includes(opener.role) || (w.openedByAuth != null && opener.authVersion !== w.openedByAuth)) throw new AttendanceError("QR này đã đóng. Bạn báo người phụ trách điểm danh nhé.", 409);
    const data = member.data();
    if (!data || data.archived === true) throw new AttendanceError("Không tìm thấy hồ sơ thành viên của bạn.", 404);
    const activity = activitySnap.data();
    if (!activity || activity.archived || activity.isActive !== true || activityFlow(activity) !== "group") throw new AttendanceError("Hoạt động đã đóng.", 409);
    const ca = activitySessions(activity).find((s) => s.id === sessionId);
    if (!ca) throw new AttendanceError("Ca điểm danh không còn trong hoạt động.", 409);
    const scope = memberScope(data);
    if (activity.accessGroup && activity.accessGroup !== scope.accessGroup) throw new AttendanceError(`Hoạt động này dành cho Tổ ${activity.accessGroup}.`, 403);
    if (activity.accessDepartment && activity.accessDepartment !== scope.accessDepartment) throw new AttendanceError("Hoạt động này dành cho ban khác.", 403);
    const ketQua = { hoatDong: String(activity.name || ""), buoi: ca.name, ngay: ca.date };
    if (existing.data()?.archived || legacy?.data()?.archived) throw new AttendanceError("Lượt của bạn ở ca này đã được lưu trữ. Bạn liên hệ ban điều hành nhé.", 409);
    if (existing.exists || legacy?.exists) return { daCo: true, ...ketQua };
    const memberName = String(data.name || data.fullName || data.hoTen || "");
    tx.create(recordRef, {
      memberId: memberRef.id, studentId: String(data.mssv || data.studentId || memberRef.id), memberName, ...scope,
      flow: "group", sessionId, sessionName: ca.name, sessionDate: ca.date, activityDepartment: "", timestamp: FieldValue.serverTimestamp(),
      dedupKey: recordId, activityId, activityName: ketQua.hoatDong,
      scannerName: `Tự quét QR (mở bởi ${w.openedByName})`, scannerMssv: "", selfCheckIn: id,
    });
    tx.update(memberRef, { soBuoiDiemDanh: FieldValue.increment(1), groupSessions: FieldValue.increment(1) });
    tx.create(db.collection("operation_logs").doc(), {
      action: "attendance.self", flow: "group", activityId, sessionId, sessionDate: ca.date, sessionName: ca.name,
      actorId: memberRef.id, actorName: memberName, memberId: memberRef.id, memberName, points: 1, selfCheckIn: id,
      description: ketQua.hoatDong, timestamp: FieldValue.serverTimestamp(),
    });
    return { daCo: false, ...ketQua };
  });
}
