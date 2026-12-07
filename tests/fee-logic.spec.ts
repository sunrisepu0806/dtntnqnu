// Cách tính tiền theo kỳ. Chạy qua tests/fee-logic.test.cjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canLamThe, coTien, dangKiemTra, daDong, datChotThe, datGia, datMoDangKyThe, nhanDangKyThe, datMuaThem, docThongBao, doiLoai, doiNghi, dongThu, kyMoiNhat, moThu, nhanThongBao, phieuCuaKy, taoKyMoi, taoMa, themMoi, tongHop, veBanNhap, type Kho,
} from '@/lib/fee-logic';

const nn = (n: number) => Math.floor(Math.random() * n);
const GIA = { ao: 120000, day: 20000, quy: 100000 };
let id = 1;
// 1, 2 là thành viên cũ; 3, 4 vào đúng kỳ 1
function nhap(): Kho {
  const kho: Kho = { taiKhoan: 'TK', giaoDich: new Map(), nhatKy: [], ky: [], thanhVien: [1, 2, 3, 4].map(so => ({ so, ten: 'TV' + so, kyVao: so > 2 ? 1 : 0 })) };
  assert.equal(taoKyMoi(kho, 'Kỳ 1'), null);
  return kho;
}
function mo(): Kho { const k = nhap(); assert.equal(datGia(k, 1, GIA), null); assert.equal(moThu(k, 1, nn), null); return k; }
const phieu = (k: Kho, so: number, ky = kyMoiNhat(k).so) => phieuCuaKy(k, k.ky[ky - 1]).find(p => p.thanhVien === so)!;
const chuyen = (k: Kho, content: string, transferAmount: number, o = {}) =>
  nhanThongBao(k, docThongBao({ id: id++, accountNumber: 'TK', code: null, content, transferType: 'in', transferAmount, ...o })!, 'x').giaoDich;
function khop(k: Kho) {
  for (const ky of k.ky) {
    const t = tongHop(k, ky);
    assert.equal(t.khoan.reduce((n, x) => n + x.daThu, 0), t.daThu);
    assert.equal(t.khoan.reduce((n, x) => n + x.phaiThu, 0), t.phaiThu);
    assert.equal([...k.giaoDich.values()].filter(g => g.ky === ky.so && g.trangThai === 'ghi-nhan').reduce((n, g) => n + g.soTien, 0), t.daThu);
    assert.equal(t.dem.moi + t.dem.cu, t.dem.du + t.dem.chua); assert.ok(t.dem.kiemTra <= t.dem.chua);
    assert.equal(t.khoan[0].soNguoi, t.dem.moi + t.khoan[0].muaThem); assert.equal(t.khoan[1].soNguoi, t.dem.moi + t.khoan[1].muaThem);
  }
}

test('mới đóng áo, dây, quỹ; cũ chỉ đóng quỹ', () => {
  const k = mo();
  assert.deepEqual(phieu(k, 3).khoan.map(x => [x.khoan, x.soTien]), [['ao', 120000], ['day', 20000], ['quy', 100000]]);
  assert.equal(phieu(k, 3).tong, 240000);
  assert.deepEqual(phieu(k, 1).khoan.map(x => x.khoan), ['quy']);
  assert.equal(phieu(k, 1).tong, 100000);
  assert.equal(new Set(k.ky[0].phieu.map(p => p.ma)).size, 4);
});

test('thiếu giá thì không mở thu; giá sai bị từ chối và giữ giá cũ', () => {
  const k = nhap();
  assert.match(moThu(k, 1, nn)!, /áo, dây, quỹ/);
  datGia(k, 1, { ...GIA, day: 0 });
  assert.match(moThu(k, 1, nn)!, /thiếu giá: dây\./);
  for (const day of [-1, 1.5, '20000', null, undefined, NaN, 10_000_001, 2 ** 60]) assert.ok(datGia(k, 1, { ...GIA, day }));
  for (const g of [null, undefined, 'x', 5, {}]) assert.ok(datGia(k, 1, g));
  assert.equal(k.ky[0].gia.ao, 120000);
  assert.ok(datGia(k, 99, GIA));
  assert.equal(k.ky[0].phieu.length, 0);
});

test('bản nháp tính thử theo giá mới, chưa có mã', () => {
  const k = nhap();
  datGia(k, 1, GIA); assert.equal(phieu(k, 3).tong, 240000);
  datGia(k, 1, { ...GIA, ao: 150000 }); assert.equal(phieu(k, 3).tong, 270000);
  assert.equal(phieu(k, 3).ma, '');
});

test('mở thu là chốt giá; xưởng đổi giá thì chỉ sửa được khi chưa ai chuyển tiền', () => {
  const k = mo(), cu = phieu(k, 3).ma;
  assert.match(datGia(k, 1, { ...GIA, ao: 1 })!, /đã chốt/);
  assert.equal(veBanNhap(k, 1), null);
  datGia(k, 1, { ...GIA, ao: 150000 }); moThu(k, 1, nn);
  assert.equal(phieu(k, 3).tong, 270000);
  assert.match(chuyen(k, cu, 240000).lyDo, /không có trong kỳ nào/); // mã cũ đã hủy
  chuyen(k, phieu(k, 3).ma, 1000);
  assert.match(veBanNhap(k, 1)!, /Đã có người chuyển tiền/);
  const k2 = mo(); chuyen(k2, phieu(k2, 1).ma, 999999); // chỉ có khoản cần kiểm tra cũng khóa
  assert.equal(daDong(k2, 1, 1), 0); assert.ok(veBanNhap(k2, 1));
  khop(k); khop(k2);
});

test('phải đóng đủ một lần: thiếu, dư hay chia nhiều lần đều không tự ghi nhận', () => {
  const k = mo(), ma = phieu(k, 3).ma;
  for (const [so, lyDo] of [[239999, /thiếu/], [1, /thiếu/], [240001, /nhiều hơn/]] as const) {
    const g = chuyen(k, ma, so);
    assert.equal(g.trangThai, 'can-kiem-tra'); assert.match(g.lyDo, lyDo); assert.equal(daDong(k, 1, 3), 0);
  }
  chuyen(k, ma, 140000); chuyen(k, ma, 100000); // hai lần cộng lại vừa đủ vẫn không tính
  assert.equal(daDong(k, 1, 3), 0);
  assert.equal(chuyen(k, ma, 240000).lyDo, 'Đã đóng đủ');
  assert.match(chuyen(k, ma, 240000).lyDo, /trùng/);
  assert.match(chuyen(k, ma, 1).lyDo, /trùng/);
  chuyen(k, phieu(k, 1).ma, 100000);
  const t = tongHop(k, k.ky[0]);
  assert.deepEqual(t.khoan.map(x => [x.khoan, x.soNguoi, x.phaiThu, x.nguoiDu, x.daThu]), [['ao', 2, 240000, 1, 120000], ['day', 2, 40000, 1, 20000], ['quy', 4, 400000, 2, 200000]]);
  assert.deepEqual([t.phaiThu, t.daThu, t.dem], [680000, 340000, { moi: 2, cu: 2, du: 2, chua: 2, kiemTra: 0 }]);
  khop(k);
});

test('đang chờ kiểm tra cho tới khi thủ quỹ xem; đã xem thì vẫn chưa cộng tiền', () => {
  const k = mo(), a = chuyen(k, phieu(k, 3).ma, 1000), b = chuyen(k, phieu(k, 3).ma, 2000);
  assert.ok(dangKiemTra(k, 1, 3)); assert.ok(!dangKiemTra(k, 1, 4)); assert.equal(tongHop(k, k.ky[0]).dem.kiemTra, 1);
  a.daXem = true; assert.ok(dangKiemTra(k, 1, 3));
  b.daXem = true; assert.ok(!dangKiemTra(k, 1, 3)); assert.equal(daDong(k, 1, 3), 0);
  assert.equal(chuyen(k, phieu(k, 3).ma, 240000).lyDo, 'Đã đóng đủ'); khop(k);
});

test('thành viên cũ mua áo, dây nếu muốn, mua riêng từng món; bỏ chọn được khi chưa chuyển tiền', () => {
  const k = mo(), ma = phieu(k, 1).ma;
  assert.equal(datMuaThem(k, 1, 1, 'ao', true), null);
  assert.deepEqual([phieu(k, 1).loai, phieu(k, 1).tong, phieu(k, 1).khoan.map(x => x.khoan), phieu(k, 1).ma], ['cu', 220000, ['ao', 'quy'], ma]);
  datMuaThem(k, 1, 1, 'ao', true); assert.equal(phieu(k, 1).tong, 220000); // bấm lại không tính hai lần
  datMuaThem(k, 1, 1, 'day', true); assert.equal(phieu(k, 1).tong, 240000);
  datMuaThem(k, 1, 1, 'ao', false); assert.equal(phieu(k, 1).tong, 120000);
  assert.deepEqual(tongHop(k, k.ky[0]).khoan.map(x => [x.soNguoi, x.muaThem]), [[2, 0], [3, 1], [4, 0]]);
  assert.match(chuyen(k, ma, 100000).lyDo, /thiếu/); // chỉ chuyển tiền quỹ
  assert.match(datMuaThem(k, 1, 1, 'day', false)!, /đã chuyển tiền/);
  assert.equal(chuyen(k, ma, 120000).lyDo, 'Đã đóng đủ');
  assert.ok(datMuaThem(k, 1, 1, 'ao', true));
  assert.equal(phieu(k, 2).tong, 100000); khop(k);
});

test('mua thêm: thành viên mới, kỳ đã đóng, bạn nghỉ và dữ liệu sai đều bị từ chối', () => {
  const k = mo();
  assert.match(datMuaThem(k, 1, 3, 'ao', false)!, /bắt buộc/); assert.equal(phieu(k, 3).tong, 240000);
  for (const [ky, so, kh, mua] of [[9, 1, 'ao', true], [1, 99, 'ao', true], [1, 1, 'quy', false], [1, 1, '__proto__', true], [1, 1, null, true], [1, 1, 'ao', 'true'], [1, 1, 'ao', undefined]]) assert.ok(datMuaThem(k, ky, so, kh, mua));
  dongThu(k, 1); assert.match(datMuaThem(k, 1, 1, 'ao', true)!, /đã đóng/);
  const n = nhap(); doiNghi(n, 1, 1); assert.ok(datMuaThem(n, 1, 1, 'ao', true)); khop(k);
});

test('mua thêm từ bản nháp: giữ khi sửa giá và mở thu; nghỉ hay đổi thành mới thì bỏ; kỳ sau chọn lại', () => {
  const k = nhap(); datGia(k, 1, GIA); datMuaThem(k, 1, 1, 'ao', true); datMuaThem(k, 1, 2, 'day', true);
  moThu(k, 1, nn); assert.deepEqual([phieu(k, 1).tong, phieu(k, 2).tong], [220000, 120000]);
  veBanNhap(k, 1); datGia(k, 1, { ...GIA, ao: 150000 }); moThu(k, 1, nn); assert.equal(phieu(k, 1).tong, 250000);
  doiLoai(k, 1, 2); assert.equal(phieu(k, 2).tong, 270000); doiLoai(k, 1, 2); assert.equal(phieu(k, 2).tong, 100000);
  veBanNhap(k, 1); doiNghi(k, 1, 1); doiNghi(k, 1, 1); assert.equal(phieu(k, 1).tong, 100000);
  datMuaThem(k, 1, 1, 'ao', true); moThu(k, 1, nn); dongThu(k, 1); taoKyMoi(k, 'Kỳ 2');
  assert.deepEqual(phieu(k, 1).khoan.map(x => x.khoan), ['quy']);
  assert.match(doiLoai(k, 2, 1)!, /đã được tính áo hoặc dây/); // đã mua áo thì không bị tính lại như thành viên mới
  khop(k);
});

test('mở lại kỳ cũ để đổi món mua thêm: dùng giá kỳ đó, không đổi mới hay cũ', () => {
  const k = mo(); dongThu(k, 1); taoKyMoi(k, 'Kỳ 2'); doiLoai(k, 2, 1); datGia(k, 2, { ao: 1000, day: 1000, quy: 1000 });
  moThu(k, 2, nn); moThu(k, 1, nn);
  assert.equal(datMuaThem(k, 1, 1, 'ao', true), null);
  assert.deepEqual([phieu(k, 1, 1).loai, phieu(k, 1, 1).tong, phieu(k, 1, 2).loai, phieu(k, 1, 2).tong], ['cu', 220000, 'moi', 3000]);
  khop(k);
});

test('sang kỳ sau, mới tự thành cũ; giá áo và dây phải nhập lại; phiếu kỳ trước không đổi', () => {
  const k = mo(), truoc = structuredClone(k.ky[0].phieu);
  assert.match(taoKyMoi(k, 'Kỳ 2')!, /Hãy đóng thu Kỳ 1/);
  dongThu(k, 1);
  for (const ten of ['', '  ', null, 'x'.repeat(61), 'kỳ 1']) assert.ok(taoKyMoi(k, ten));
  assert.equal(taoKyMoi(k, 'Kỳ 2'), null);
  assert.match(taoKyMoi(k, 'Kỳ 3')!, /Kỳ 2/);
  assert.deepEqual(k.ky[1].gia, { ao: 0, day: 0, quy: 100000 });
  assert.equal(themMoi(k, 2, 'TV5', nn), null);
  datGia(k, 2, { ao: 130000, day: 25000, quy: 90000 }); moThu(k, 2, nn);
  assert.equal(phieu(k, 3).loai, 'cu'); assert.equal(phieu(k, 3).tong, 90000);
  assert.equal(phieu(k, 5).loai, 'moi'); assert.equal(phieu(k, 5).tong, 245000);
  assert.deepEqual(k.ky[0].phieu, truoc);
  assert.equal(new Set(k.ky.flatMap(x => x.phieu.map(p => p.ma))).size, 9);
});

test('thu nợ kỳ cũ song song: tiền vào đúng kỳ của mã', () => {
  const k = mo(), cu = phieu(k, 3, 1).ma;
  dongThu(k, 1); taoKyMoi(k, 'Kỳ 2'); datGia(k, 2, GIA); moThu(k, 2, nn);
  const muon = chuyen(k, cu, 240000);
  assert.match(muon.lyDo, /đã đóng/); assert.deepEqual([muon.ky, muon.thanhVien], [1, 3]);
  assert.equal(moThu(k, 1, nn), null); // mở lại, không đổi phiếu hay mã
  assert.equal(phieu(k, 3, 1).ma, cu);
  assert.equal(chuyen(k, cu, 240000).lyDo, 'Đã đóng đủ');
  assert.equal(daDong(k, 1, 3), 240000); assert.equal(daDong(k, 2, 3), 0);
  assert.equal(chuyen(k, phieu(k, 3, 2).ma, 100000).lyDo, 'Đã đóng đủ');
  assert.equal(chuyen(k, `${cu} ${phieu(k, 3, 2).ma}`, 100).trangThai, 'can-kiem-tra');
  khop(k);
});

test('sửa nhầm mới, cũ: tính lại phiếu, giữ mã; đã chuyển tiền hoặc kỳ đã đóng thì không sửa', () => {
  const k = mo(), ma = phieu(k, 1).ma;
  assert.equal(doiLoai(k, 1, 1), null);
  assert.deepEqual([phieu(k, 1).loai, phieu(k, 1).tong, phieu(k, 1).ma], ['moi', 240000, ma]);
  assert.match(chuyen(k, ma, 100000).lyDo, /thiếu/);
  assert.match(doiLoai(k, 1, 1)!, /đã chuyển tiền/);
  assert.equal(doiLoai(k, 1, 3), null); assert.equal(phieu(k, 3).tong, 100000);
  chuyen(k, phieu(k, 4).ma, 999999); assert.ok(coTien(k, 1, 4)); assert.ok(doiLoai(k, 1, 4)); // khoản dư chưa xử lý cũng khóa
  dongThu(k, 1); assert.ok(doiLoai(k, 1, 2));
  for (const so of [99, null, '1']) assert.ok(doiLoai(k, 1, so));
  khop(k);
});

test('không thu áo và dây lần thứ hai', () => {
  const k = mo(); dongThu(k, 1); taoKyMoi(k, 'Kỳ 2');
  assert.match(doiLoai(k, 2, 3)!, /đã được tính áo hoặc dây ở Kỳ 1/);
  assert.equal(phieu(k, 3).loai, 'cu');
  assert.ok(doiLoai(k, 1, 3)); // không sửa kỳ cũ
  assert.equal(doiLoai(k, 2, 1), null);
});

test('nghỉ kỳ này thì không phải đóng, kỳ sau vẫn giữ; chỉ sửa khi còn nháp', () => {
  const k = nhap(); doiNghi(k, 1, 1);
  assert.equal(phieuCuaKy(k, k.ky[0]).length, 3);
  datGia(k, 1, GIA); moThu(k, 1, nn);
  assert.equal(k.ky[0].phieu.length, 3); assert.ok(doiNghi(k, 1, 2));
  dongThu(k, 1); taoKyMoi(k, 'Kỳ 2');
  assert.ok(k.ky[1].nghi.has(1)); doiNghi(k, 2, 1);
  assert.equal(phieuCuaKy(k, k.ky[1]).length, 4);
  assert.ok(k.ky[0].nghi.has(1)); // sửa kỳ 2 không đổi kỳ 1
  const r = nhap(); for (const so of [1, 2, 3, 4]) doiNghi(r, 1, so);
  datGia(r, 1, GIA); assert.match(moThu(r, 1, nn)!, /chưa có ai/);
});

test('bạn mới nghỉ ngay kỳ vừa vào: vẫn là mới cho tới kỳ đầu tiên phải đóng', () => {
  const k = nhap(); doiNghi(k, 1, 3); datGia(k, 1, GIA); moThu(k, 1, nn); dongThu(k, 1);
  taoKyMoi(k, 'Kỳ 2'); datGia(k, 2, GIA); moThu(k, 2, nn); assert.equal(phieu(k, 3), undefined); dongThu(k, 2);
  taoKyMoi(k, 'Kỳ 3'); doiNghi(k, 3, 3); datGia(k, 3, GIA); moThu(k, 3, nn);
  assert.deepEqual([phieu(k, 3).loai, phieu(k, 3).tong, phieu(k, 4).loai], ['moi', 240000, 'cu']); dongThu(k, 3);
  taoKyMoi(k, 'Kỳ 4'); assert.equal(phieu(k, 3).loai, 'cu');
});

test('bạn mới vào khi đang thu: có phiếu ngay theo giá đã chốt', () => {
  const k = mo();
  assert.equal(themMoi(k, 1, ' TV5 ', nn), null);
  assert.deepEqual([phieu(k, 5).loai, phieu(k, 5).tong], ['moi', 240000]);
  assert.equal(chuyen(k, phieu(k, 5).ma, 240000).lyDo, 'Đã đóng đủ');
  for (const ten of ['', null, 'x'.repeat(81)]) assert.ok(themMoi(k, 1, ten, nn));
  dongThu(k, 1); assert.ok(themMoi(k, 1, 'TV6', nn));
  khop(k);
});

test('đóng, mở: không tự cộng khoản đến lúc đóng; không mở hay đóng hai lần', () => {
  const k = mo(), ma = phieu(k, 1).ma;
  assert.ok(moThu(k, 1, nn)); dongThu(k, 1); assert.ok(dongThu(k, 1));
  const t = docThongBao({ id: 900000, accountNumber: 'TK', code: null, content: ma, transferType: 'in', transferAmount: 100000 })!;
  assert.match(nhanThongBao(k, t, 'x').giaoDich.lyDo, /đã đóng/);
  moThu(k, 1, nn);
  assert.equal(nhanThongBao(k, t, 'x').trung, true); assert.equal(daDong(k, 1, 1), 0);
});

test('cùng id chỉ tính một lần; chuyển dư hay trùng thì cần kiểm tra', () => {
  const k = mo(), ma = phieu(k, 1).ma, t = docThongBao({ id: 800000, accountNumber: 'TK', code: null, content: ma, transferType: 'in', transferAmount: 100000 })!;
  assert.match(chuyen(k, ma, 100001).lyDo, /nhiều hơn/);
  nhanThongBao(k, t, 'x');
  assert.equal(nhanThongBao(k, { ...t, content: phieu(k, 2).ma }, 'x').trung, true);
  assert.deepEqual([daDong(k, 1, 1), daDong(k, 1, 2)], [100000, 0]);
  assert.match(chuyen(k, ma, 100000).lyDo, /trùng/);
  assert.equal(daDong(k, 1, 1), 100000); khop(k);
});

test('nội dung chuyển khoản: nhận đúng mã, còn lại cần kiểm tra', () => {
  for (const f of [(m: string) => m.toLowerCase(), (m: string) => `MBVCB.12.${m}.CT tu`, (m: string) => `${m} ${m}`, (m: string) => `(${m})`]) {
    const k = mo(); assert.equal(chuyen(k, f(phieu(k, 1).ma), 100000).trangThai, 'ghi-nhan');
  }
  const k = mo(), a = phieu(k, 1).ma, b = phieu(k, 2).ma;
  for (const [c, o] of [['nop quy', {}], ['QDTNZZZZZZ', {}], [a + 'X', {}], ['X' + a, {}], [`${a} ${b}`, {}], [a, { code: b }], [a, { accountNumber: 'KHAC' }]] as const) assert.equal(chuyen(k, c, 100000, o).trangThai, 'can-kiem-tra');
  assert.equal(chuyen(k, a, 100000, { transferType: 'out' }).trangThai, 'bo-qua');
  assert.equal(daDong(k, 1, 1) + daDong(k, 1, 2), 0);
  chuyen(k, 'nop quy', 100000, { code: a }); assert.equal(daDong(k, 1, 1), 100000); khop(k);
});

test('dữ liệu sai bị từ chối; không giữ số dư hay mô tả', () => {
  for (const o of [null, [], 'x', {}]) assert.equal(docThongBao(o), null);
  const dung = { id: 1, accountNumber: 'TK', content: 'x', transferType: 'in', transferAmount: 1 };
  for (const o of [{ id: 0 }, { id: 1.5 }, { id: '1' }, { id: 2 ** 60 }, { transferAmount: -1 }, { transferAmount: 0 }, { transferAmount: '1' }, { transferAmount: 1.5 }, { transferType: 'x' }, { content: null }, { content: 'a'.repeat(2001) }, { accountNumber: 1 }, { code: 1 }]) assert.equal(docThongBao({ ...dung, ...o }), null);
  assert.deepEqual(Object.keys(docThongBao({ ...dung, accumulated: 9, description: 'x' })!).sort(), ['accountNumber', 'code', 'content', 'id', 'transferAmount', 'transferType']);
});

test('500 mã khác nhau và đúng mẫu', () => {
  const s = new Set<string>();
  for (let i = 0; i < 500; i++) assert.match(taoMa(nn, s), /^QDTN[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(s.size, 500);
});

test('thử ngẫu nhiên 300 lần qua nhiều kỳ: tổng tiền luôn khớp, mỗi phiếu chỉ là 0 hoặc đủ', () => {
  for (let lan = 0; lan < 300; lan++) {
    const k = nhap();
    for (let b = 0; b < 60; b++) {
      const ky = kyMoiNhat(k), so = 1 + nn(k.thanhVien.length + 1), bat = 1 + nn(k.ky.length);
      [() => datGia(k, ky.so, { ao: nn(5) * 1000, day: nn(5) * 1000, quy: nn(5) * 1000 }), () => moThu(k, bat, nn), () => dongThu(k, bat), () => veBanNhap(k, bat), () => doiLoai(k, bat, so),
        () => doiNghi(k, ky.so, so), () => { if (k.thanhVien.length < 12) themMoi(k, ky.so, 'X', nn); }, () => taoKyMoi(k, 'Kỳ ' + (ky.so + 1)),
        ...Array(4).fill(() => { const p = k.ky.flatMap(x => x.phieu)[nn(20)]; if (p) chuyen(k, p.ma, nn(2) ? p.tong : 1 + nn(8000)); }), ...Array(2).fill(() => datMuaThem(k, bat, so, ['ao', 'day'][nn(2)], nn(2) === 1))][nn(14)]();
      khop(k);
      for (const x of k.ky) {
        assert.equal(x.phieu.length === 0, x.trangThai === 'nhap');
        for (const p of x.phieu) assert.ok([0, p.tong].includes(daDong(k, x.so, p.thanhVien)));
      }
      for (const tv of k.thanhVien) assert.ok(k.ky.filter(x => x.phieu.some(p => p.thanhVien === tv.so && p.loai === 'moi')).length <= 1);
      const ma = k.ky.flatMap(x => x.phieu.map(p => p.ma));
      assert.equal(new Set(ma).size, ma.length);
    }
  }
});


test('đăng kí thẻ: mở, chốt, mở lại; đóng thu thì đóng theo; chỉ kỳ mới nhất', () => {
  const k = mo(), ky = () => kyMoiNhat(k);
  assert.equal(nhanDangKyThe(ky()), false);
  assert.ok(datChotThe(k, 1, true));
  assert.equal(datMoDangKyThe(k, 1, true), null);
  assert.equal(nhanDangKyThe(ky()), true);
  assert.equal(datChotThe(k, 1, true), null);
  assert.equal(nhanDangKyThe(ky()), false);
  assert.equal(datChotThe(k, 1, false), null);
  assert.equal(nhanDangKyThe(ky()), true);
  assert.equal(dongThu(k, 1), null);
  assert.equal(nhanDangKyThe(ky()), false);
  assert.ok(datMoDangKyThe(k, 1, true));
  assert.equal(taoKyMoi(k, 'Kỳ 2'), null);
  assert.ok(datMoDangKyThe(k, 1, true));
  assert.equal(nhanDangKyThe(ky()), false);
});

test('có dây thì bắt buộc làm thẻ: thành viên mới, thành viên cũ mua thêm dây; nghỉ kỳ thì không', () => {
  const k = nhap(), ky = () => kyMoiNhat(k);
  assert.deepEqual([...canLamThe(k, ky())].sort(), [3, 4]);
  assert.equal(datMuaThem(k, 1, 1, 'day', true), null);
  assert.equal(datMuaThem(k, 1, 2, 'ao', true), null);
  assert.deepEqual([...canLamThe(k, ky())].sort(), [1, 3, 4]);
  assert.equal(doiNghi(k, 1, 4), null);
  assert.deepEqual([...canLamThe(k, ky())].sort(), [1, 3]);
  assert.equal(datGia(k, 1, GIA), null);
  assert.equal(moThu(k, 1, nn), null);
  assert.deepEqual([...canLamThe(k, ky())].sort(), [1, 3]);
});
