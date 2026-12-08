// Phần tính tiền và đối chiếu, tách khỏi giao diện và Firestore để dễ kiểm tra.
// Nguyên tắc: chỉ tự ghi nhận khi chắc chắn. Mọi trường hợp còn lại để thủ quỹ xem.
//
// Thu theo kỳ:
// - Mỗi người lưu kỳ vào Đội (kyVao). Vào đúng kỳ đang thu là thành viên mới, sang kỳ sau tự thành thành viên cũ.
// - Thành viên mới bắt buộc đóng áo, dây và quỹ. Thành viên cũ bắt buộc đóng quỹ, áo và dây chỉ mua nếu muốn.
// - Phải đóng đủ trong một lần chuyển. Chuyển thiếu hay dư đều không tự ghi nhận.
// - Kỳ bắt đầu ở bản nháp. Khi mở thu, mỗi người có một phiếu chốt sẵn khoản, giá và mã riêng của kỳ đó.
// - Khi còn là bản nháp, thủ quỹ có thể mở đăng ký áo, dây trước: thành viên chọn size, thành viên cũ chọn mua áo, dây.
//   Chốt danh sách gửi xưởng xong mới mở thu; phiếu lúc đó lấy đúng những gì đã đăng ký.

export const KHOAN = ['ao', 'day', 'quy'] as const;
export type Khoan = (typeof KHOAN)[number];
export type Gia = Record<Khoan, number>; // 0 là chưa có giá
export type Loai = 'moi' | 'cu';
// Cách thu của kỳ: SePay tự ghi nhận chuyển khoản, thủ công là thủ quỹ tự dò và bấm ghi nhận, hoặc cả hai
export const CACH_THU = ['sepay', 'thu-cong', 'ca-hai'] as const;
export type CachThu = (typeof CACH_THU)[number];
export const HINH_THUC = ['tien-mat', 'chuyen-khoan'] as const;
export type HinhThuc = (typeof HINH_THUC)[number];
export const TEN_HINH_THUC: Record<HinhThuc, string> = { 'tien-mat': 'tiền mặt', 'chuyen-khoan': 'chuyển khoản' };
export const HUONG_DAN_TOI_DA = 300;
export const HUONG_DAN_MAC_DINH = 'Nộp tiền mặt cho tổ trưởng của bạn. Tổ trưởng nhận mục nào sẽ tích mục đó.';

export const TEN_KHOAN: Record<Khoan, string> = { ao: 'Áo', day: 'Dây', quy: 'Quỹ' };
export const MUA_THEM = ['ao', 'day'] as const; // thành viên cũ được chọn mua
export type MuaThem = (typeof MUA_THEM)[number];

// Đăng ký áo: một giá cho mọi size, nhưng xưởng cần biết kiểu và size. Dây không có size.
export const SIZE = { nam: ['S', 'M', 'L', 'XL', 'XXL', 'XXXL'], nu: ['XS', 'S', 'M', 'L', 'XL'] } as const;
export type KieuAo = keyof typeof SIZE;
export type DangKyAo = { kieu: KieuAo; size: string };
export const TEN_KIEU: Record<KieuAo, string> = { nam: 'Áo nam', nu: 'Áo nữ' };
export const GIA_TOI_DA = 10_000_000;

// id là mã hồ sơ trong users; so chỉ dùng bên trong sổ thu
// mssv, to: chép từ hồ sơ mỗi lần thủ quỹ mở sổ, để tổ trưởng và thành viên xem sổ mà không phải đọc lại cả users
export type ThanhVien = { so: number; id?: string; ten: string; kyVao: number; mssv?: string; to?: string };
export type Phieu = { thanhVien: number; loai: Loai; khoan: { khoan: Khoan; soTien: number }[]; tong: number; ma: string };
export type Ky = {
  so: number;
  // Mã riêng của kỳ, không dùng lại: xóa bản nháp rồi tạo kỳ mới thì số kỳ có thể trùng, mã thì không.
  // Kỳ tạo trước khi có mã thì không có.
  id?: string;
  ten: string;
  maKy?: string; // học kỳ, dạng 2026-1; kỳ tạo theo tên tự do thì không có
  trangThai: 'nhap' | 'mo' | 'dong';
  gia: Gia;
  nghi: Set<number>; // những bạn không tham gia kỳ này, không phải đóng
  muaThem: Map<number, Set<MuaThem>>; // món thành viên cũ chọn mua trong kỳ này
  dangKyAo: Map<number, DangKyAo>; // kiểu và size áo của từng bạn có áo trong phiếu
  chotSize: boolean; // đã gửi số lượng cho xưởng, thành viên không tự đổi size hay mua thêm được nữa
  dangKy: boolean; // bản nháp đã mở cho thành viên đăng ký áo, dây trước khi thu tiền
  dangKyThe: boolean; // đang mở cho thành viên đăng kí làm thẻ (miễn phí)
  chotThe: boolean; // đã chốt danh sách thẻ để in, thành viên không tự gửi hay sửa nữa
  cachThu: CachThu;
  huongDan: string; // thủ quỹ ghi cách nộp, ví dụ nộp trực tiếp ở đâu, lúc nào
  phieu: Phieu[]; // trống khi còn là bản nháp
};

export type ThongBao = {
  id: number;
  accountNumber: string;
  code: string | null;
  content: string;
  transferType: 'in' | 'out';
  transferAmount: number;
};

export type GiaoDich = {
  id: number;
  soTien: number;
  noiDung: string;
  luc: string;
  trangThai: 'ghi-nhan' | 'can-kiem-tra' | 'bo-qua';
  lyDo: string;
  ky: number | null;
  thanhVien: number | null;
  daXem: boolean;
  // Thu thủ công: id âm để không trùng id của SePay; ghi ai bấm và nộp bằng gì.
  // Có khoan là tổ trưởng tích từng mục (dây, áo, quỹ); không có là thủ quỹ ghi nhận đủ cả phiếu một lần.
  // nopQuy: lúc thủ quỹ nhận lại tiền mục này từ tổ trưởng; từ đó tổ trưởng không bỏ tích được nữa
  thuCong?: { hinhThuc: HinhThuc; nguoiGhi: string; khoan?: Khoan; nopQuy?: string };
};

export type Kho = {
  taiKhoan: string;
  thanhVien: ThanhVien[];
  ky: Ky[]; // theo thứ tự, kỳ mới nhất ở cuối
  giaoDich: Map<number, GiaoDich>;
  nhatKy: { luc: string; viec: string }[];
};

type NgauNhien = (toiDa: number) => number;

export const DAU_MA = 'QDTN';
const BO_CHU = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // bỏ I, O, 0, 1 để không đọc nhầm
const DAI_MA = 6;
const MAU_MA = new RegExp(`(?<![A-Z0-9])${DAU_MA}[${BO_CHU}]{${DAI_MA}}(?![A-Z0-9])`, 'g');

export function taoMa(ngauNhien: NgauNhien, daCo: Set<string>) {
  for (;;) {
    const ma = DAU_MA + Array.from({ length: DAI_MA }, () => BO_CHU[ngauNhien(BO_CHU.length)]).join('');
    if (!daCo.has(ma)) {
      daCo.add(ma);
      return ma;
    }
  }
}

// ---- Kỳ thu và phiếu. Các hàm thay đổi trả về lý do nếu không làm được, hoặc null nếu xong. ----

export const timKy = (kho: Kho, so: unknown) => kho.ky.find(k => k.so === so);
export const kyMoiNhat = (kho: Kho) => kho.ky[kho.ky.length - 1];
export const loaiTrongKy = (tv: ThanhVien, ky: Ky): Loai => (tv.kyVao === ky.so ? 'moi' : 'cu');
const khongCoKy = 'Không tìm thấy kỳ thu.';
const khongCoNguoi = 'Không tìm thấy thành viên.';

function tinhKhoan(loai: Loai, ky: Ky, so: number) {
  const chon = ky.muaThem.get(so);
  const khoan = KHOAN.filter(k => loai === 'moi' || k === 'quy' || chon?.has(k)).map(k => ({ khoan: k, soTien: ky.gia[k] }));
  return { khoan, tong: khoan.reduce((t, k) => t + k.soTien, 0) };
}

function tinhPhieu(tv: ThanhVien, ky: Ky, ma: string): Phieu {
  const loai = loaiTrongKy(tv, ky);
  return { thanhVien: tv.so, loai, ...tinhKhoan(loai, ky, tv.so), ma };
}

/** Phiếu đã chốt; nếu còn là bản nháp thì tính thử theo giá đang nhập và chưa có mã. */
export function phieuCuaKy(kho: Kho, ky: Ky): Phieu[] {
  if (ky.trangThai !== 'nhap') return ky.phieu;
  return kho.thanhVien.filter(tv => !ky.nghi.has(tv.so)).map(tv => tinhPhieu(tv, ky, ''));
}

const phieuCua = (kho: Kho, ky: Ky, so: number) => phieuCuaKy(kho, ky).find(p => p.thanhVien === so);

/** Thành viên đăng ký được khi kỳ đang thu, hoặc bản nháp đã mở đăng ký áo, dây. */
export const nhanDangKy = (ky: Ky) => ky.trangThai === 'mo' || (ky.trangThai === 'nhap' && ky.dangKy);

/**
 * Có dây trong kỳ (thành viên mới, hoặc thành viên cũ mua thêm dây) thì bắt buộc làm thẻ mới: thẻ tặng kèm dây.
 * Trả về số của những bạn đó trong sổ.
 */
export const canLamThe = (kho: Kho, ky: Ky) =>
  new Set(phieuCuaKy(kho, ky).filter(p => p.khoan.some(k => k.khoan === 'day')).map(p => p.thanhVien));

/** Thành viên gửi, sửa đăng kí thẻ khi kỳ mở đăng kí thẻ, chưa chốt và chưa đóng thu. */
export const nhanDangKyThe = (ky: Ky) => ky.trangThai !== 'dong' && ky.dangKyThe && !ky.chotThe;

/** Mở hoặc tạm đóng đăng kí làm thẻ. Chỉ ở kỳ mới nhất và chưa đóng thu; đóng lại vẫn giữ đăng kí đã gửi. */
export function datMoDangKyThe(kho: Kho, soKy: unknown, mo: unknown): string | null {
  const ky = timKy(kho, soKy);
  if (!ky) return khongCoKy;
  if (typeof mo !== 'boolean') return 'Dữ liệu chưa đúng.';
  if (ky !== kyMoiNhat(kho)) return 'Chỉ mở đăng kí thẻ ở kỳ mới nhất.';
  if (ky.trangThai === 'dong') return 'Kỳ này đã đóng thu.';
  ky.dangKyThe = mo;
  if (mo) ky.chotThe = false;
  return null;
}

/** Chốt danh sách thẻ để in, hoặc mở lại cho thành viên gửi tiếp. */
export function datChotThe(kho: Kho, soKy: unknown, chot: unknown): string | null {
  const ky = timKy(kho, soKy);
  if (!ky) return khongCoKy;
  if (typeof chot !== 'boolean') return 'Dữ liệu chưa đúng.';
  if (ky !== kyMoiNhat(kho)) return 'Chỉ chốt thẻ ở kỳ mới nhất.';
  if (chot && !ky.dangKyThe) return 'Hãy mở đăng kí thẻ trước.';
  ky.chotThe = chot;
  if (!chot) ky.dangKyThe = true;
  return null;
}

export const thieuGia = (ky: Ky) => KHOAN.filter(k => ky.gia[k] <= 0);

export function datGia(kho: Kho, soKy: unknown, gia: unknown): string | null {
  const ky = timKy(kho, soKy);
  if (!ky) return khongCoKy;
  if (ky.trangThai !== 'nhap') return 'Giá đã chốt khi mở thu nên không sửa được.';
  const moi = {} as Gia;
  for (const k of KHOAN) {
    const so = (gia as Record<string, unknown> | null)?.[k];
    if (!Number.isSafeInteger(so) || (so as number) < 0 || (so as number) > GIA_TOI_DA) return `Giá ${TEN_KHOAN[k].toLowerCase()} chưa đúng.`;
    moi[k] = so as number;
  }
  ky.gia = moi;
  return null;
}

export function moThu(kho: Kho, soKy: unknown, ngauNhien: NgauNhien): string | null {
  const ky = timKy(kho, soKy);
  if (!ky) return khongCoKy;
  if (ky.trangThai === 'mo') return 'Kỳ này đang mở thu.';
  if (ky.trangThai === 'nhap') {
    const thieu = thieuGia(ky);
    if (thieu.length) return `Còn thiếu giá: ${thieu.map(k => TEN_KHOAN[k].toLowerCase()).join(', ')}.`;
    const nguoi = kho.thanhVien.filter(tv => !ky.nghi.has(tv.so));
    if (!nguoi.length) return 'Kỳ này chưa có ai cần đóng.';
    const daCo = maDaDung(kho);
    ky.phieu = nguoi.map(tv => tinhPhieu(tv, ky, taoMa(ngauNhien, daCo)));
  }
  ky.trangThai = 'mo';
  return null;
}

export function dongThu(kho: Kho, soKy: unknown): string | null {
  const ky = timKy(kho, soKy);
  if (!ky) return khongCoKy;
  if (ky.trangThai !== 'mo') return 'Kỳ này chưa mở thu.';
  ky.trangThai = 'dong';
  return null;
}

const maDaDung = (kho: Kho) => new Set(kho.ky.flatMap(k => k.phieu.map(p => p.ma)));

/** Đã có tiền chuyển vào, kể cả khoản đang cần kiểm tra. */
export const coTien = (kho: Kho, soKy: number, so?: number) =>
  [...kho.giaoDich.values()].some(g => g.ky === soKy && (so === undefined || g.thanhVien === so));

/** Xưởng đổi giá mà chưa ai chuyển tiền thì sửa lại được. Phiếu và mã cũ bị hủy. */
export function veBanNhap(kho: Kho, soKy: unknown): string | null {
  const ky = timKy(kho, soKy);
  if (!ky) return khongCoKy;
  if (ky !== kyMoiNhat(kho)) return 'Chỉ sửa được kỳ mới nhất.';
  if (ky.trangThai === 'nhap') return 'Kỳ này đang là bản nháp.';
  if (coTien(kho, ky.so)) return 'Đã có người chuyển tiền nên không đổi giá được.';
  ky.trangThai = 'nhap';
  ky.phieu = [];
  ky.dangKy = true; // giữ đăng ký áo, dây và size; phiếu mới tạo lại theo đúng đăng ký đó
  return null;
}

export function doiLoai(kho: Kho, soKy: unknown, so: unknown): string | null {
  const ky = timKy(kho, soKy);
  const tv = kho.thanhVien.find(x => x.so === so);
  if (!ky) return khongCoKy;
  if (!tv) return khongCoNguoi;
  if (ky !== kyMoiNhat(kho)) return 'Chỉ đổi được ở kỳ mới nhất.';
  if (ky.trangThai === 'dong') return 'Hãy mở lại kỳ thu trước khi đổi.';
  if (coTien(kho, ky.so, tv.so)) return 'Bạn này đã chuyển tiền nên không đổi được.';
  if (loaiTrongKy(tv, ky) === 'moi') tv.kyVao = ky.so - 1;
  else {
    // Không thu áo và dây lần thứ hai
    const truoc = kho.ky.find(k => k !== ky && k.phieu.some(p => p.thanhVien === tv.so && p.khoan.some(x => x.khoan !== 'quy')));
    if (truoc) return `Bạn này đã được tính áo hoặc dây ở ${truoc.ten}.`;
    tv.kyVao = ky.so;
    ky.muaThem.delete(tv.so); // thành viên mới đã có đủ áo và dây
  }
  tinhLai(kho, ky, tv);
  return null;
}

/** Giữ nguyên mã: ai lỡ chuyển theo số tiền cũ thì khoản đó vào mục cần kiểm tra. */
function tinhLai(kho: Kho, ky: Ky, tv: ThanhVien) {
  ky.phieu = ky.phieu.map(p => (p.thanhVien === tv.so ? tinhPhieu(tv, ky, p.ma) : p));
  boSizeThua(kho, ky, tv.so);
}

export const coAo = (p: Pick<Phieu, 'khoan'>) => p.khoan.some(k => k.khoan === 'ao');

/** Phiếu không còn áo thì bỏ size đã chọn, để số áo gửi xưởng luôn đúng. */
function boSizeThua(kho: Kho, ky: Ky, so: number) {
  const p = phieuCua(kho, ky, so);
  if (!p || !coAo(p)) ky.dangKyAo.delete(so);
}

/** Đăng ký hoặc đổi kiểu, size áo khi đang nhận đăng ký. Đã chốt thì chỉ thủ quỹ đổi được. */
export function datSize(kho: Kho, soKy: unknown, so: unknown, kieu: unknown, size: unknown, thuQuy = false): string | null {
  const ky = timKy(kho, soKy);
  const tv = kho.thanhVien.find(x => x.so === so);
  if (!ky) return khongCoKy;
  if (!tv) return khongCoNguoi;
  if (!nhanDangKy(ky)) return 'Chưa mở đăng ký áo, dây.';
  if (ky.chotSize && !thuQuy) return daChot;
  const p = phieuCua(kho, ky, tv.so);
  if (!p || !coAo(p)) return 'Phiếu này không có áo.';
  if (typeof kieu !== 'string' || !Object.hasOwn(SIZE, kieu)) return 'Bạn chọn áo nam hoặc áo nữ nhé.';
  if (typeof size !== 'string' || !(SIZE[kieu as KieuAo] as readonly string[]).includes(size)) return 'Size chưa đúng.';
  ky.dangKyAo.set(tv.so, { kieu: kieu as KieuAo, size });
  return null;
}

export const daChot = 'Thủ quỹ đã chốt danh sách áo, dây gửi xưởng. Bạn liên hệ thủ quỹ nếu cần đổi.';

/** Mở hoặc đóng đăng ký áo, dây cho bản nháp. Đóng lại thì vẫn giữ những gì đã đăng ký. */
export function datMoDangKy(kho: Kho, soKy: unknown, mo: unknown): string | null {
  const ky = timKy(kho, soKy);
  if (!ky) return khongCoKy;
  if (typeof mo !== 'boolean') return 'Dữ liệu chưa đúng.';
  if (ky.trangThai !== 'nhap') return 'Kỳ này đã mở thu, thành viên đăng ký ngay trên phiếu.';
  ky.dangKy = mo;
  return null;
}

export function datChotSize(kho: Kho, soKy: unknown, chot: unknown): string | null {
  const ky = timKy(kho, soKy);
  if (!ky) return khongCoKy;
  if (typeof chot !== 'boolean') return 'Dữ liệu chưa đúng.';
  if (!nhanDangKy(ky)) return 'Hãy mở đăng ký áo, dây trước.';
  ky.chotSize = chot;
  return null;
}

/** Thành viên cũ chọn hoặc bỏ mua áo, dây, theo giá của kỳ. Chuyển tiền rồi thì không đổi được. */
export function datMuaThem(kho: Kho, soKy: unknown, so: unknown, khoan: unknown, mua: unknown): string | null {
  const ky = timKy(kho, soKy);
  const tv = kho.thanhVien.find(x => x.so === so);
  if (!ky) return khongCoKy;
  if (!tv) return khongCoNguoi;
  const mon = MUA_THEM.find(k => k === khoan);
  if (!mon || typeof mua !== 'boolean') return 'Lựa chọn chưa đúng.';
  if (ky.trangThai === 'dong') return 'Kỳ thu đã đóng nên không đổi được.';
  const phieu = phieuCuaKy(kho, ky).find(p => p.thanhVien === tv.so);
  if (!phieu) return 'Bạn này không đóng tiền trong kỳ.';
  if (phieu.loai === 'moi') return 'Thành viên mới bắt buộc đóng áo và dây.';
  if (coTien(kho, ky.so, tv.so)) return 'Bạn này đã chuyển tiền nên không đổi được.';
  const chon = new Set(ky.muaThem.get(tv.so));
  if (mua) chon.add(mon);
  else chon.delete(mon);
  if (chon.size) ky.muaThem.set(tv.so, chon);
  else ky.muaThem.delete(tv.so);
  // Tính từ phiếu đã chốt: sang kỳ sau kyVao có thể đã đổi, nên không xét lại mới hay cũ
  ky.phieu = ky.phieu.map(p => (p.thanhVien === tv.so ? { ...p, ...tinhKhoan(p.loai, ky, tv.so) } : p));
  boSizeThua(kho, ky, tv.so);
  return null;
}

export function doiNghi(kho: Kho, soKy: unknown, so: unknown): string | null {
  const ky = timKy(kho, soKy);
  const tv = kho.thanhVien.find(x => x.so === so);
  if (!ky) return khongCoKy;
  if (!tv) return khongCoNguoi;
  if (ky.trangThai !== 'nhap') return 'Chỉ đổi được khi kỳ còn là bản nháp.';
  if (!ky.nghi.delete(tv.so)) {
    ky.nghi.add(tv.so);
    ky.muaThem.delete(tv.so);
    ky.dangKyAo.delete(tv.so);
  }
  return null;
}

/** Thêm thành viên mới vào kỳ mới nhất. Nếu kỳ đang thu thì tạo phiếu ngay, theo giá đã chốt. */
export function themMoi(kho: Kho, soKy: unknown, ten: unknown, ngauNhien: NgauNhien): string | null {
  const ky = timKy(kho, soKy);
  if (!ky) return khongCoKy;
  if (ky !== kyMoiNhat(kho)) return 'Chỉ thêm được vào kỳ mới nhất.';
  if (ky.trangThai === 'dong') return 'Hãy mở lại kỳ thu trước khi thêm.';
  if (typeof ten !== 'string' || !ten.trim() || ten.trim().length > 80) return 'Tên thành viên chưa đúng.';
  const tv = { so: Math.max(0, ...kho.thanhVien.map(x => x.so)) + 1, ten: ten.trim(), kyVao: ky.so };
  kho.thanhVien.push(tv);
  if (ky.trangThai === 'mo') ky.phieu.push(tinhPhieu(tv, ky, taoMa(ngauNhien, maDaDung(kho))));
  return null;
}

/** Tạo kỳ tiếp theo ở dạng bản nháp. Giá áo và dây phải nhập lại theo xưởng; mức quỹ được gợi ý từ kỳ trước. */
export function taoKyMoi(kho: Kho, ten: unknown, maKy?: string, id?: string): string | null {
  const truoc = kyMoiNhat(kho);
  if (truoc && truoc.trangThai !== 'dong') return `Hãy đóng thu ${truoc.ten} trước khi tạo kỳ mới.`;
  if (typeof ten !== 'string' || !ten.trim() || ten.trim().length > 60) return 'Bạn nhập tên kỳ nhé.';
  if (kho.ky.some(k => k.ten.toLowerCase() === ten.trim().toLowerCase())) return 'Tên kỳ này đã có.';
  if (maKy !== undefined) {
    if (!/^20\d{2}-[12]$/.test(maKy)) return 'Học kỳ chưa đúng.';
    const cuoi = kho.ky.findLast(k => k.maKy)?.maKy;
    if (cuoi && maKy <= cuoi) return 'Học kỳ phải sau kỳ thu trước.';
  }
  const so = (truoc?.so ?? 0) + 1;
  // Bạn mới nghỉ ngay kỳ vừa vào thì chưa đóng áo và dây, nên kỳ sau vẫn là thành viên mới
  if (truoc) for (const tv of kho.thanhVien) if (tv.kyVao === truoc.so && truoc.nghi.has(tv.so)) tv.kyVao = so;
  kho.ky.push({
    so, ...(id && { id }), ten: ten.trim(), ...(maKy && { maKy }), trangThai: 'nhap', gia: { ao: 0, day: 0, quy: truoc?.gia.quy ?? 0 },
    nghi: new Set(truoc?.nghi), muaThem: new Map(), dangKyAo: new Map(), chotSize: false, dangKy: false, dangKyThe: false, chotThe: false,
    cachThu: 'thu-cong', huongDan: truoc?.huongDan || HUONG_DAN_MAC_DINH, phieu: [],
  });
  return null;
}

/** Hoàn tác tạo kỳ: xóa kỳ mới nhất khi còn là bản nháp và chưa có tiền. Đăng ký áo, dây của kỳ cũng mất. */
export function xoaKyNhap(kho: Kho, soKy: unknown): string | null {
  const ky = timKy(kho, soKy);
  if (!ky) return khongCoKy;
  if (ky !== kyMoiNhat(kho)) return 'Chỉ xóa được kỳ mới nhất.';
  if (ky.trangThai !== 'nhap') return 'Kỳ đã mở thu. Bấm Sửa lại giá để về bản nháp trước.';
  if (coTien(kho, ky.so)) return 'Kỳ đã có tiền nên không xóa được.';
  kho.ky.pop();
  // Trả lại những bạn được dời sang kỳ này lúc tạo (nghỉ ngay kỳ vừa vào)
  const truoc = kyMoiNhat(kho);
  if (truoc) for (const tv of kho.thanhVien) if (tv.kyVao === ky.so && truoc.nghi.has(tv.so)) tv.kyVao = truoc.so;
  return null;
}

/** Đổi cách thu và lời hướng dẫn nộp tiền của kỳ. Làm được cả khi đang thu. */
export function datCachThu(kho: Kho, soKy: unknown, cach: unknown, huongDan: unknown): string | null {
  const ky = timKy(kho, soKy);
  if (!ky) return khongCoKy;
  const c = CACH_THU.find(x => x === cach);
  if (!c) return 'Cách thu chưa đúng.';
  if (typeof huongDan !== 'string' || huongDan.trim().length > HUONG_DAN_TOI_DA) return `Hướng dẫn tối đa ${HUONG_DAN_TOI_DA} ký tự.`;
  if (c === 'thu-cong' && !huongDan.trim()) return 'Thu thủ công thì cần ghi hướng dẫn nộp tiền cho thành viên.';
  ky.cachThu = c;
  ky.huongDan = huongDan.trim();
  return null;
}

/** Thủ quỹ đã nhận đủ tiền ngoài SePay. Vẫn giữ quy tắc đóng đủ một lần: ghi đúng số tiền của phiếu. */
export function ghiThuCong(kho: Kho, soKy: unknown, so: unknown, hinhThuc: unknown, nguoiGhi: string, luc: string): string | null {
  const ky = timKy(kho, soKy);
  const tv = kho.thanhVien.find(x => x.so === so);
  if (!ky) return khongCoKy;
  if (!tv) return khongCoNguoi;
  if (ky.trangThai !== 'mo') return 'Chỉ ghi nhận khi kỳ đang mở thu.';
  const ht = HINH_THUC.find(x => x === hinhThuc);
  if (!ht) return 'Hình thức nộp chưa đúng.';
  const p = ky.phieu.find(x => x.thanhVien === tv.so);
  if (!p) return 'Bạn này không đóng tiền trong kỳ.';
  if (daTich(kho, ky.so, tv.so).size) return 'Bạn này đang được tích từng mục. Hãy tích các mục còn lại.';
  if (daDong(kho, ky.so, tv.so) > 0) return 'Bạn này đã đóng đủ.';
  if (coAo(p) && !ky.dangKyAo.has(tv.so)) return 'Bạn này chưa chọn size áo. Hãy chọn size trước khi ghi nhận.';
  const id = Math.min(0, ...kho.giaoDich.keys()) - 1;
  kho.giaoDich.set(id, {
    id, soTien: p.tong, noiDung: `Thu thủ công ${p.ma}`, luc, trangThai: 'ghi-nhan', lyDo: `Đã đóng đủ, thu ${TEN_HINH_THUC[ht]}`,
    ky: ky.so, thanhVien: tv.so, daXem: true, thuCong: { hinhThuc: ht, nguoiGhi: nguoiGhi.slice(0, 80) },
  });
  return null;
}

/** Bấm nhầm thì hủy được khi kỳ còn đang thu. Khoản từ SePay thì không hủy ở đây. */
export function huyThuCong(kho: Kho, id: unknown): string | null {
  const g = kho.giaoDich.get(id as number);
  if (!g?.thuCong) return 'Không tìm thấy khoản thu thủ công.';
  if (timKy(kho, g.ky)?.trangThai !== 'mo') return 'Kỳ thu đã đóng nên không hủy được.';
  kho.giaoDich.delete(g.id);
  return null;
}

/** Các mục đã được tích (thu tay từng mục) của một bạn trong kỳ. */
export function daTich(kho: Kho, soKy: number, so: number) {
  const ds = new Map<Khoan, GiaoDich>();
  for (const g of kho.giaoDich.values()) {
    const k = g.thuCong?.khoan;
    if (k && g.ky === soKy && g.thanhVien === so && g.trangThai === 'ghi-nhan') ds.set(k, g);
  }
  return ds;
}

/**
 * Tổ trưởng tích hoặc bỏ tích một mục khi đã nhận tiền mục đó. Mỗi dấu tích là một khoản thu tay đúng giá mục trên phiếu,
 * nên tổng đã nộp và báo cáo tự cộng đúng. Kỳ đóng rồi thì khóa, không tích hay bỏ được nữa.
 */
export function tichKhoan(kho: Kho, soKy: unknown, so: unknown, khoan: unknown, tich: unknown, nguoiGhi: string, luc: string, thuQuy = false): string | null {
  const ky = timKy(kho, soKy);
  const tv = kho.thanhVien.find(x => x.so === so);
  if (!ky) return khongCoKy;
  if (!tv) return khongCoNguoi;
  if (ky.trangThai !== 'mo') return ky.trangThai === 'dong' ? 'Kỳ thu đã đóng nên không sửa được.' : 'Kỳ này chưa mở thu.';
  const k = KHOAN.find(x => x === khoan);
  if (!k || typeof tich !== 'boolean') return 'Mục chưa đúng.';
  const p = ky.phieu.find(x => x.thanhVien === tv.so);
  const muc = p?.khoan.find(x => x.khoan === k);
  if (!p || !muc) return `Bạn này không phải đóng ${TEN_KHOAN[k].toLowerCase()} trong kỳ.`;
  const ds = daTich(kho, ky.so, tv.so);
  if (!tich) {
    const g = ds.get(k);
    if (!g) return 'Mục này chưa được tích.';
    if (g.thuCong?.nopQuy && !thuQuy) return 'Tiền mục này đã nộp cho thủ quỹ nên không bỏ tích được. Bạn liên hệ thủ quỹ.';
    kho.giaoDich.delete(g.id);
    return null;
  }
  if (ds.has(k)) return 'Mục này đã được tích rồi.';
  const daTichTien = [...ds.values()].reduce((s, g) => s + g.soTien, 0);
  if (daDong(kho, ky.so, tv.so) > daTichTien) return 'Bạn này đã đóng đủ cả phiếu.';
  if (k === 'ao' && !ky.dangKyAo.has(tv.so)) return 'Bạn này chưa chọn size áo. Chọn size trước rồi tích áo.';
  const id = Math.min(0, ...kho.giaoDich.keys()) - 1;
  kho.giaoDich.set(id, {
    id, soTien: muc.soTien, noiDung: `Thu tay ${TEN_KHOAN[k].toLowerCase()} ${p.ma}`, luc, trangThai: 'ghi-nhan', lyDo: `Đã nộp ${TEN_KHOAN[k].toLowerCase()}`,
    ky: ky.so, thanhVien: tv.so, daXem: true, thuCong: { hinhThuc: 'tien-mat', nguoiGhi: nguoiGhi.slice(0, 80), khoan: k },
  });
  return null;
}

/** Thủ quỹ nhận lại tiền tổ trưởng đã thu: khóa mọi dấu tích chưa nộp của những bạn được chọn. Kỳ đã đóng vẫn nhận được. */
export function nhanTienTich(kho: Kho, soKy: unknown, chon: (so: number) => boolean, luc: string): { tien: number; soMuc: number } | string {
  const ky = timKy(kho, soKy);
  if (!ky) return khongCoKy;
  let tien = 0, soMuc = 0;
  for (const g of kho.giaoDich.values()) {
    if (g.ky !== ky.so || !g.thuCong?.khoan || g.thuCong.nopQuy || g.trangThai !== 'ghi-nhan' || g.thanhVien === null || !chon(g.thanhVien)) continue;
    g.thuCong.nopQuy = luc;
    tien += g.soTien;
    soMuc++;
  }
  return soMuc ? { tien, soMuc } : 'Tổ này không còn khoản nào chờ nộp.';
}

export function daDong(kho: Kho, soKy: number, so: number) {
  let tong = 0;
  for (const g of kho.giaoDich.values()) if (g.ky === soKy && g.thanhVien === so && g.trangThai === 'ghi-nhan') tong += g.soTien;
  return tong;
}

/** Có khoản chuyển thiếu, dư… mà thủ quỹ chưa xem. Lúc này phải ẩn mã để bạn đó không chuyển thêm. */
export const dangKiemTra = (kho: Kho, soKy: number, so: number) =>
  [...kho.giaoDich.values()].some(g => g.ky === soKy && g.thanhVien === so && g.trangThai === 'can-kiem-tra' && !g.daXem);

/** Tổng theo từng khoản: một mục tính là đã thu khi cả phiếu đã đóng đủ, hoặc mục đó đã được tích. */
export function tongHop(kho: Kho, ky: Ky) {
  const khoan = KHOAN.map(k => ({ khoan: k, soNguoi: 0, muaThem: 0, phaiThu: 0, nguoiDu: 0, daThu: 0 }));
  const dem = { moi: 0, cu: 0, du: 0, chua: 0, kiemTra: 0 }; // kiemTra nằm trong chua
  let phaiThu = 0, daThu = 0;
  for (const p of phieuCuaKy(kho, ky)) {
    const nop = daDong(kho, ky.so, p.thanhVien), tich = daTich(kho, ky.so, p.thanhVien);
    const du = p.tong > 0 && nop === p.tong;
    dem[p.loai]++;
    dem[du ? 'du' : 'chua']++;
    if (!du && dangKiemTra(kho, ky.so, p.thanhVien)) dem.kiemTra++;
    phaiThu += p.tong;
    daThu += nop;
    for (const x of p.khoan) {
      const dong = khoan[KHOAN.indexOf(x.khoan)];
      dong.soNguoi++;
      if (p.loai === 'cu' && x.khoan !== 'quy') dong.muaThem++;
      dong.phaiThu += x.soTien;
      if (du || tich.has(x.khoan)) {
        dong.nguoiDu++;
        dong.daThu += x.soTien;
      }
    }
  }
  return { khoan, dem, phaiThu, daThu };
}

// ---- Đối chiếu giao dịch ----

const laChu = (v: unknown, toiDa: number): v is string => typeof v === 'string' && v.length <= toiDa;

/** Chỉ giữ các trường cần dùng; không lưu số dư hay mô tả vì có thể chứa thông tin riêng. */
export function docThongBao(v: unknown): ThongBao | null {
  if (!v || typeof v !== 'object') return null;
  const t = v as Record<string, unknown>;
  if (!Number.isSafeInteger(t.id) || (t.id as number) <= 0) return null;
  if (!Number.isSafeInteger(t.transferAmount) || (t.transferAmount as number) <= 0) return null;
  if (t.transferType !== 'in' && t.transferType !== 'out') return null;
  if (!laChu(t.accountNumber, 64) || !laChu(t.content, 2000)) return null;
  if (t.code !== undefined && t.code !== null && !laChu(t.code, 250)) return null;
  return {
    id: t.id as number, accountNumber: t.accountNumber, content: t.content, transferType: t.transferType,
    transferAmount: t.transferAmount as number, code: (t.code as string | null | undefined) ?? null,
  };
}

function xepLoai(kho: Kho, t: ThongBao): Pick<GiaoDich, 'trangThai' | 'lyDo' | 'ky' | 'thanhVien'> {
  if (t.transferType === 'out') return { trangThai: 'bo-qua', lyDo: 'Tiền ra, không tính vào khoản thu', ky: null, thanhVien: null };
  const kiemTra = (lyDo: string, ky: number | null = null, thanhVien: number | null = null) => ({ trangThai: 'can-kiem-tra' as const, lyDo, ky, thanhVien });
  if (t.accountNumber !== kho.taiKhoan) return kiemTra('Không đúng tài khoản nhận tiền');

  const ma = new Set(`${t.content} ${t.code ?? ''}`.toUpperCase().match(MAU_MA) ?? []);
  if (!ma.size) return kiemTra('Không có mã đóng tiền đúng');
  if (ma.size > 1) return kiemTra('Có nhiều mã đóng tiền');
  // Mã là duy nhất ở mọi kỳ, nên tiền luôn vào đúng kỳ của mã
  const ky = kho.ky.find(k => k.phieu.some(p => ma.has(p.ma)));
  const phieu = ky?.phieu.find(p => ma.has(p.ma));
  if (!ky || !phieu) return kiemTra('Mã không có trong kỳ nào');
  const so = phieu.thanhVien;
  if (ky.trangThai !== 'mo') return kiemTra('Tiền đến khi kỳ thu đã đóng', ky.so, so);

  if (daDong(kho, ky.so, so) > 0) return kiemTra('Bạn này đã đóng đủ, có thể chuyển trùng', ky.so, so);
  if (t.transferAmount < phieu.tong) return kiemTra('Chuyển thiếu, phải đóng đủ một lần', ky.so, so);
  if (t.transferAmount > phieu.tong) return kiemTra('Chuyển nhiều hơn số phải đóng', ky.so, so);
  return { trangThai: 'ghi-nhan', lyDo: 'Đã đóng đủ', ky: ky.so, thanhVien: so };
}

/** Một giao dịch SePay có thể được gửi nhiều lần: cùng id thì chỉ ghi một lần. */
export function nhanThongBao(kho: Kho, t: ThongBao, luc: string): { trung: boolean; giaoDich: GiaoDich } {
  const cu = kho.giaoDich.get(t.id);
  if (cu) return { trung: true, giaoDich: cu };
  const giaoDich: GiaoDich = { id: t.id, soTien: t.transferAmount, noiDung: t.content, luc, daXem: false, ...xepLoai(kho, t) };
  kho.giaoDich.set(t.id, giaoDich);
  return { trung: false, giaoDich };
}
