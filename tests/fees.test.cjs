// Chạy với Firestore giả lập, trong dự án demo-webdtntn-tests (không dùng dữ liệu của web thử).
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { load } = require('./helpers.cjs');

let app, db, fees, session, n = 0, trial = true;
const run = 'fee' + randomUUID().slice(0, 6), users = [];
const GIA = { ao: 120000, day: 20000, quy: 100000 };
const status = code => error => error.status === code;

before(async () => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Emulator required');
  app = initializeApp({ projectId: 'demo-webdtntn-tests' }, run);
  db = getFirestore(app);
  class AttendanceError extends Error { constructor(message, code = 400) { super(message); this.status = code; } }
  const admin = db.collection('admin_accounts').doc('admin-' + run), login = db.collection('web_sessions').doc('login-' + run);
  await admin.set({ role: 'Quản trị viên', authVersion: 'v1' });
  await login.set({ accountId: admin.id, authVersion: 'v1', expiresAt: Timestamp.fromMillis(Date.now() + 600000) });
  session = { user: { role: 'Quản trị viên', name: 'Admin thử', mssv: 'x' }, accountRef: admin, sessionRef: login, authVersion: 'v1' };
  const guard = load('lib/admin-guard.ts', { 'server-only': {}, './server-session': { readSession: async () => session }, './attendance-service': { AttendanceError } });
  fees = load('lib/fees.ts', {
    'server-only': {}, '@/lib/admin-guard': guard, '@/lib/attendance-service': { AttendanceError }, '@/lib/firebase-admin': { adminDb: () => db },
    '@/lib/fee-logic': load('lib/fee-logic.ts'), '@/lib/join-term': load('lib/join-term.ts'),
    '@/lib/member-scope': load('lib/member-scope.ts'), '@/lib/permissions': load('lib/permissions.ts'),
    '@/lib/member-trial': { memberTrial: () => trial },
  }, { structuredClone });
  // Bài thử khác có thể để lại hồ sơ; sổ chỉ tính những người có trong users lúc chạy
  for (const doc of (await db.collection('users').get()).docs) await doc.ref.delete();
});
beforeEach(async () => {
  trial = true;
  await db.doc('fee_books/main').delete();
  for (const ref of users.splice(0)) await ref.delete();
});
after(async () => {
  if (!app) return;
  await db.doc('fee_books/main').delete();
  for (const ref of [...users, session.accountRef, session.sessionRef]) await ref.delete();
  await deleteApp(app);
});

async function person(extra = {}) {
  const mssv = `${run}${++n}`, ref = db.collection('users').doc('u' + mssv);
  users.push(ref);
  await ref.set({ mssv, name: 'Bạn ' + n, accessGroup: '1', ...extra });
  return { id: ref.id, mssv };
}
const act = body => fees.changeFees(session, body);
const row = (d, id) => d.thanhVien.find(x => x.mssv === id.mssv);
async function openTerm(ky = 1) {
  await act({ viec: 'tao-ky', ten: 'Kỳ ' + ky });
  await act({ viec: 'dat-gia', ky, gia: GIA });
  return (await act({ viec: 'mo-thu', ky })).duLieu;
}

test('lúc tạo sổ mọi hồ sơ là thành viên cũ; hồ sơ thêm sau là thành viên mới; danh sách MSSV đánh dấu mới', async () => {
  const a = await person(), b = await person();
  await fees.viewFees(session);
  const c = await person();
  await act({ viec: 'tao-ky', ten: 'Kỳ 1' });
  let d = (await act({ viec: 'dat-gia', ky: 1, gia: GIA })).duLieu;
  assert.deepEqual([row(d, a).loai, row(d, b).loai, row(d, c).loai], ['cu', 'cu', 'moi']);
  const r = await act({ viec: 'danh-dau-moi', ky: 1, danhSach: `${b.mssv.toUpperCase()}, khong-co\n${c.mssv}` });
  assert.match(r.thongBao, /đánh dấu 1 thành viên mới; 1 bạn đã là thành viên mới; không có trong kỳ: khong-co/);
  d = (await act({ viec: 'mo-thu', ky: 1 })).duLieu;
  assert.deepEqual([row(d, a).tong, row(d, b).tong, row(d, c).tong], [100000, 240000, 240000]);
  for (const x of [{ danhSach: '' }, { danhSach: 5 }, { danhSach: Array.from({ length: 501 }, (_, i) => 'ma' + i).join(' ') }]) await assert.rejects(act({ viec: 'danh-dau-moi', ky: 1, ...x }), status(400));
  await assert.rejects(act({ viec: 'danh-dau-moi', ky: 1, danhSach: 'khong-co' }), status(409));
});

test('sổ được lưu: đọc lại vẫn đúng; hồ sơ vào khi đang thu có phiếu ngay; lưu trữ thì nghỉ ở bản nháp', async () => {
  const a = await person();
  await fees.viewFees(session);
  await openTerm();
  const moi = await person({ name: 'x'.repeat(200) });
  let d = await fees.viewFees(session, 1);
  assert.deepEqual([row(d, moi).loai, row(d, moi).tong, row(d, moi).ten.length], ['moi', 240000, 80]);
  assert.equal((await fees.memberFees(moi.id))[0].ma, null); // thành viên mới chọn size rồi mới có mã
  const ma = (await fees.memberSetSize(moi.id, { ky: 1, kieu: 'nam', size: 'M' }))[0].ma;
  assert.match(ma, /^QDTN/);
  assert.equal((await fees.memberFees(moi.id))[0].ma, ma); // không đổi mã khi đọc lại
  await act({ viec: 'dong-thu', ky: 1 }); await act({ viec: 'tao-ky', ten: 'Kỳ 2' });
  await db.doc('users/' + a.id).update({ archived: true });
  d = await fees.viewFees(session, 2);
  assert.equal(row(d, a).nghi, true); assert.equal(row(d, a).roiDoi, true);
  const sau = await person();
  d = await fees.viewFees(session, 2);
  assert.equal(row(d, sau).loai, 'moi');
  const saved = (await db.doc('fee_books/main').get()).data();
  assert.equal(saved.ky.length, 2); assert.ok(JSON.stringify(saved).length < 900000);
});

test('thành viên chỉ thấy phiếu của mình; tự chọn mua thêm; không chọn được cho người khác hay kỳ không có phiếu', async () => {
  const a = await person(), b = await person();
  await fees.viewFees(session); const c = await person();
  await openTerm();
  const [pa, pc] = [await fees.memberFees(a.id), await fees.memberFees(c.id)];
  assert.deepEqual([pa.length, pa[0].loai, pa[0].tong, pa[0].chonDuoc, pc[0].loai, pc[0].chonDuoc], [1, 'cu', 100000, true, 'moi', false]);
  assert.notEqual(pa[0].ma, pc[0].ma);
  assert.deepEqual(await fees.memberFees('khong-co'), []);
  const sau = await fees.memberChooseExtra(a.id, { ky: 1, khoan: 'ao', mua: true });
  assert.equal(sau[0].tong, 220000);
  assert.equal((await fees.memberFees(b.id))[0].tong, 100000);
  await assert.rejects(fees.memberChooseExtra(c.id, { ky: 1, khoan: 'ao', mua: false }), status(409));
  await assert.rejects(fees.memberChooseExtra('khong-co', { ky: 1, khoan: 'ao', mua: true }), status(404));
  await assert.rejects(fees.memberChooseExtra(a.id, { ky: 9, khoan: 'ao', mua: true }), status(404));
  for (const x of [{ khoan: 'quy', mua: false }, { khoan: '__proto__', mua: true }, { khoan: 'ao', mua: 'true' }]) await assert.rejects(fees.memberChooseExtra(a.id, { ky: 1, ...x }), status(409));
  const nk = (await db.doc('fee_books/main').get()).data().nhatKy.map(x => x.viec).join();
  assert.match(nk, /tự chọn mua áo/); assert.ok(!nk.includes('QDTN'));
  // Đọc lại từ Firestore: lựa chọn mua thêm vẫn còn
  assert.deepEqual((await db.doc('fee_books/main').get()).data().ky[0].muaThem, { [String((await fees.viewFees(session, 1)).thanhVien.find(x => x.mssv === a.mssv).so)]: ['ao'] });
  assert.equal((await fees.memberFees(a.id))[0].tong, 220000);
});

test('đóng đủ một lần; thiếu thì ẩn mã tới khi thủ quỹ xem; bấm cùng lúc không cộng thừa', async () => {
  const a = await person(), b = await person();
  await fees.viewFees(session);
  await openTerm();
  const so = d => row(d, a).so;
  let d = await fees.viewFees(session, 1);
  assert.match((await act({ viec: 'gia-lap', cach: 'thieu', ky: 1, so: so(d) })).thongBao, /đóng đủ một lần/);
  let p = (await fees.memberFees(a.id))[0];
  assert.deepEqual([p.daNop, p.dangKiemTra, p.ma], [0, true, null]);
  d = await fees.viewFees(session, 1);
  await act({ viec: 'da-xem', ky: 1, id: d.giaoDich[0].id });
  assert.match((await fees.memberFees(a.id))[0].ma, /^QDTN/);
  await Promise.all([act({ viec: 'gia-lap', cach: 'tat-ca', ky: 1 }), act({ viec: 'gia-lap', cach: 'tat-ca', ky: 1 }), act({ viec: 'gia-lap', cach: 'du', ky: 1, so: so(d) })]);
  d = await fees.viewFees(session, 1);
  assert.equal(d.tongHop.daThu, 200000); assert.equal(d.tongHop.daThu, d.tongHop.phaiThu);
  p = (await fees.memberFees(a.id))[0];
  assert.deepEqual([p.daNop, p.ma, p.chonDuoc], [100000, null, false]);
  assert.match((await act({ viec: 'gia-lap', cach: 'gui-lai', ky: 1 })).thongBao, /không cộng thêm/);
  assert.equal((await fees.viewFees(session, 1)).tongHop.daThu, 200000);
  assert.ok(b);
});

test('Kỳ vào Đội: kỳ gắn học kỳ thì xếp mới, cũ theo hồ sơ; kỳ tên tự do thì không', async () => {
  const a = await person({ kyVaoDoi: '2026-1' }), b = await person({ kyVaoDoi: 'HK2 2025-2026' }), c = await person(), sai = await person({ kyVaoDoi: 'abc' });
  await fees.viewFees(session);
  for (const hocKy of ['2026-3', '26-1', 5]) await assert.rejects(act({ viec: 'tao-ky', hocKy }), e => e.status === 409);
  let d = (await act({ viec: 'tao-ky', hocKy: '2026-1' })).duLieu;
  assert.deepEqual([d.ky.ten, d.ky.maKy], ['Học kỳ 1 năm 2026–2027', '2026-1']);
  assert.deepEqual([row(d, a).loai, row(d, b).loai, row(d, c).loai, row(d, sai).loai], ['moi', 'cu', 'cu', 'cu']);
  assert.deepEqual([row(d, a).kyVaoDoi, row(d, b).kyVaoDoi, row(d, c).kyVaoDoi], ['HK1 2026–2027', 'HK2 2025–2026', '']);
  // Sửa hồ sơ khi còn bản nháp: sổ đổi theo
  await db.doc('users/' + b.id).update({ kyVaoDoi: '2026-1' });
  d = await fees.viewFees(session, 1);
  assert.equal(row(d, b).loai, 'moi');
  // Ban Chấp hành thêm tân binh có ghi đợt tuyển
  const moi = await person({ kyVaoDoi: '2026-1' }), cu = await person({ kyVaoDoi: '2025-1' });
  d = await fees.viewFees(session, 1);
  assert.deepEqual([row(d, moi).loai, row(d, cu).loai], ['moi', 'cu']);
  await assert.rejects(act({ viec: 'tao-ky', hocKy: '2026-1' }), status(409));
  await act({ viec: 'dat-gia', ky: 1, gia: GIA }); await act({ viec: 'mo-thu', ky: 1 }); await act({ viec: 'dong-thu', ky: 1 });
  await assert.rejects(act({ viec: 'tao-ky', hocKy: '2025-2' }), e => /sau kỳ thu trước/.test(e.message));
  d = (await act({ viec: 'tao-ky', ten: 'Đợt thu bổ sung' })).duLieu; // kỳ tên tự do
  assert.deepEqual([d.ky.maKy, row(d, a).loai, row(d, moi).loai], ['', 'cu', 'cu']);
  await act({ viec: 'dat-gia', ky: 2, gia: GIA }); await act({ viec: 'mo-thu', ky: 2 }); await act({ viec: 'dong-thu', ky: 2 });
  d = (await act({ viec: 'tao-ky', hocKy: '2026-2' })).duLieu; // sang học kỳ sau: đợt trước thành cũ
  assert.deepEqual([d.ky.maKy, row(d, a).loai, row(d, moi).loai, d.xungDot.length], ['2026-2', 'cu', 'cu', 0]);
  const tan = await person({ kyVaoDoi: '2026-2' });
  assert.equal(row(await fees.viewFees(session, 3), tan).loai, 'moi');
});

test('Kỳ vào Đội: đổi tay thì ghi vào hồ sơ và không bị đổi lại; đã chuyển tiền thì chỉ báo chưa khớp', async () => {
  const a = await person({ kyVaoDoi: '2026-1' }), b = await person({ kyVaoDoi: '2025-1' }), c = await person();
  await fees.viewFees(session);
  let d = (await act({ viec: 'tao-ky', hocKy: '2026-1' })).duLieu;
  await act({ viec: 'doi-loai', ky: 1, so: row(d, a).so });
  assert.equal((await db.doc('users/' + a.id).get()).data().kyVaoDoi, '2025-2');
  d = await fees.viewFees(session, 1);
  assert.equal(row(d, a).loai, 'cu');
  assert.match((await act({ viec: 'danh-dau-moi', ky: 1, danhSach: `${b.mssv} ${c.mssv}` })).thongBao, /đánh dấu 2 thành viên mới/);
  assert.deepEqual(await Promise.all([b, c].map(async x => (await db.doc('users/' + x.id).get()).data().kyVaoDoi)), ['2026-1', '2026-1']);
  await act({ viec: 'dat-gia', ky: 1, gia: GIA });
  d = (await act({ viec: 'mo-thu', ky: 1 })).duLieu;
  assert.deepEqual([row(d, a).tong, row(d, b).tong, row(d, c).tong], [100000, 240000, 240000]);
  await act({ viec: 'gia-lap', cach: 'du', ky: 1, so: row(d, b).so });
  await db.doc('users/' + b.id).update({ kyVaoDoi: '2024-1' }); // sửa hồ sơ sau khi đã đóng tiền
  d = await fees.viewFees(session, 1);
  assert.deepEqual([row(d, b).loai, row(d, b).tong, row(d, b).daNop], ['moi', 240000, 240000]);
  assert.deepEqual(d.xungDot.map(x => [x.mssv, x.muon]), [[b.mssv, 'cu']]);
  assert.match(d.xungDot[0].lyDo, /chuyển tiền/);
  // Sửa hồ sơ của bạn chưa chuyển tiền khi kỳ đang mở: phiếu đổi ngay, giữ mã
  const ma = (await fees.memberSetSize(c.id, { ky: 1, kieu: 'nam', size: 'M' }))[0].ma;
  await db.doc('users/' + c.id).update({ kyVaoDoi: '2025-2' });
  // Thành viên xem phiếu không đọc lại users: hồ sơ sửa chỉ vào sổ khi thủ quỹ mở sổ
  assert.equal((await fees.memberFees(c.id))[0].loai, 'moi');
  await fees.viewFees(session);
  const p = (await fees.memberFees(c.id))[0];
  assert.deepEqual([p.loai, p.tong, p.ma, p.ao], ['cu', 100000, ma, null]); // thành viên cũ không mua áo thì bỏ size
});

test('đăng ký size áo: phải chọn size mới có mã; bỏ áo thì bỏ size; chốt size thì khóa; chỉ đổi phiếu của mình', async () => {
  const a = await person(), b = await person();
  await fees.viewFees(session); const c = await person();
  await openTerm();
  const sizeOf = async id => (await fees.memberFees(id.id))[0];
  let pc = await sizeOf(c);
  assert.deepEqual([pc.loai, pc.coAo, pc.ao, pc.ma, pc.doiSize], ['moi', true, null, null, true]);
  assert.equal((await sizeOf(a)).coAo, false);
  assert.match((await sizeOf(a)).ma, /^QDTN/); // phiếu không có áo thì có mã ngay
  for (const x of [{ kieu: '__proto__', size: 'S' }, { kieu: 'nam', size: 'XS' }, { kieu: 'nu', size: 'XXXL' }, { kieu: 'nu', size: 'toString' }, { kieu: 'nam' }]) {
    await assert.rejects(fees.memberSetSize(c.id, { ky: 1, ...x }), status(409));
  }
  await assert.rejects(fees.memberSetSize(a.id, { ky: 1, kieu: 'nam', size: 'M' }), status(409)); // không mua áo
  await assert.rejects(fees.memberSetSize('khong-co', { ky: 1, kieu: 'nam', size: 'M' }), status(404));
  pc = (await fees.memberSetSize(c.id, { ky: 1, kieu: 'nu', size: 'XS' }))[0];
  assert.deepEqual(pc.ao, { kieu: 'nu', size: 'XS' }); assert.match(pc.ma, /^QDTN/);

  // Thành viên cũ mua thêm áo: mã ẩn tới khi chọn size; bỏ áo thì size cũng bỏ
  let pa = (await fees.memberChooseExtra(a.id, { ky: 1, khoan: 'ao', mua: true }))[0];
  assert.deepEqual([pa.coAo, pa.ma], [true, null]);
  pa = (await fees.memberSetSize(a.id, { ky: 1, kieu: 'nam', size: 'M' }))[0];
  assert.match(pa.ma, /^QDTN/);
  let d = await fees.viewFees(session, 1);
  assert.deepEqual([d.aoTheoSize.total, d.aoTheoSize.missing, d.aoTheoSize.count.nam.M, d.aoTheoSize.count.nu.XS], [2, 0, 1, 1]);
  assert.deepEqual(row(d, a).ao, { kieu: 'nam', size: 'M' });
  pa = (await fees.memberChooseExtra(a.id, { ky: 1, khoan: 'ao', mua: false }))[0];
  assert.deepEqual([pa.coAo, pa.ao], [false, null]);
  d = await fees.viewFees(session, 1);
  assert.deepEqual([d.aoTheoSize.total, d.aoTheoSize.count.nam.M], [1, 0]);
  assert.deepEqual(await sizeOf(c).then(p => p.ao), { kieu: 'nu', size: 'XS' }); // người khác không bị đổi
  assert.equal((await sizeOf(b)).ao, null);

  // Chốt size: thành viên không tự đổi được, mã vẫn còn; mở lại thì đổi được
  await assert.rejects(act({ viec: 'chot-size', ky: 1, chot: 'true' }), status(409));
  await act({ viec: 'chot-size', ky: 1, chot: true });
  assert.equal((await sizeOf(c)).doiSize, false); assert.match((await sizeOf(c)).ma, /^QDTN/);
  await assert.rejects(fees.memberSetSize(c.id, { ky: 1, kieu: 'nu', size: 'S' }), status(409));
  assert.equal((await fees.viewFees(session, 1)).ky.chotSize, true);
  await act({ viec: 'chot-size', ky: 1, chot: false });
  await fees.memberSetSize(c.id, { ky: 1, kieu: 'nu', size: 'S' });
  // Thủ quỹ đăng ký giúp
  await act({ viec: 'dat-size', ky: 1, so: row(d, c).so, kieu: 'nam', size: 'L' });

  // Đọc lại từ Firestore vẫn đúng
  const saved = (await db.doc('fee_books/main').get()).data().ky[0];
  assert.deepEqual([saved.dangKyAo, saved.chotSize], [{ [String(row(d, c).so)]: { kieu: 'nam', size: 'L' } }, false]);
  assert.deepEqual((await sizeOf(c)).ao, { kieu: 'nam', size: 'L' });
  assert.match((await db.doc('fee_books/main').get()).data().nhatKy.map(x => x.viec).join(), /đăng ký áo nữ size XS/);

  // Về bản nháp để sửa giá: giữ đăng ký, kỳ nháp vẫn nhận đăng ký nhưng chưa có mã
  await act({ viec: 've-nhap', ky: 1 });
  const nhap = (await db.doc('fee_books/main').get()).data().ky[0];
  assert.deepEqual([nhap.dangKyAo, nhap.dangKy], [{ [String(row(d, c).so)]: { kieu: 'nam', size: 'L' } }, true]);
  pc = await sizeOf(c);
  assert.deepEqual([pc.ky.trangThai, pc.ao, pc.ma, pc.doiSize], ['nhap', { kieu: 'nam', size: 'L' }, null, true]);
});

test('đăng ký áo, dây trước khi thu: chưa mở thì không đăng ký được; chốt thì khóa; mở thu thì phiếu theo đăng ký', async () => {
  const a = await person(), b = await person();
  await fees.viewFees(session); const c = await person();
  await act({ viec: 'tao-ky', ten: 'Kỳ 1' });
  assert.deepEqual(await fees.memberFees(c.id), []); // bản nháp chưa mở đăng ký thì thành viên chưa thấy gì
  await assert.rejects(fees.memberSetSize(c.id, { ky: 1, kieu: 'nu', size: 'S' }), status(409));
  await assert.rejects(fees.memberChooseExtra(a.id, { ky: 1, khoan: 'day', mua: true }), status(409));
  await assert.rejects(act({ viec: 'chot-size', ky: 1, chot: true }), status(409));
  await assert.rejects(act({ viec: 'mo-dang-ky', ky: 1, mo: 'true' }), status(409));

  await act({ viec: 'mo-dang-ky', ky: 1, mo: true });
  let pc = (await fees.memberFees(c.id))[0];
  assert.deepEqual([pc.ky.trangThai, pc.loai, pc.coAo, pc.ma, pc.doiSize, pc.thieuGia], ['nhap', 'moi', true, null, true, ['ao', 'day', 'quy']]);
  await fees.memberSetSize(c.id, { ky: 1, kieu: 'nu', size: 'S' });
  let pa = (await fees.memberChooseExtra(a.id, { ky: 1, khoan: 'day', mua: true }))[0];
  assert.deepEqual([pa.chonDuoc, pa.coAo, pa.ma], [true, false, null]);
  await fees.memberChooseExtra(a.id, { ky: 1, khoan: 'ao', mua: true });
  pa = (await fees.memberSetSize(a.id, { ky: 1, kieu: 'nam', size: 'L' }))[0];
  assert.deepEqual(pa.ao, { kieu: 'nam', size: 'L' });
  let d = await fees.viewFees(session, 1);
  assert.deepEqual([d.ky.dangKy, d.aoTheoSize.total, d.aoTheoSize.day, d.aoTheoSize.missing, d.aoTheoSize.count.nu.S, d.aoTheoSize.count.nam.L], [true, 2, 2, 0, 1, 1]);

  // Chốt gửi xưởng: thành viên không tự đổi được nữa, thủ quỹ vẫn đổi giúp
  await act({ viec: 'chot-size', ky: 1, chot: true });
  pa = (await fees.memberFees(a.id))[0];
  assert.deepEqual([pa.chonDuoc, pa.doiSize], [false, false]);
  await assert.rejects(fees.memberChooseExtra(a.id, { ky: 1, khoan: 'ao', mua: false }), status(409));
  await assert.rejects(fees.memberSetSize(c.id, { ky: 1, kieu: 'nu', size: 'M' }), status(409));
  await act({ viec: 'dat-size', ky: 1, so: row(d, c).so, kieu: 'nu', size: 'M' });
  assert.deepEqual((await fees.memberFees(c.id))[0].ao, { kieu: 'nu', size: 'M' });

  // Mở thu: phiếu theo đúng đăng ký, có size rồi nên có mã ngay
  await act({ viec: 'dat-gia', ky: 1, gia: GIA });
  await act({ viec: 'mo-thu', ky: 1 });
  [pa, pc] = [(await fees.memberFees(a.id))[0], (await fees.memberFees(c.id))[0]];
  assert.deepEqual([pa.tong, pa.ao, pc.tong, pc.ao], [240000, { kieu: 'nam', size: 'L' }, 240000, { kieu: 'nu', size: 'M' }]);
  assert.match(pa.ma, /^QDTN/); assert.match(pc.ma, /^QDTN/);
  assert.equal((await fees.memberFees(b.id))[0].tong, 100000);
  await assert.rejects(act({ viec: 'mo-dang-ky', ky: 1, mo: false }), status(409));
  d = await fees.viewFees(session, 1);
  assert.deepEqual([d.ky.chotSize, d.aoTheoSize.total, d.aoTheoSize.day], [true, 2, 2]);
  assert.equal((await db.doc('fee_books/main').get()).data().ky[0].dangKy, true);
});

test('thu thủ công: chọn cách thu; ghi nhận đủ một lần; SePay đến sau thì cần kiểm tra; hủy khi bấm nhầm', async () => {
  const a = await person(), b = await person();
  await fees.viewFees(session); const c = await person();
  await openTerm();
  for (const x of [{ cach: 'thu-cong', huongDan: '  ' }, { cach: 'x', huongDan: 'a' }, { cach: 'sepay', huongDan: 'a'.repeat(301) }, { cach: 'sepay', huongDan: 1 }]) {
    await assert.rejects(act({ viec: 'cach-thu', ky: 1, ...x }), status(409));
  }
  await act({ viec: 'cach-thu', ky: 1, cach: 'thu-cong', huongDan: ' Nộp cho thủ quỹ sau buổi sinh hoạt ' });
  let pa = (await fees.memberFees(a.id))[0];
  assert.deepEqual([pa.ky.cachThu, pa.ky.huongDan], ['thu-cong', 'Nộp cho thủ quỹ sau buổi sinh hoạt']);
  assert.match(pa.ma, /^QDTN/); // vẫn có mã để ghi khi chuyển khoản cho thủ quỹ

  let d = await fees.viewFees(session, 1);
  const so = id => row(d, id).so;
  await assert.rejects(act({ viec: 'thu-cong', ky: 1, so: so(c), hinhThuc: 'tien-mat' }), status(409)); // chưa chọn size
  await fees.memberSetSize(c.id, { ky: 1, kieu: 'nu', size: 'S' });
  await assert.rejects(act({ viec: 'thu-cong', ky: 1, so: so(c), hinhThuc: 'the' }), status(409));
  await act({ viec: 'thu-cong', ky: 1, so: so(c), hinhThuc: 'tien-mat' });
  await assert.rejects(act({ viec: 'thu-cong', ky: 1, so: so(c), hinhThuc: 'tien-mat' }), status(409)); // không ghi hai lần
  let pc = (await fees.memberFees(c.id))[0];
  assert.deepEqual([pc.daNop, pc.ma], [240000, null]);
  d = await fees.viewFees(session, 1);
  assert.deepEqual([row(d, c).thuCong.hinhThuc, row(d, c).thuCong.nguoiGhi], ['tiền mặt', 'Admin thử']);
  assert.ok(row(d, c).thuCong.id < 0);

  // Đã thu tay mà SePay vẫn báo tiền đến: không cộng, đưa vào cần kiểm tra
  assert.match((await act({ viec: 'gia-lap', cach: 'du', ky: 1, so: so(c) })).thongBao, /cần kiểm tra/);
  await act({ viec: 'thu-cong', ky: 1, so: so(a), hinhThuc: 'chuyen-khoan' });
  d = await fees.viewFees(session, 1);
  assert.deepEqual([d.tongHop.daThu, d.tongHop.dem.du], [340000, 2]);

  // Hủy khi bấm nhầm; khoản SePay thì không hủy ở đây
  await act({ viec: 'huy-thu-cong', ky: 1, id: row(d, a).thuCong.id });
  assert.equal((await fees.memberFees(a.id))[0].daNop, 0);
  const sepayId = d.giaoDich.find(g => g.id > 0).id;
  await assert.rejects(act({ viec: 'huy-thu-cong', ky: 1, id: sepayId }), status(409));
  const nk = (await db.doc('fee_books/main').get()).data().nhatKy.map(x => x.viec).join();
  assert.match(nk, /thu tiền mặt/); assert.match(nk, /hủy ghi nhận thu thủ công/);

  // Đóng thu: không ghi nhận hay hủy nữa
  await act({ viec: 'dong-thu', ky: 1 });
  await assert.rejects(act({ viec: 'thu-cong', ky: 1, so: so(a), hinhThuc: 'tien-mat' }), status(409));
  await assert.rejects(act({ viec: 'huy-thu-cong', ky: 1, id: row(d, c).thuCong.id }), status(409));
  assert.equal((await fees.memberFees(c.id))[0].daNop, 240000);
  assert.equal((await db.doc('fee_books/main').get()).data().ky[0].cachThu, 'thu-cong');
  assert.ok(b);
});

test('thu theo tổ: tổ trưởng chỉ thấy và tích tổ mình; tích từng mục cộng đúng; bỏ tích; mất quyền hay đóng kỳ thì khóa', async () => {
  const a = await person({ accessGroup: '1' }), b = await person({ accessGroup: 'to_2' });
  await fees.viewFees(session); // a, b là thành viên cũ: chỉ đóng quỹ
  const c = await person({ accessGroup: 'Tổ 1' }); // thành viên mới: dây, áo, quỹ
  await openTerm();
  const lead = db.collection('admin_accounts').doc('lead-' + run), login = db.collection('web_sessions').doc('lead-login-' + run);
  users.push(lead, login);
  await lead.set({ role: 'Tổ trưởng', to_id: 'to_1', authVersion: 'v1' });
  await login.set({ accountId: lead.id, authVersion: 'v1', expiresAt: Timestamp.fromMillis(Date.now() + 600000) });
  const ls = { user: { role: 'Tổ trưởng', name: 'Tổ trưởng 1', mssv: 'l' }, accountRef: lead, sessionRef: login, authVersion: 'v1' };
  const tick = (so, khoan, tich = true, who = ls) => fees.tickGroupFee(who, { viec: 'tich', ky: 1, so, khoan, tich });
  const one = (v, so) => v.thanhVien.find(x => x.so === so);

  let v = await fees.viewGroupFees(ls, '2'); // tổ trưởng không xem được tổ khác dù chọn
  assert.equal(v.to, '1'); assert.equal(v.laAdmin, false); assert.deepEqual(v.theoTo, []);
  assert.deepEqual(v.thanhVien.map(x => x.mssv).sort(), [a.mssv, c.mssv].sort());
  const so = v.thanhVien.find(x => x.mssv === c.mssv).so;
  await assert.rejects(tick(so, 'ao'), status(409)); // chưa chọn size
  await tick(so, 'day');
  let r = await tick(so, 'quy');
  assert.match(r.thongBao, /tích đã nộp quỹ/);
  assert.deepEqual([one(r.duLieu, so).daNop, one(r.duLieu, so).tienTich, one(r.duLieu, so).khoan.filter(x => x.da).map(x => x.khoan).sort()], [120000, 120000, ['day', 'quy']]);
  await assert.rejects(tick(so, 'quy'), status(409));
  let m = (await fees.memberFees(c.id))[0];
  assert.deepEqual([m.daNop, m.dongDu, [...m.daTich].sort(), m.ma], [120000, false, ['day', 'quy'], null]);
  await assert.rejects(act({ viec: 'thu-cong', ky: 1, so, hinhThuc: 'tien-mat' }), status(409)); // đang tích từng mục

  const bso = (await fees.viewGroupFees(session, '2')).thanhVien[0].so;
  await assert.rejects(tick(bso, 'quy'), status(403)); // tổ khác
  await assert.rejects(tick(bso, 'ao', true, session), status(409)); // thành viên cũ không mua áo
  for (const bad of [{ khoan: 'the' }, { khoan: 'quy', tich: 'co' }]) await assert.rejects(fees.tickGroupFee(ls, { viec: 'tich', ky: 1, so, tich: true, ...bad }), status(409));

  await fees.memberSetSize(c.id, { ky: 1, kieu: 'nu', size: 'S' });
  await tick(so, 'ao');
  assert.equal((await fees.memberFees(c.id))[0].dongDu, true);
  r = await tick(so, 'day', false);
  assert.equal(one(r.duLieu, so).daNop, 220000);
  const d = await fees.viewFees(session, 1);
  assert.deepEqual([row(d, c).dongDu, [...row(d, c).daTich].sort(), row(d, c).thuCong], [false, ['ao', 'quy'], null]);
  assert.deepEqual(d.tongHop.khoan.map(k => [k.khoan, k.daThu]), [['ao', 120000], ['day', 0], ['quy', 100000]]);
  assert.deepEqual((await fees.viewGroupFees(session, '')).theoTo.map(x => [x.to, x.soNguoi, x.tienTich]), [['1', 2, 220000], ['2', 1, 0]]);
  await tick(bso, 'quy', true, session); // admin tích được mọi tổ

  await lead.update({ role: 'Quét mã' });
  await assert.rejects(tick(so, 'day'), status(403));
  await lead.update({ role: 'Tổ trưởng' });
  await act({ viec: 'dong-thu', ky: 1 });
  await assert.rejects(tick(so, 'day'), status(409));
  await assert.rejects(tick(so, 'quy', false), status(409));
  assert.equal((await fees.viewGroupFees(ls)).thanhVien.find(x => x.so === so).daNop, 220000);
});

test('thu theo tổ: tổ trưởng chọn size; thủ quỹ nhận tiền thì khóa; tổ trưởng và thành viên không đọc lại users', async () => {
  const a = await person({ accessGroup: '1' }), b = await person({ accessGroup: '2' });
  await fees.viewFees(session);
  const c = await person({ accessGroup: '1' });
  await openTerm();
  const lead = db.collection('admin_accounts').doc('lead2-' + run), login = db.collection('web_sessions').doc('lead2-login-' + run);
  users.push(lead, login);
  await lead.set({ role: 'Tổ trưởng', to_id: 'Tổ 1', authVersion: 'v1' });
  await login.set({ accountId: lead.id, authVersion: 'v1', expiresAt: Timestamp.fromMillis(Date.now() + 600000) });
  const ls = { user: { role: 'Tổ trưởng', name: 'TT1', mssv: 'l' }, accountRef: lead, sessionRef: login, authVersion: 'v1' };
  const go = (body, who = ls) => fees.tickGroupFee(who, { ky: 1, ...body });
  const v = await fees.viewGroupFees(ls);
  const so = v.thanhVien.find(x => x.mssv === c.mssv).so, aso = v.thanhVien.find(x => x.mssv === a.mssv).so;
  const bso = (await fees.viewGroupFees(session, '2')).thanhVien[0].so;
  assert.equal(v.thanhVien.find(x => x.so === so).doiSize, true);

  // Tổ trưởng chọn size cho bạn trong tổ, không chọn được cho tổ khác hay size sai
  let r = await go({ viec: 'size', so, kieu: 'nam', size: 'XL' });
  assert.deepEqual(r.duLieu.thanhVien.find(x => x.so === so).ao, { kieu: 'nam', size: 'XL' });
  await assert.rejects(go({ viec: 'size', so: bso, kieu: 'nam', size: 'M' }), status(403));
  await assert.rejects(go({ viec: 'size', so, kieu: 'nam', size: 'XS' }), status(409));
  await go({ viec: 'tich', so, khoan: 'ao', tich: true });
  await assert.rejects(go({ viec: 'size', so, kieu: 'nu', size: 'S' }), status(409)); // đã tích áo
  await go({ viec: 'tich', so, khoan: 'quy', tich: true });
  await go({ viec: 'tich', so: aso, khoan: 'quy', tich: true });

  // Thủ quỹ nhận tiền tổ 1: khóa; tổ trưởng không bỏ tích được, thủ quỹ thì được
  await assert.rejects(go({ viec: 'nhan-tien', toNhan: '1' }), status(403));
  await assert.rejects(go({ viec: 'nhan-tien', toNhan: '9' }, session), status(400));
  await assert.rejects(go({ viec: 'nhan-tien', toNhan: '2' }, session), status(409)); // tổ 2 chưa thu gì
  r = await go({ viec: 'nhan-tien', toNhan: '1' }, session);
  assert.match(r.thongBao, /đã nhận 320\.000đ từ tổ 1 \(3 mục\)/);
  assert.deepEqual(r.duLieu.theoTo.find(x => x.to === '1').tienGiu, 0);
  let lv = await fees.viewGroupFees(ls);
  assert.deepEqual([lv.tong.tienGiu, lv.tong.tienTich, lv.thanhVien.find(x => x.so === so).khoan.find(x => x.khoan === 'quy').khoa], [0, 320000, true]);
  await assert.rejects(go({ viec: 'tich', so, khoan: 'quy', tich: false }), status(409));
  await go({ viec: 'tich', so, khoan: 'day', tich: true }); // mục mới vẫn tích được, chờ nộp lần sau
  assert.equal((await fees.viewGroupFees(ls)).tong.tienGiu, 20000);
  await go({ viec: 'tich', so: aso, khoan: 'quy', tich: false }, session); // thủ quỹ sửa được
  await assert.rejects(go({ viec: 'nhan-tien', toNhan: '1' }, session).then(() => go({ viec: 'nhan-tien', toNhan: '1' }, session)), status(409));

  // Chốt size: tổ trưởng không chọn size nữa, thủ quỹ vẫn chọn được
  await act({ viec: 'chot-size', ky: 1, chot: true });
  const d = await person({ accessGroup: '1' }); // hồ sơ mới: chưa vào sổ tới khi thủ quỹ mở sổ
  assert.equal((await fees.viewGroupFees(ls)).thanhVien.some(x => x.mssv === d.mssv), false);
  assert.deepEqual(await fees.memberFees(d.id), []);
  await fees.viewFees(session); // thủ quỹ mở sổ: đồng bộ hồ sơ
  const dRow = (await fees.viewGroupFees(ls)).thanhVien.find(x => x.mssv === d.mssv);
  assert.deepEqual([dRow.canSize, dRow.doiSize], [true, false]);
  await assert.rejects(go({ viec: 'size', so: dRow.so, kieu: 'nam', size: 'M' }), status(409));
  await go({ viec: 'size', so: dRow.so, kieu: 'nam', size: 'M' }, session);
  assert.equal((await fees.memberFees(d.id))[0].ao.size, 'M');
});

test('chỉ quản trị viên còn quyền mới thao tác; thao tác sai không đổi sổ', async () => {
  await person(); await fees.viewFees(session); await act({ viec: 'tao-ky', ten: 'Kỳ 1' });
  const before = JSON.stringify((await db.doc('fee_books/main').get()).data());
  for (const x of [{ viec: 'xoa' }, { viec: 'mo-thu', ky: 1 }, { viec: 'dat-gia', ky: 1, gia: { ao: -1 } }, { viec: 'gia-lap', ky: 1, cach: 'x' }, { viec: 'da-xem', id: 1 }, { viec: 'danh-dau-moi', ky: 9, danhSach: 'a' }]) {
    await assert.rejects(act(x), e => e.status === 400 || e.status === 409);
  }
  assert.equal(JSON.stringify((await db.doc('fee_books/main').get()).data()), before);
  await session.accountRef.update({ role: 'Tổ trưởng' });
  try {
    await assert.rejects(act({ viec: 'dat-gia', ky: 1, gia: GIA }), status(401));
    await assert.rejects(fees.viewFees(session), status(401));
    await assert.rejects(act({ viec: 'lam-lai' }), status(401));
  } finally { await session.accountRef.update({ role: 'Quản trị viên' }); }
  assert.equal(JSON.stringify((await db.doc('fee_books/main').get()).data()), before);
  assert.match((await act({ viec: 'lam-lai' })).thongBao, /Đã xóa sổ/);
  assert.equal((await db.doc('fee_books/main').get()).exists, true); // mở lại sau khi xóa thì tạo sổ mới
});

test('web thật chỉ thu tay: chặn giả lập, xóa sổ và SePay', async () => {
  trial = false;
  await fees.changeFees(session, { viec: 'tao-ky', ten: 'Kỳ thật' });
  for (const body of [{ viec: 'lam-lai' }, { viec: 'gia-lap', ky: 1, cach: 'du' }, { viec: 'cach-thu', ky: 1, cach: 'sepay', huongDan: 'x' }]) {
    await assert.rejects(fees.changeFees(session, body), status(400));
  }
  await fees.changeFees(session, { viec: 'cach-thu', ky: 1, cach: 'thu-cong', huongDan: 'Nộp cho tổ trưởng' });
});

test('xóa kỳ nháp: chỉ kỳ mới nhất, chưa mở thu; xóa xong về kỳ trước', async () => {
  trial = false;
  await person();
  await fees.changeFees(session, { viec: 'tao-ky', ten: 'Kỳ nhầm' });
  const r = await fees.changeFees(session, { viec: 'xoa-ky', ky: 1 });
  assert.equal(r.duLieu.ky, null);
  assert.equal(r.duLieu.cacKy.length, 0);
  // Tạo lại được với cùng tên
  await fees.changeFees(session, { viec: 'tao-ky', ten: 'Kỳ nhầm' });
  await fees.changeFees(session, { viec: 'dat-gia', ky: 1, gia: GIA });
  await fees.changeFees(session, { viec: 'cach-thu', ky: 1, cach: 'thu-cong', huongDan: 'Nộp cho tổ trưởng' });
  await fees.changeFees(session, { viec: 'mo-thu', ky: 1 });
  await assert.rejects(fees.changeFees(session, { viec: 'xoa-ky', ky: 1 }), status(409));
});
