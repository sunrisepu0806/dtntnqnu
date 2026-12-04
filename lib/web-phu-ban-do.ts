import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { adminDb } from "@/lib/firebase-admin";
import { KHUNG, chieu } from "@/lib/ban-do-binh-dinh";
import { chu, chuanLink, fail, kiemTraNguoiSua, kiemTraQuyen, type Session } from "@/lib/web-phu";

/*
 * Quản trị web phụ · Bản đồ: điểm đến mới (từ số 12) do Đội tự thêm. 11 điểm đầu vẫn nằm trong code web chính.
 * Cả danh sách nằm trong một tài liệu web_phu/ban_do; mỗi ảnh là một tài liệu web_phu_anh/{id} (đã nén, tối đa 600 KB).
 */

export const SO_DAU = 12; // web chính đã có điểm 1–11
export const TOI_DA_DIEM = 100;
export const TOI_DA_ANH_THEM = 4;
export const ANH_TOI_DA = 600 * 1024;
const LOAI_ANH = { webp: "image/webp", jpeg: "image/jpeg" } as const;

export type DiemMoi = {
  id: string; so: number; lat: number; lon: number; trongQuyNhon: boolean; ganDung: boolean;
  ten: string; ngay: string; noi: string; moTa: string; the: string[];
  anh: string | null; chuThichAnh: string; anhThem: string[]; baiViet: string | null;
  an: boolean; luc: string; nguoiSua: string;
};
type SoBanDo = { diem: DiemMoi[]; nhatKy: { luc: string; viec: string }[] };

const refSo = () => adminDb().collection("web_phu").doc("ban_do");
const refAnh = (id: string) => adminDb().collection("web_phu_anh").doc(id);
const MA_ANH = /^[a-f0-9]{24}$/;
const now = () => new Date().toISOString();

// Toạ độ phải nằm trong khung bản đồ Bình Định của web chính
const GOC_TREN = { lat: 14.703, lon: 108.601 };
function trongKhung(lat: number, lon: number) {
  const p = chieu(lat, lon);
  return p.x >= 10 && p.y >= 10 && p.x <= KHUNG.rong - 10 && p.y <= KHUNG.cao - 10 && lat <= GOC_TREN.lat + 0.05 && lon >= GOC_TREN.lon - 0.05;
}
// Vùng TP. Quy Nhơn mà bản đồ web chính phóng to (cùng số đo với BanDo.tsx)
function oQuyNhon(lat: number, lon: number) {
  const tam = chieu(13.752, 109.255), p = chieu(lat, lon);
  return p.x >= tam.x - 45 && p.x <= tam.x + 60 && p.y >= tam.y - 115 && p.y <= tam.y + 100;
}

/** Nhận diện ảnh theo vài byte đầu, không tin loại tệp trình duyệt gửi. */
export function loaiAnh(bytes: Uint8Array): keyof typeof LOAI_ANH | null {
  if (bytes.length > 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "webp";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  return null;
}

function docDiem(body: Record<string, unknown>) {
  const ten = chu(body.ten, 80), noi = chu(body.noi, 120), ngay = chu(body.ngay, 40), moTa = chu(body.moTa, 600), chuThichAnh = chu(body.chuThichAnh, 150);
  if (!ten) throw fail("Bạn nhập tên hoạt động nhé.");
  if (ten.length > 80) throw fail("Tên hoạt động tối đa 80 ký tự.");
  if (!ngay) throw fail("Bạn nhập thời gian, ví dụ 07–11.07.2026.");
  if (ngay.length > 40) throw fail("Thời gian tối đa 40 ký tự.");
  if (!noi) throw fail("Bạn nhập nơi đến nhé.");
  if (noi.length > 120) throw fail("Nơi đến tối đa 120 ký tự.");
  if (!moTa) throw fail("Bạn viết vài câu mô tả nhé.");
  if (moTa.length > 600) throw fail("Mô tả tối đa 600 ký tự.");
  if (chuThichAnh.length > 150) throw fail("Chú thích ảnh tối đa 150 ký tự.");
  const lat = Number(body.lat), lon = Number(body.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !trongKhung(lat, lon)) throw fail("Bạn bấm vào bản đồ để cắm ghim nhé.");
  const the = (Array.isArray(body.the) ? body.the : []).map((t) => chu(t, 24)).filter(Boolean);
  if (the.length > 3 || the.some((t) => t.length > 24)) throw fail("Tối đa 3 thẻ, mỗi thẻ 24 ký tự.");
  let baiViet: string | null = null;
  if (typeof body.baiViet === "string" && body.baiViet.trim()) {
    baiViet = chuanLink(body.baiViet);
    if (!baiViet) throw fail("Link bài viết phải là bài trên Facebook (bắt đầu bằng https://).");
  }
  const anh = body.anh === null || body.anh === "" || body.anh === undefined ? null : String(body.anh);
  const anhThem = Array.isArray(body.anhThem) ? body.anhThem.map(String) : [];
  if ((anh !== null && !MA_ANH.test(anh)) || anhThem.some((a) => !MA_ANH.test(a))) throw fail("Ảnh chưa hợp lệ. Bạn tải lại ảnh nhé.");
  if (anhThem.length > TOI_DA_ANH_THEM) throw fail(`Tối đa ${TOI_DA_ANH_THEM} ảnh thêm.`);
  if (new Set([anh, ...anhThem].filter(Boolean)).size !== [anh, ...anhThem].filter(Boolean).length) throw fail("Một ảnh bị chọn hai lần.");
  return {
    lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, trongQuyNhon: oQuyNhon(lat, lon), ganDung: body.ganDung === true,
    ten, ngay, noi, moTa, the: [...new Set(the)], anh, chuThichAnh, anhThem, baiViet,
  };
}

const docSo = (d: FirebaseFirestore.DocumentData | undefined): SoBanDo => ({ diem: Array.isArray(d?.diem) ? d.diem : [], nhatKy: Array.isArray(d?.nhatKy) ? d.nhatKy : [] });
const xem = (so: SoBanDo) => ({ diem: [...so.diem].sort((a, b) => a.so - b.so), nhatKy: so.nhatKy.slice(0, 20), soDau: SO_DAU, toiDa: TOI_DA_DIEM });
export type XemBanDo = ReturnType<typeof xem>;

export async function xemBanDo(session: Session) {
  kiemTraQuyen(session);
  return xem(docSo((await refSo().get()).data()));
}

/** Lưu một ảnh đã nén. Trả mã ảnh để gắn vào điểm đến khi bấm Lưu. */
export async function taiAnh(session: Session, bytes: Uint8Array) {
  kiemTraQuyen(session);
  if (bytes.length > ANH_TOI_DA) throw fail("Ảnh quá lớn sau khi nén. Bạn chọn ảnh khác nhé.", 413);
  const loai = loaiAnh(bytes);
  if (!loai) throw fail("Chỉ nhận ảnh JPEG hoặc WebP.", 415);
  const id = randomBytes(12).toString("hex");
  await adminDb().runTransaction(async (tx) => {
    await kiemTraNguoiSua(tx, session);
    tx.create(refAnh(id), { data: Buffer.from(bytes), loai: LOAI_ANH[loai], luc: now(), nguoiTai: session.user.name || session.user.mssv });
  });
  return { id };
}

export async function suaBanDo(session: Session, body: Record<string, unknown>) {
  kiemTraQuyen(session);
  const ai = session.user.name || session.user.mssv;
  return adminDb().runTransaction(async (tx) => {
    await kiemTraNguoiSua(tx, session);
    const so = docSo((await tx.get(refSo())).data());
    const luc = now();
    const tim = (id: unknown) => {
      const i = so.diem.findIndex((d) => d.id === id);
      if (i < 0) throw fail("Không tìm thấy điểm này. Có thể người khác vừa xóa.", 404);
      return i;
    };
    // Ảnh phải có thật (đã tải lên) trước khi gắn vào điểm
    const coAnh = async (ids: (string | null)[]) => {
      const can = ids.filter((x): x is string => !!x);
      if (!can.length) return;
      const snaps = await tx.getAll(...can.map(refAnh));
      if (snaps.some((s) => !s.exists)) throw fail("Có ảnh chưa tải xong hoặc đã bị xóa. Bạn tải lại ảnh nhé.");
    };
    const xoaAnh: string[] = [];
    let thongBao: string;
    switch (body.viec) {
      case "them": {
        if (so.diem.length >= TOI_DA_DIEM) throw fail(`Đã có ${TOI_DA_DIEM} điểm. Xóa bớt trước khi thêm.`);
        const d = docDiem(body);
        await coAnh([d.anh, ...d.anhThem]);
        const soMoi = Math.max(SO_DAU - 1, ...so.diem.map((x) => x.so)) + 1;
        so.diem.push({ ...d, id: randomUUID().slice(0, 12), so: soMoi, an: false, luc, nguoiSua: ai });
        thongBao = `Đã thêm điểm #${soMoi} “${d.ten}”. Web chính cập nhật sau khoảng 5 phút.`;
        break;
      }
      case "sua": {
        const i = tim(body.id), d = docDiem(body);
        await coAnh([d.anh, ...d.anhThem]);
        const cu = so.diem[i];
        xoaAnh.push(...[cu.anh, ...cu.anhThem].filter((a): a is string => !!a && a !== d.anh && !d.anhThem.includes(a)));
        so.diem[i] = { ...cu, ...d, luc, nguoiSua: ai };
        thongBao = `Đã lưu điểm #${cu.so} “${d.ten}”.`;
        break;
      }
      case "an": {
        const i = tim(body.id);
        so.diem[i] = { ...so.diem[i], an: body.an === true, luc, nguoiSua: ai };
        thongBao = body.an === true ? `Đã ẩn điểm #${so.diem[i].so} khỏi bản đồ.` : `Đã hiện lại điểm #${so.diem[i].so}.`;
        break;
      }
      case "xoa": {
        const i = tim(body.id);
        const [bo] = so.diem.splice(i, 1);
        xoaAnh.push(...[bo.anh, ...bo.anhThem].filter((a): a is string => !!a));
        thongBao = `Đã xóa điểm #${bo.so} “${bo.ten}”.`;
        break;
      }
      default: throw fail("Thao tác chưa hợp lệ.");
    }
    so.nhatKy = [{ luc, viec: `${ai}: ${thongBao.split(".")[0]}` }, ...so.nhatKy].slice(0, 60);
    tx.set(refSo(), { diem: so.diem, nhatKy: so.nhatKy, capNhat: luc });
    for (const id of xoaAnh) tx.delete(refAnh(id));
    return { thongBao, duLieu: xem(so) };
  });
}

/** Cho web chính: chỉ điểm đang hiện, ảnh là đường dẫn tương đối /api/public/anh/{id}. */
export async function banDoCongKhai() {
  const so = docSo((await refSo().get()).data());
  const anh = (id: string | null) => id ? `/api/public/anh/${id}` : undefined;
  return so.diem.filter((d) => !d.an).sort((a, b) => a.so - b.so).map((d) => ({
    so: d.so, lat: d.lat, lon: d.lon, trongQuyNhon: d.trongQuyNhon, ganDung: d.ganDung, ten: d.ten, ngay: d.ngay, noi: d.noi, moTa: d.moTa,
    the: d.the, anh: anh(d.anh), chuThichAnh: d.chuThichAnh || undefined, anhThem: d.anhThem.map((a) => anh(a)!), baiViet: d.baiViet ?? undefined,
  }));
}

/** Một ảnh công khai. Mã ảnh ngẫu nhiên 24 ký tự nên không đoán được ảnh chưa đăng. */
export async function docAnh(id: string) {
  if (!MA_ANH.test(id)) return null;
  const snap = await refAnh(id).get();
  const d = snap.data();
  if (!d || !(d.data instanceof Buffer || d.data instanceof Uint8Array)) return null;
  return { bytes: new Uint8Array(d.data), loai: String(d.loai) === "image/jpeg" ? "image/jpeg" : "image/webp" };
}
