import "server-only";
import { randomInt, randomUUID } from "node:crypto";
import type { DocumentData, Transaction } from "firebase-admin/firestore";
import { verifyAdmin, type requireAdmin } from "@/lib/admin-guard";
import { AttendanceError } from "@/lib/attendance-service";
import { adminDb } from "@/lib/firebase-admin";
import { joinTermLabel, joinTermOptions, parseJoinTerm, previousTerm, termOf } from "@/lib/join-term";
import { memberGroup } from "@/lib/member-scope";
import { memberTrial } from "@/lib/member-trial";
import { groupNumber } from "@/lib/permissions";
import {
  coAo, coTien, daChot, dangKiemTra, daDong, daTich, tichKhoan, nhanTienTich, datChotSize, datGia, datCachThu, datMoDangKy, datMoDangKyThe, datChotThe, nhanDangKyThe, canLamThe, datMuaThem, ghiThuCong, huyThuCong, datSize, nhanDangKy, docThongBao, doiLoai, doiNghi, dongThu, kyMoiNhat, loaiTrongKy, moThu, nhanThongBao,
  phieuCuaKy, taoKyMoi, xoaKyNhap, themMoi, thieuGia, timKy, tongHop, veBanNhap, KHOAN, SIZE, TEN_HINH_THUC, TEN_KHOAN, TEN_KIEU,
  type DangKyAo, type GiaoDich, type Khoan, type KieuAo, type Kho, type Ky, type MuaThem,
} from "@/lib/fee-logic";

/*
 * BẢN THỬ: cả sổ thu tiền nằm trong một tài liệu fee_books/main và mọi thay đổi chạy trong một giao dịch Firestore,
 * nên hai người bấm cùng lúc không ghi đè lẫn nhau. Khi dùng thật, giao dịch ngân hàng nên tách ra từng tài liệu
 * (khóa theo id của SePay) để sổ không lớn dần.
 *
 * Danh sách người đóng lấy từ users. Mới hay cũ dựa vào ô Kỳ vào Đội (kyVaoDoi) trong hồ sơ khi kỳ thu gắn với học kỳ.
 * Hồ sơ chưa ghi Kỳ vào Đội, hoặc kỳ thu tạo theo tên tự do: ai có trong users lúc tạo sổ là thành viên cũ,
 * hồ sơ thêm sau đó là thành viên mới của kỳ đang làm (hoặc kỳ kế tiếp nếu kỳ cuối đã đóng).
 */
const SIZE_LIMIT = 900_000;
const ACCOUNT = "TAI-KHOAN-THU";
const LOG_LIMIT = 80;
const MARK_LIMIT = 500;
const SIMULATIONS = ["du", "thieu", "du-tien", "sai-ma", "tien-ra", "gui-lai", "tat-ca"] as const;
const DEPARTMENTS: Record<string, string> = { "su-kien": "Ban Sự kiện", "truyen-thong": "Ban Truyền thông" };

type AdminSession = Awaited<ReturnType<typeof requireAdmin>>;
type Saved = {
  taiKhoan: string; idTiep: number; cuoi: Record<string, unknown> | null; nhatKy: Kho["nhatKy"]; thanhVien: Kho["thanhVien"]; giaoDich: GiaoDich[];
  // Firestore không lưu được mảng lồng trong mảng, nên món mua thêm lưu theo số thứ tự thành viên
  ky: (Omit<Ky, "nghi" | "muaThem" | "dangKyAo" | "chotSize" | "dangKy" | "dangKyThe" | "chotThe" | "cachThu" | "huongDan"> & { nghi: number[]; muaThem: Record<string, MuaThem[]>; dangKyAo?: Record<string, DangKyAo>; chotSize?: boolean; dangKy?: boolean; dangKyThe?: boolean; chotThe?: boolean; cachThu?: Ky["cachThu"]; huongDan?: string })[];
};
type Book = { kho: Kho; idTiep: number; cuoi: Record<string, unknown> | null };
// to: số tổ 1–5 đã chuẩn hóa, rỗng nếu hồ sơ chưa xếp tổ
type Profile = { id: string; mssv: string; ten: string; group: string; to: string; department: string; archived: boolean; joinTerm: string };
type Conflict = { so: number; ten: string; mssv: string; muon: "moi" | "cu"; lyDo: string };

// 0: học kỳ hiện tại, 1: các kỳ sau, 2: các kỳ đã qua
const nhomKy = (k: string, hienTai: string) => k === hienTai ? 0 : k > hienTai ? 1 : 2;
const bookRef = () => adminDb().collection("fee_books").doc("main");
const random = (max: number) => randomInt(max);
const fail = (message: string, status = 409) => new AttendanceError(message, status);

function fromSaved(saved: Saved | undefined): Book | null {
  if (!saved) return null;
  return {
    idTiep: saved.idTiep, cuoi: saved.cuoi,
    kho: {
      taiKhoan: saved.taiKhoan, thanhVien: saved.thanhVien, nhatKy: saved.nhatKy,
      giaoDich: new Map(saved.giaoDich.map((g) => [g.id, g])),
      ky: saved.ky.map((k) => ({ ...k, nghi: new Set(k.nghi), muaThem: new Map(Object.entries(k.muaThem).map(([so, mon]) => [Number(so), new Set(mon)])),
        dangKyAo: new Map(Object.entries(k.dangKyAo ?? {}).map(([so, ao]) => [Number(so), ao])), chotSize: k.chotSize === true, dangKy: k.dangKy === true, dangKyThe: k.dangKyThe === true, chotThe: k.chotThe === true, cachThu: k.cachThu ?? "ca-hai", huongDan: k.huongDan ?? "",
      })),
    },
  };
}

function toSaved({ kho, idTiep, cuoi }: Book): Saved {
  return {
    taiKhoan: kho.taiKhoan, idTiep, cuoi, thanhVien: kho.thanhVien, nhatKy: kho.nhatKy.slice(0, LOG_LIMIT), giaoDich: [...kho.giaoDich.values()],
    ky: kho.ky.map((k) => ({ ...k, nghi: [...k.nghi], muaThem: Object.fromEntries([...k.muaThem].map(([so, mon]) => [String(so), [...mon]])),
      dangKyAo: Object.fromEntries([...k.dangKyAo].map(([so, ao]) => [String(so), ao])) })),
  };
}

function profile(id: string, data: DocumentData): Profile {
  return {
    id, mssv: String(data.mssv || data.studentId || data.msv || id).trim(), ten: String(data.fullName || data.name || data.hoTen || "").trim(),
    group: String(data.accessGroup || ""), to: memberGroup(data.accessGroup ?? data.to_id ?? data.to ?? data.group), department: DEPARTMENTS[data.accessDepartment] || "", archived: Boolean(data.archived),
    joinTerm: parseJoinTerm(data.kyVaoDoi) || "",
  };
}

/** Đưa hồ sơ mới vào sổ, cập nhật tên; hồ sơ đã lưu trữ thì cho nghỉ ở kỳ đang là bản nháp. */
function syncRoster(book: Book, profiles: Profile[]) {
  const { kho } = book, known = new Map(kho.thanhVien.map((tv) => [tv.id, tv]));
  const latest = kyMoiNhat(kho), fresh = kho.thanhVien.length === 0 && kho.ky.length === 0;
  for (const p of [...profiles].sort((a, b) => a.mssv.localeCompare(b.mssv) || a.id.localeCompare(b.id))) {
    const ten = (p.ten || p.mssv || "Thành viên").slice(0, 80), tv = known.get(p.id);
    if (tv) {
      tv.ten = ten;
      tv.mssv = p.mssv;
      tv.to = p.to;
      if (p.archived && latest?.trangThai === "nhap" && !latest.nghi.has(tv.so)) doiNghi(kho, latest.so, tv.so);
      continue;
    }
    if (p.archived) continue;
    if (!fresh && latest && latest.trangThai !== "dong") {
      const error = themMoi(kho, latest.so, ten, random); // có phiếu ngay nếu kỳ đang thu
      if (error) throw fail(error, 500); // không để gắn mã hồ sơ cho nhầm người
    }
    else kho.thanhVien.push({ so: Math.max(0, ...kho.thanhVien.map((x) => x.so)) + 1, ten, kyVao: fresh ? 0 : (latest?.so ?? 0) + 1 });
    Object.assign(kho.thanhVien[kho.thanhVien.length - 1], { id: p.id, mssv: p.mssv, to: p.to });
  }
}

/**
 * Theo Kỳ vào Đội trong hồ sơ, khi kỳ mới nhất gắn với học kỳ. Phiếu đã có tiền chuyển vào thì không tự đổi,
 * chỉ báo để thủ quỹ xem; kỳ đã đóng thì chỉ ảnh hưởng các kỳ sau.
 */
function applyJoinTerms(book: Book, profiles: Profile[]): Conflict[] {
  const { kho } = book, latest = kyMoiNhat(kho), conflicts: Conflict[] = [];
  if (!latest?.maKy) return conflicts;
  const keyed = new Map(kho.ky.filter((k) => k.maKy).map((k) => [k.maKy!, k.so]));
  const byId = new Map(kho.thanhVien.map((tv) => [tv.id, tv]));
  for (const p of profiles) {
    const tv = byId.get(p.id);
    if (!tv || p.archived || !p.joinTerm) continue;
    const desired = keyed.get(p.joinTerm) ?? (p.joinTerm > latest.maKy ? latest.so + 1 : 0);
    if (tv.kyVao === desired) continue;
    const want = desired === latest.so ? "moi" : "cu";
    if (latest.trangThai === "dong" || loaiTrongKy(tv, latest) === want) { tv.kyVao = desired; continue; }
    const error = doiLoai(kho, latest.so, tv.so);
    if (error) conflicts.push({ so: tv.so, ten: tv.ten, mssv: p.mssv, muon: want, lyDo: error });
    else tv.kyVao = desired;
  }
  return conflicts;
}

/**
 * sync: đọc cả users để đồng bộ danh sách (khoảng 300 lượt đọc). Chỉ thủ quỹ mở sổ mới đồng bộ; tổ trưởng tích và thành viên
 * xem phiếu chỉ đọc một tài liệu sổ, dùng mssv và tổ đã chép vào sổ ở lần đồng bộ gần nhất.
 */
async function load(tx: Transaction, sync: boolean) {
  const [snapshot, users] = await Promise.all([tx.get(bookRef()), sync ? tx.get(adminDb().collection("users")) : null]);
  const book = fromSaved(snapshot.data() as Saved | undefined) ?? { idTiep: 1, cuoi: null, kho: { taiKhoan: ACCOUNT, thanhVien: [], ky: [], giaoDich: new Map(), nhatKy: [] } };
  const before = snapshot.exists ? JSON.stringify(toSaved(book)) : "";
  if (!users) return { book, profiles: bookProfiles(book.kho), before, conflicts: [] };
  const profiles = users.docs.map((doc) => profile(doc.id, doc.data()));
  syncRoster(book, profiles);
  const conflicts = applyJoinTerms(book, profiles);
  return { book, profiles, before, conflicts };
}

/** Hồ sơ dựng lại từ sổ khi không đọc users. Không có Kỳ vào Đội nên không xếp lại mới, cũ. */
const bookProfiles = (kho: Kho): Profile[] => kho.thanhVien.filter((tv) => tv.id).map((tv) => ({
  id: tv.id!, mssv: tv.mssv ?? "", ten: tv.ten, group: tv.to ?? "", to: tv.to ?? "", department: "", archived: false, joinTerm: "",
}));

function save(tx: Transaction, book: Book, before: string) {
  const text = JSON.stringify(toSaved(book));
  if (text === before) return;
  if (text.length > SIZE_LIMIT) throw fail("Sổ thu của bản thử đã quá lớn. Hãy bấm Làm lại.", 413);
  tx.set(bookRef(), JSON.parse(text));
}

/** Mọi việc đọc và ghi sổ đều chạy trong một giao dịch. Quản trị viên được kiểm tra lại ngay trong giao dịch đó. */
type Context = { tx: Transaction; conflicts: Conflict[] };
async function withBook<T>(session: AdminSession | null, work: (book: Book, profiles: Profile[], context: Context) => T) {
  // Thủ quỹ mở sổ thì đồng bộ hồ sơ; thành viên (session null) chỉ đọc sổ
  return inBook(session && (async (tx) => { await verifyAdmin(tx, session); return ""; }), work, session !== null);
}

/** check trả về tổ của người thao tác: rỗng là admin (mọi tổ). */
async function inBook<T>(check: ((tx: Transaction) => Promise<string>) | null, work: (book: Book, profiles: Profile[], context: Context & { group: string }) => T, sync = false) {
  return adminDb().runTransaction(async (tx) => {
    const group = check ? await check(tx) : "";
    const { book, profiles, before, conflicts } = await load(tx, sync);
    const result = work(book, profiles, { tx, conflicts, group });
    save(tx, book, before);
    return result;
  });
}

const now = () => new Date().toISOString();
const money = (n: number) => n.toLocaleString("vi-VN") + "đ";
const log = (kho: Kho, viec: string) => kho.nhatKy.unshift({ luc: now(), viec });

function view(kho: Kho, profiles: Profile[], conflicts: Conflict[], soKy?: unknown) {
  const ky = timKy(kho, soKy) ?? kyMoiNhat(kho);
  const people = new Map(profiles.map((p) => [p.id, p]));
  const summary = kho.ky.map((k) => {
    const t = k.trangThai === "nhap" ? null : tongHop(kho, k);
    return { so: k.so, ten: k.ten, trangThai: k.trangThai, conNo: t ? t.phaiThu - t.daThu : 0, nguoiNo: t ? t.dem.chua : 0 };
  });
  // Học kỳ có thể chọn cho kỳ thu tiếp theo: sau học kỳ của kỳ trước
  const lastKey = kho.ky.findLast((k) => k.maKy)?.maKy ?? "";
  // Học kỳ hiện tại đứng đầu (mặc định), rồi kỳ sau, rồi các kỳ cũ hơn
  const hienTai = termOf(new Date());
  const nextTerms = joinTermOptions(new Date()).filter((k) => k > lastKey)
    .sort((a, b) => nhomKy(a, hienTai) - nhomKy(b, hienTai) || (a > hienTai ? a.localeCompare(b) : b.localeCompare(a)))
    .map((k) => ({ ma: k, ten: joinTermLabel(k) }));
  if (!ky) return { cacKy: summary, ky: null, tongHop: null, thanhVien: [], giaoDich: [], nhatKy: kho.nhatKy.slice(0, 30), hocKyTiep: nextTerms, xungDot: [] };
  const phieu = new Map(phieuCuaKy(kho, ky).map((p) => [p.thanhVien, p]));
  const latest = ky === kyMoiNhat(kho);
  const paidSomething = new Set([...kho.giaoDich.values()].filter((g) => g.ky === ky.so).map((g) => g.thanhVien));
  return {
    cacKy: summary,
    ky: { so: ky.so, ten: ky.ten, maKy: ky.maKy ?? "", chotSize: ky.chotSize, dangKy: ky.dangKy, dangKyThe: ky.dangKyThe, chotThe: ky.chotThe, cachThu: ky.cachThu, huongDan: ky.huongDan, trangThai: ky.trangThai, gia: ky.gia, laMoiNhat: latest, coTien: coTien(kho, ky.so), thieuGia: thieuGia(ky) },
    hocKyTiep: nextTerms, xungDot: latest ? conflicts : [], aoTheoSize: sizeSummary(kho, ky),
    tongHop: tongHop(kho, ky),
    thanhVien: kho.thanhVien.filter((tv) => phieu.has(tv.so) || ky.trangThai === "nhap").map((tv) => {
      const p = phieu.get(tv.so), person = people.get(tv.id ?? "");
      const daNop = daDong(kho, ky.so, tv.so);
      const manual = [...kho.giaoDich.values()].find((g) => g.thuCong && !g.thuCong.khoan && g.ky === ky.so && g.thanhVien === tv.so && g.trangThai === "ghi-nhan");
      return {
        so: tv.so, ten: tv.ten, mssv: person?.mssv ?? "", group: person?.group ?? "", roiDoi: !person || person.archived,
        kyVaoDoi: joinTermLabel(person?.joinTerm ?? ""),
        coAo: !!p && coAo(p), ao: ky.dangKyAo.get(tv.so) ?? null,
        loai: p?.loai ?? loaiTrongKy(tv, ky), nghi: !p, khoan: p?.khoan ?? [], tong: p?.tong ?? 0, daNop, dongDu: !!p && p.tong > 0 && daNop >= p.tong,
        daTich: [...daTich(kho, ky.so, tv.so).keys()],
        dangKiemTra: !daNop && dangKiemTra(kho, ky.so, tv.so),
        thuCong: manual ? { id: manual.id, hinhThuc: TEN_HINH_THUC[manual.thuCong!.hinhThuc], nguoiGhi: manual.thuCong!.nguoiGhi, luc: manual.luc } : null,
        doiDuoc: latest && ky.trangThai !== "dong" && !!p && !paidSomething.has(tv.so),
      };
    }),
    giaoDich: [...kho.giaoDich.values()].reverse().slice(0, 200).map((g) => ({
      ...g, tenKy: timKy(kho, g.ky)?.ten ?? null, tenNguoi: kho.thanhVien.find((tv) => tv.so === g.thanhVien)?.ten ?? null,
    })),
    nhatKy: kho.nhatKy.slice(0, 30),
  };
}
export type FeeView = ReturnType<typeof view>;

/** Số áo theo kiểu và size, số dây, để gửi xưởng. Bản nháp tính theo đăng ký hiện tại. */
function sizeSummary(kho: Kho, ky: Ky) {
  const count = { nam: Object.fromEntries(SIZE.nam.map((s) => [s, 0])), nu: Object.fromEntries(SIZE.nu.map((s) => [s, 0])) } as Record<KieuAo, Record<string, number>>;
  let missing = 0, total = 0, day = 0;
  for (const p of phieuCuaKy(kho, ky)) {
    if (p.khoan.some((k) => k.khoan === "day")) day++;
    if (!coAo(p)) continue;
    total++;
    const ao = ky.dangKyAo.get(p.thanhVien);
    if (ao) count[ao.kieu][ao.size]++;
    else missing++;
  }
  return { count, missing, total, day };
}

export function viewFees(session: AdminSession, soKy?: unknown) {
  return withBook(session, ({ kho }, profiles, { conflicts }) => view(kho, profiles, conflicts, soKy));
}

function simulate(book: Book, ky: Ky, cach: string, so: unknown): string {
  const { kho } = book;
  const receive = (content: string, amount: number, transferType: "in" | "out" = "in") => {
    const data = { id: book.idTiep++, accountNumber: kho.taiKhoan, code: null, content, transferType, transferAmount: amount };
    book.cuoi = data;
    return nhanThongBao(kho, docThongBao(data)!, now()).giaoDich;
  };
  if (cach === "gui-lai") {
    if (!book.cuoi) throw fail("Chưa có giao dịch nào để gửi lại.");
    const thongBao = docThongBao(book.cuoi);
    if (!thongBao) throw fail("Chưa gửi lại được.");
    return nhanThongBao(kho, thongBao, now()).trung ? "Thông báo gửi lại đã được nhận ra, không cộng thêm tiền" : "Chưa gửi lại được";
  }
  if (cach === "sai-ma") return "Chưa cộng tiền, cần kiểm tra: " + receive("dong tien quen ghi ma", 100000).lyDo;
  if (cach === "tien-ra") return receive("Tien ra thu nghiem", 100000, "out").lyDo;
  if (ky.trangThai !== "mo") throw fail("Hãy mở thu trước khi thử.");
  if (cach === "tat-ca") {
    let count = 0;
    for (const p of ky.phieu) if (!daDong(kho, ky.so, p.thanhVien) && receive(`${p.ma} dong tien`, p.tong).trangThai === "ghi-nhan") count++;
    return `Đã ghi nhận đủ cho thêm ${count} bạn`;
  }
  const p = ky.phieu.find((x) => x.thanhVien === so);
  if (!p) throw fail("Bạn này không có phiếu trong kỳ.");
  const amount = cach === "du" ? p.tong : cach === "thieu" ? Math.max(Math.floor(p.tong / 2), 1) : p.tong + 20000;
  const g = receive(`${p.ma} dong tien`, amount);
  return (g.trangThai === "can-kiem-tra" ? "Chưa cộng tiền, cần kiểm tra: " : "") + g.lyDo;
}

/** Đánh dấu thành viên mới theo danh sách MSSV dán vào, ví dụ danh sách trúng tuyển của kỳ. */
function markNew(kho: Kho, ky: Ky, profiles: Profile[], text: unknown, onChange: (so: number) => void) {
  if (typeof text !== "string" || !text.trim()) throw fail("Bạn dán danh sách mã sinh viên nhé.", 400);
  const list = [...new Set(text.toLowerCase().split(/[\s,;]+/).filter(Boolean))];
  if (list.length > MARK_LIMIT) throw fail(`Mỗi lần tối đa ${MARK_LIMIT} mã.`, 400);
  const byMssv = new Map(profiles.map((p) => [p.mssv.toLowerCase(), p.id]));
  let changed = 0, already = 0;
  const missing: string[] = [], refused: string[] = [];
  for (const mssv of list) {
    const tv = kho.thanhVien.find((x) => x.id && x.id === byMssv.get(mssv));
    const p = tv && phieuCuaKy(kho, ky).find((x) => x.thanhVien === tv.so);
    if (!tv || !p) missing.push(mssv);
    else if (p.loai === "moi") already++;
    else if (doiLoai(kho, ky.so, tv.so)) refused.push(mssv);
    else { changed++; onChange(tv.so); }
  }
  if (!changed && !already) throw fail(`Không đổi được mã nào. ${missing.length ? `Không có trong kỳ: ${missing.slice(0, 10).join(", ")}.` : ""}${refused.length ? ` Không đổi được: ${refused.slice(0, 10).join(", ")}.` : ""}`);
  return [
    `${ky.ten}: đánh dấu ${changed} thành viên mới`, already ? `${already} bạn đã là thành viên mới` : "",
    missing.length ? `không có trong kỳ: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? "…" : ""}` : "",
    refused.length ? `không đổi được vì đã chuyển tiền hoặc từng đóng áo, dây: ${refused.slice(0, 10).join(", ")}` : "",
  ].filter(Boolean).join("; ");
}

/** Các việc của thủ quỹ. Trả về thông báo và sổ sau khi làm. */
export async function changeFees(session: AdminSession, body: Record<string, unknown>) {
  // Web thật chỉ thu tay qua tổ trưởng: không giả lập giao dịch, không xóa sổ, không bật SePay
  if (!memberTrial() && (body.viec === "lam-lai" || body.viec === "gia-lap" || (body.viec === "cach-thu" && body.cach !== "thu-cong"))) {
    throw new AttendanceError("Web thật chỉ thu tay qua tổ trưởng.", 400);
  }
  if (body.viec === "lam-lai") {
    await adminDb().runTransaction(async (tx) => { await verifyAdmin(tx, session); tx.delete(bookRef()); });
    return { thongBao: "Đã xóa sổ thu thử. Mọi hồ sơ hiện có được tính là thành viên cũ.", duLieu: await viewFees(session) };
  }
  return withBook(session, (book, profiles, { tx, conflicts }) => {
    const { kho } = book, ky = timKy(kho, body.ky), actor = session.user.name || session.user.mssv;
    // Kỳ gắn với học kỳ: đổi mới hoặc cũ bằng tay thì ghi luôn vào hồ sơ, để lần sau sổ không tự đổi lại
    const writeJoinTerm = (so: number) => {
      const tv = kho.thanhVien.find((x) => x.so === so), latest = kyMoiNhat(kho);
      if (!tv?.id || !latest?.maKy) return;
      const kyVaoDoi = loaiTrongKy(tv, latest) === "moi" ? latest.maKy : previousTerm(latest.maKy);
      tx.update(adminDb().collection("users").doc(tv.id), { kyVaoDoi });
      if (profiles.find((p) => p.id === tv.id)) profiles.find((p) => p.id === tv.id)!.joinTerm = kyVaoDoi;
    };
    const tv = kho.thanhVien.find((x) => x.so === body.so);
    const done = (error: string | null, text: () => string) => {
      if (error) throw fail(error);
      const message = text();
      log(kho, `${actor}: ${message}`);
      return message;
    };
    let message: string;
    switch (body.viec) {
      case "tao-ky": {
        const hocKy = typeof body.hocKy === "string" ? body.hocKy : undefined;
        message = done(taoKyMoi(kho, hocKy === undefined ? body.ten : `Học kỳ ${hocKy.slice(-1)} năm ${joinTermLabel(hocKy).split(" ")[1] ?? ""}`, hocKy, randomUUID()), () => `tạo bản nháp ${kyMoiNhat(kho).ten}`);
        // Kỳ mới gắn với học kỳ: xếp lại mới và cũ theo hồ sơ ngay
        conflicts.splice(0, conflicts.length, ...applyJoinTerms(book, profiles));
        break;
      }
      case "xoa-ky": {
        const ten = ky?.ten;
        message = done(xoaKyNhap(kho, body.ky), () => `xóa bản nháp ${ten}`);
        break;
      }
      case "dat-gia": {
        const before = ky && { ...ky.gia };
        message = done(datGia(kho, body.ky, body.gia), () => `${ky!.ten}: đổi giá ${KHOAN.map((k) => `${TEN_KHOAN[k].toLowerCase()} ${money(before![k])} → ${money(ky!.gia[k])}`).join(", ")}`);
        break;
      }
      case "mo-thu": {
        const draft = ky?.trangThai === "nhap";
        if (ky && !memberTrial() && ky.cachThu !== "thu-cong") throw fail("Ghi lời nhắn cách nộp tiền rồi mới mở thu.");
        message = done(moThu(kho, body.ky, random), () => draft ? `${ky!.ten}: chốt giá và mở thu ${ky!.phieu.length} bạn` : `${ky!.ten}: mở thu lại`);
        break;
      }
      case "dong-thu": message = done(dongThu(kho, body.ky), () => `${ky!.ten}: đóng thu`); break;
      case "ve-nhap": message = done(veBanNhap(kho, body.ky), () => `${ky!.ten}: hủy các phiếu để sửa giá`); break;
      case "doi-loai": message = done(doiLoai(kho, body.ky, body.so), () => { writeJoinTerm(tv!.so); return `${ky!.ten}: đổi ${tv!.ten} thành thành viên ${loaiTrongKy(tv!, ky!) === "moi" ? "mới" : "cũ"}`; }); break;
      case "doi-nghi": message = done(doiNghi(kho, body.ky, body.so), () => `${ky!.ten}: ${tv!.ten} ${ky!.nghi.has(tv!.so) ? "nghỉ kỳ này" : "tham gia lại"}`); break;
      case "cach-thu": message = done(datCachThu(kho, body.ky, body.cach, body.huongDan), () => `${ky!.ten}: cách thu ${({ sepay: "SePay", "thu-cong": "thủ công", "ca-hai": "SePay và thủ công" } as const)[ky!.cachThu]}`); break;
      case "thu-cong": message = done(ghiThuCong(kho, body.ky, body.so, body.hinhThuc, actor, now()), () => `${ky!.ten}: ghi nhận ${tv!.ten} đã đóng đủ, thu ${TEN_HINH_THUC[body.hinhThuc as keyof typeof TEN_HINH_THUC]}`); break;
      case "huy-thu-cong": {
        const g = kho.giaoDich.get(body.id as number), who = kho.thanhVien.find((x) => x.so === g?.thanhVien)?.ten;
        message = done(huyThuCong(kho, body.id), () => `hủy ghi nhận thu thủ công của ${who ?? "thành viên"}`);
        break;
      }
      case "mo-dang-ky-the": message = done(datMoDangKyThe(kho, body.ky, body.mo), () => `${ky!.ten}: ${body.mo ? "mở" : "tạm đóng"} đăng kí làm thẻ`); break;
      case "chot-the": message = done(datChotThe(kho, body.ky, body.chot), () => `${ky!.ten}: ${body.chot ? "chốt danh sách thẻ" : "mở lại đăng kí thẻ"}`); break;
      case "mo-dang-ky": message = done(datMoDangKy(kho, body.ky, body.mo), () => `${ky!.ten}: ${body.mo ? "mở" : "đóng"} đăng ký áo, dây`); break;
      case "dat-size": message = done(datSize(kho, body.ky, body.so, body.kieu, body.size, true), () => `${ky!.ten}: đăng ký ${TEN_KIEU[body.kieu as KieuAo].toLowerCase()} size ${body.size} cho ${tv!.ten}`); break;
      case "chot-size": message = done(datChotSize(kho, body.ky, body.chot), () => `${ky!.ten}: ${body.chot ? "chốt danh sách áo, dây gửi xưởng" : "mở lại đăng ký áo, dây"}`); break;
      case "mua-them": message = done(datMuaThem(kho, body.ky, body.so, body.khoan, body.mua), () => `${ky!.ten}: ${tv!.ten} ${body.mua ? "chọn mua" : "bỏ mua"} ${TEN_KHOAN[body.khoan as Khoan].toLowerCase()}`); break;
      case "danh-dau-moi": {
        if (!ky) throw fail("Không tìm thấy kỳ thu.");
        if (ky !== kyMoiNhat(kho) || ky.trangThai === "dong") throw fail("Chỉ đánh dấu được ở kỳ mới nhất khi chưa đóng thu.");
        message = done(null, () => markNew(kho, ky, profiles, body.danhSach, writeJoinTerm));
        break;
      }
      case "da-xem": {
        const g = kho.giaoDich.get(body.id as number);
        if (!g || g.trangThai !== "can-kiem-tra") throw fail("Không tìm thấy khoản cần kiểm tra.");
        message = g.daXem ? "Khoản này đã được đánh dấu" : done(null, () => { g.daXem = true; return `đánh dấu đã xem giao dịch #${g.id}`; });
        break;
      }
      case "gia-lap": {
        if (!ky) throw fail("Không tìm thấy kỳ thu.");
        if (!SIMULATIONS.includes(body.cach as (typeof SIMULATIONS)[number])) throw fail("Cách thử chưa đúng.", 400);
        message = simulate(book, ky, String(body.cach), body.so);
        break;
      }
      default: throw fail("Thao tác chưa hợp lệ.", 400);
    }
    // Sau khi đổi tay, hồ sơ đã khớp nên bỏ các báo chưa khớp của những bạn này
    const remaining = conflicts.filter((c) => {
      const tv = kho.thanhVien.find((x) => x.so === c.so), latest = kyMoiNhat(kho);
      return tv && latest && loaiTrongKy(tv, latest) !== c.muon && profiles.find((p) => p.id === tv.id)?.joinTerm !== (c.muon === "moi" ? latest.maKy : previousTerm(latest.maKy ?? ""));
    });
    return { thongBao: message + ".", duLieu: view(kho, profiles, remaining, body.viec === "tao-ky" || body.viec === "xoa-ky" ? undefined : body.ky) };
  });
}

// ---- Thu theo tổ: tổ trưởng tích dây, áo, quỹ cho thành viên trong tổ mình ----

/** Kiểm tra lại người thao tác ngay trong giao dịch. Trả về tổ của tổ trưởng; admin trả về rỗng. */
async function verifyStaff(tx: Transaction, session: AdminSession) {
  const [actor, login] = await Promise.all([tx.get(session.accountRef), tx.get(session.sessionRef)]);
  const data = actor.data();
  if (!data || data.disabled || data.authVersion !== session.authVersion || !login.exists || login.data()?.expiresAt.toMillis() <= Date.now()) throw fail("Phiên đăng nhập đã thay đổi.", 401);
  if (data.role === "Quản trị viên") return "";
  const group = data.role === "Tổ trưởng" ? groupNumber(data.to_id || data.to) : null;
  if (!group) throw fail("Chỉ tổ trưởng hoặc admin được thu tiền theo tổ.", 403);
  return group;
}

const TO = ["1", "2", "3", "4", "5"];

function groupView(kho: Kho, group: string, chon: unknown, soKy?: unknown) {
  const terms = kho.ky.filter((k) => k.trangThai !== "nhap");
  const ky = terms.find((k) => k.so === soKy) ?? terms[terms.length - 1];
  const to = group || (typeof chon === "string" && TO.includes(chon) ? chon : "");
  // Sổ có người chưa được chép tổ: thủ quỹ cần mở trang Thu tiền một lần để đồng bộ hồ sơ
  const base = { laAdmin: !group, to, canDongBo: kho.thanhVien.some((tv) => tv.id && tv.mssv === undefined), cacKy: [...terms].reverse().map((k) => ({ so: k.so, ten: k.ten, trangThai: k.trangThai })) };
  if (!ky) return { ...base, ky: null, thanhVien: [], tong: null, theoTo: [] };
  const all = phieuCuaKy(kho, ky).map((p) => {
    const tv = kho.thanhVien.find((x) => x.so === p.thanhVien)!;
    const tich = daTich(kho, ky.so, tv.so), daNop = daDong(kho, ky.so, tv.so);
    const tienTich = [...tich.values()].reduce((s, g) => s + g.soTien, 0);
    const tienGiu = [...tich.values()].reduce((s, g) => s + (g.thuCong?.nopQuy ? 0 : g.soTien), 0);
    const duNgoai = daNop > tienTich; // thủ quỹ đã ghi nhận đủ cả phiếu, không tích từng mục được nữa
    return {
      so: tv.so, ten: tv.ten, mssv: tv.mssv ?? "", to: tv.to ?? "", loai: p.loai, tong: p.tong, daNop, tienTich, tienGiu, duNgoai,
      canSize: coAo(p) && !ky.dangKyAo.has(tv.so), ao: ky.dangKyAo.get(tv.so) ?? null,
      // Tổ trưởng chọn size được khi kỳ đang thu và thủ quỹ chưa chốt danh sách gửi xưởng
      doiSize: coAo(p) && ky.trangThai === "mo" && (!ky.chotSize || !group) && !tich.has("ao") && !duNgoai,
      khoan: p.khoan.map((x) => {
        const g = tich.get(x.khoan);
        return { khoan: x.khoan, soTien: x.soTien, da: duNgoai || !!g, khoa: !!g?.thuCong?.nopQuy && !!group, nopQuy: g?.thuCong?.nopQuy ?? null, nguoiGhi: g?.thuCong?.nguoiGhi ?? null, luc: g?.luc ?? null };
      }),
    };
  });
  const sum = (rows: typeof all, f: (r: (typeof all)[number]) => number) => rows.reduce((s, r) => s + f(r), 0);
  const rows = all.filter((r) => !to || r.to === to).sort((a, b) => a.to.localeCompare(b.to) || a.ten.localeCompare(b.ten, "vi"));
  return {
    ...base, ky: { so: ky.so, ten: ky.ten, trangThai: ky.trangThai },
    thanhVien: rows,
    tong: {
      soNguoi: rows.length, du: rows.filter((r) => r.daNop >= r.tong).length, phaiThu: sum(rows, (r) => r.tong), daThu: sum(rows, (r) => r.daNop), tienTich: sum(rows, (r) => r.tienTich), tienGiu: sum(rows, (r) => r.tienGiu),
      theoMuc: KHOAN.map((k) => ({ khoan: k, can: rows.filter((r) => r.khoan.some((x) => x.khoan === k)).length, da: rows.filter((r) => r.khoan.some((x) => x.khoan === k && x.da)).length })),
    },
    // Chỉ admin thấy: tiền mỗi tổ trưởng đã tích, để đối chiếu khi tổ trưởng nộp lại
    theoTo: group ? [] : [...TO, ""].map((t) => {
      const ds = all.filter((r) => r.to === t);
      return { to: t, soNguoi: ds.length, du: ds.filter((r) => r.daNop >= r.tong).length, tienTich: sum(ds, (r) => r.tienTich), tienGiu: sum(ds, (r) => r.tienGiu), conLai: sum(ds, (r) => r.tong - r.daNop) };
    }).filter((x) => x.soNguoi > 0),
  };
}
export type GroupFeeView = ReturnType<typeof groupView>;

export function viewGroupFees(session: AdminSession, chon?: unknown, soKy?: unknown) {
  return inBook((tx) => verifyStaff(tx, session), ({ kho }, _profiles, { group }) => groupView(kho, group, chon, soKy));
}

export function tickGroupFee(session: AdminSession, body: Record<string, unknown>) {
  return inBook((tx) => verifyStaff(tx, session), ({ kho }, _profiles, { group }) => {
    const ky = timKy(kho, body.ky), actor = session.user.name || session.user.mssv;
    if (!ky) throw fail("Không tìm thấy kỳ thu.", 404);
    let message: string;
    if (body.viec === "nhan-tien") {
      // Chỉ thủ quỹ (admin) xác nhận đã nhận tiền của một tổ
      if (group) throw fail("Chỉ thủ quỹ xác nhận đã nhận tiền.", 403);
      const to = typeof body.toNhan === "string" && TO.includes(body.toNhan) ? body.toNhan : null;
      if (!to) throw fail("Chọn tổ đã nộp tiền.", 400);
      const result = nhanTienTich(kho, ky.so, (so) => kho.thanhVien.find((x) => x.so === so)?.to === to, now());
      if (typeof result === "string") throw fail(result);
      message = `${ky.ten}: đã nhận ${money(result.tien)} từ tổ ${to} (${result.soMuc} mục)`;
    } else {
      const tv = kho.thanhVien.find((x) => x.so === body.so);
      if (!tv) throw fail("Không tìm thấy thành viên trong kỳ.", 404);
      if (group && tv.to !== group) throw fail("Chỉ sửa được cho thành viên trong tổ mình.", 403);
      if (body.viec === "size") {
        const p = phieuCuaKy(kho, ky).find((x) => x.thanhVien === tv.so);
        if (ky.trangThai !== "mo") throw fail("Chỉ chọn size khi kỳ đang thu.");
        if (p && daTich(kho, ky.so, tv.so).has("ao")) throw fail("Đã tích áo nên không đổi size ở đây. Bỏ tích áo trước, hoặc báo thủ quỹ.");
        const error = datSize(kho, ky.so, tv.so, body.kieu, body.size, !group);
        if (error) throw fail(error);
        message = `${ky.ten}: chọn ${TEN_KIEU[body.kieu as KieuAo].toLowerCase()} size ${body.size} cho ${tv.ten}`;
      } else {
        const error = tichKhoan(kho, ky.so, tv.so, body.khoan, body.tich, actor, now(), !group);
        if (error) throw fail(error);
        message = `${ky.ten}: ${body.tich ? "tích đã nộp" : "bỏ tích"} ${TEN_KHOAN[body.khoan as Khoan].toLowerCase()} của ${tv.ten}`;
      }
    }
    log(kho, `${actor}${group ? ` (tổ ${group})` : ""}: ${message}`);
    return { thongBao: message + ".", duLieu: groupView(kho, group, body.to, ky.so) };
  });
}

// ---- Phần dành cho thành viên: chỉ phiếu của chính tài khoản đang đăng nhập ----

function memberSheets(kho: Kho, accountId: string) {
  const tv = kho.thanhVien.find((x) => x.id === accountId);
  if (!tv) return [];
  return [...kho.ky].reverse().flatMap((ky) => {
    // Bản nháp chỉ hiện khi đang nhận đăng ký áo, dây; chưa có mã chuyển khoản
    const draft = ky.trangThai === "nhap";
    if (draft && !ky.dangKy) return [];
    const p = phieuCuaKy(kho, ky).find((x) => x.thanhVien === tv.so);
    if (!p) return [];
    const daNop = daDong(kho, ky.so, tv.so), pending = !daNop && dangKiemTra(kho, ky.so, tv.so);
    return [{
      ky: { so: ky.so, ten: ky.ten, trangThai: ky.trangThai, cachThu: memberTrial() ? ky.cachThu : "thu-cong" as const, huongDan: ky.huongDan }, thieuGia: draft ? thieuGia(ky) : [], loai: p.loai, khoan: p.khoan, tong: p.tong, daNop, dangKiemTra: pending,
      dongDu: p.tong > 0 && daNop >= p.tong, daTich: [...daTich(kho, ky.so, tv.so).keys()],
      giaMuaThem: p.loai === "cu" ? { ao: ky.gia.ao, day: ky.gia.day } : null,
      coAo: coAo(p), ao: ky.dangKyAo.get(tv.so) ?? null, doiSize: nhanDangKy(ky) && !ky.chotSize,
      chonDuoc: p.loai === "cu" && nhanDangKy(ky) && !ky.chotSize && !coTien(kho, ky.so, tv.so),
      // Mã chỉ hiện khi còn phải chuyển; đang chờ kiểm tra thì ẩn để không chuyển thêm.
      // Phiếu có áo thì phải đăng ký size trước, để số tiền và số áo gửi xưởng khớp nhau.
      ma: ky.trangThai === "mo" && !daNop && !pending && (!coAo(p) || ky.dangKyAo.has(tv.so)) ? p.ma : null,
    }];
  });
}

export function memberFees(accountId: string) {
  return withBook(null, ({ kho }) => memberSheets(kho, accountId));
}

export function memberSetSize(accountId: string, body: Record<string, unknown>) {
  return withBook(null, ({ kho }) => {
    const tv = kho.thanhVien.find((x) => x.id === accountId), ky = timKy(kho, body.ky);
    if (!tv || !ky) throw fail("Không tìm thấy phiếu của bạn.", 404);
    const error = datSize(kho, ky.so, tv.so, body.kieu, body.size);
    if (error) throw fail(error);
    log(kho, `${tv.ten} đăng ký ${TEN_KIEU[body.kieu as KieuAo].toLowerCase()} size ${body.size} trong ${ky.ten}`);
    return memberSheets(kho, accountId);
  });
}

export function memberChooseExtra(accountId: string, body: Record<string, unknown>) {
  return withBook(null, ({ kho }) => {
    const tv = kho.thanhVien.find((x) => x.id === accountId), ky = timKy(kho, body.ky);
    if (!tv || !ky) throw fail("Không tìm thấy phiếu của bạn.", 404);
    // Thành viên chỉ tự chọn khi đang nhận đăng ký và chưa chốt; thủ quỹ thì vẫn đổi giúp được
    if (!nhanDangKy(ky)) throw fail(ky.trangThai === "nhap" ? "Chưa mở đăng ký áo, dây." : "Kỳ thu đã đóng nên không đổi được.");
    if (ky.chotSize) throw fail(daChot);
    const error = datMuaThem(kho, ky.so, tv.so, body.khoan, body.mua);
    if (error) throw fail(error);
    log(kho, `${tv.ten} tự ${body.mua ? "chọn mua" : "bỏ mua"} ${TEN_KHOAN[body.khoan as Khoan].toLowerCase()} trong ${ky.ten}`);
    return memberSheets(kho, accountId);
  });
}

/** Đợt làm thẻ là kỳ thu mới nhất. Đọc trong giao dịch nếu có, để đăng kí thẻ không lọt qua lúc vừa đóng. */
export async function dotLamThe(tx?: Transaction) {
  const snap = tx ? await tx.get(bookRef()) : await bookRef().get();
  const book = fromSaved(snap.data() as Saved | undefined);
  const ky = book ? kyMoiNhat(book.kho) as Ky | undefined : undefined;
  if (!ky) return { so: 0, id: "", ten: "", mo: false, chot: false, dong: true, batBuoc: [] as string[] };
  // Mã hồ sơ của những bạn có dây trong kỳ, bắt buộc làm thẻ mới
  const can = canLamThe(book!.kho, ky);
  const batBuoc = book!.kho.thanhVien.flatMap((tv) => (tv.id && can.has(tv.so) ? [tv.id] : []));
  // Đăng kí thẻ gắn với mã kỳ; kỳ cũ chưa có mã thì dùng số kỳ
  return { so: ky.so, id: ky.id ?? String(ky.so), ten: ky.ten, mo: nhanDangKyThe(ky), chot: ky.chotThe, dong: ky.trangThai === "dong", batBuoc };
}
