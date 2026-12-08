// Đăng kí thẻ theo kỳ thu, chạy với Firestore giả lập trong dự án riêng (không đụng dữ liệu của bài thử khác).
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { load } = require('./helpers.cjs');

let app, db, fees, the, session, n = 0;
const run = 'the' + randomUUID().slice(0, 6), refs = [];
const GIA = { ao: 120000, day: 20000, quy: 100000 };
const status = code => error => error.status === code;

before(async () => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Emulator required');
  app = initializeApp({ projectId: 'demo-webdtntn-the' }, run);
  db = getFirestore(app);
  class AttendanceError extends Error { constructor(message, code = 400) { super(message); this.status = code; } }
  const admin = db.collection('admin_accounts').doc('admin-' + run), login = db.collection('web_sessions').doc('login-' + run);
  await admin.set({ role: 'Quản trị viên', authVersion: 'v1' });
  await login.set({ accountId: admin.id, authVersion: 'v1', expiresAt: Timestamp.fromMillis(Date.now() + 600000) });
  session = { user: { role: 'Quản trị viên', name: 'Admin thử', mssv: 'x' }, accountRef: admin, sessionRef: login, authVersion: 'v1' };
  const guard = load('lib/admin-guard.ts', { 'server-only': {}, './server-session': { readSession: async () => session }, './attendance-service': { AttendanceError } });
  const permissions = load('lib/permissions.ts');
  fees = load('lib/fees.ts', {
    'server-only': {}, '@/lib/admin-guard': guard, '@/lib/attendance-service': { AttendanceError }, '@/lib/firebase-admin': { adminDb: () => db },
    '@/lib/fee-logic': load('lib/fee-logic.ts'), '@/lib/join-term': load('lib/join-term.ts'),
    '@/lib/member-scope': load('lib/member-scope.ts'), '@/lib/permissions': permissions,
    '@/lib/member-trial': { memberTrial: () => true },
  }, { structuredClone });
  the = load('lib/the-thanh-vien.ts', {
    'server-only': {}, '@/lib/firebase-admin': { adminDb: () => db }, '@/lib/fees': fees, '@/lib/permissions': permissions,
    '@/lib/member-photos': { photoBytes: () => ({ bytes: Buffer.from('anh'), loai: 'image/webp' }), readMemberPhoto: async () => null },
    '@/lib/web-phu': {
      fail: (message, code = 400) => new AttendanceError(message, code),
      chu: (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max + 1) : ''),
    },
  });
  for (const doc of (await db.collection('users').get()).docs) await doc.ref.delete();
});
beforeEach(async () => {
  await db.doc('fee_books/main').delete();
  for (const ref of refs.splice(0)) await ref.delete();
});
after(async () => {
  if (!app) return;
  await db.doc('fee_books/main').delete();
  for (const ref of [...refs, session.accountRef, session.sessionRef]) await ref.delete();
  await deleteApp(app);
});

async function person() {
  const mssv = `${run}${++n}`, ref = db.collection('users').doc('u' + mssv);
  refs.push(ref, db.collection('the_thanh_vien').doc(ref.id));
  await ref.set({ mssv, name: 'Bạn ' + n, accessGroup: '1' });
  return ref.id;
}
const act = body => fees.changeFees(session, body);
const gui = id => the.dangKyThe(id, { anh: 'x', zoom: 1, x: 0, y: 0 });
const soCua = async id => (await fees.viewFees(session)).thanhVien.find(x => x.mssv === id.slice(1)).so;

test('có dây thì bắt buộc làm thẻ và gửi được khi đợt thẻ chưa mở; người khác chờ mở đợt', async () => {
  const cu = await person(), cuMuaDay = await person();
  await fees.viewFees(session); // tạo sổ: hai bạn trên là thành viên cũ
  const moi = await person();
  await act({ viec: 'tao-ky', ten: 'Kỳ 1' });
  await act({ viec: 'dat-gia', ky: 1, gia: GIA });
  await act({ viec: 'mo-dang-ky', ky: 1, mo: true });
  await act({ viec: 'mua-them', ky: 1, so: await soCua(cuMuaDay), khoan: 'day', mua: true });

  const xem = async id => (await the.xemTheCuaToi(id)).dot;
  assert.deepEqual([(await xem(moi)).batBuoc, (await xem(cuMuaDay)).batBuoc, (await xem(cu)).batBuoc], [true, true, false]);
  assert.deepEqual([(await xem(moi)).duocGui, (await xem(cu)).duocGui], [true, false]);

  let ds = await the.dsDangKyThe(session);
  assert.deepEqual(ds.chuaGui.map(x => x.hoSo).sort(), [cuMuaDay, moi].sort());
  assert.equal(ds.dot.soBatBuoc, 2);

  await gui(moi);
  await assert.rejects(gui(cu), status(400));
  ds = await the.dsDangKyThe(session);
  assert.deepEqual(ds.chuaGui.map(x => x.hoSo), [cuMuaDay]);
  assert.deepEqual(ds.ds.map(x => [x.hoSo, x.batBuoc, x.kyNay]), [[moi, true, true]]);

  // Mở đợt thẻ thì ai cũng gửi được; chốt thì kể cả người có dây cũng phải chờ BCH mở lại
  await act({ viec: 'mo-dang-ky-the', ky: 1, mo: true });
  await gui(cu);
  await act({ viec: 'chot-the', ky: 1, chot: true });
  await assert.rejects(gui(cuMuaDay), /chốt/);
  assert.equal((await xem(cuMuaDay)).duocGui, false);
});

test('đóng thu thì người có dây cũng không gửi được nữa', async () => {
  await person();
  await fees.viewFees(session); // tạo sổ khi đã có người, để bạn vào sau là thành viên mới
  const moi = await person();
  await act({ viec: 'tao-ky', ten: 'Kỳ 1' });
  await act({ viec: 'dat-gia', ky: 1, gia: GIA });
  await act({ viec: 'mo-thu', ky: 1 });
  await gui(moi);
  await act({ viec: 'dong-thu', ky: 1 });
  await assert.rejects(gui(moi), status(400));
});

test('xóa kỳ nháp rồi tạo lại: số kỳ trùng nhưng đăng kí thẻ cũ không tính cho kỳ mới', async () => {
  await person();
  await fees.viewFees(session);
  const moi = await person();
  await act({ viec: 'tao-ky', ten: 'Kỳ 1' });
  await gui(moi);
  assert.equal((await the.xemTheCuaToi(moi)).dangKy.ky, 1);
  assert.deepEqual((await the.dsDangKyThe(session)).chuaGui, []);
  await act({ viec: 'xoa-ky', ky: 1 });
  await act({ viec: 'tao-ky', ten: 'Kỳ 1 làm lại' });
  const xem = await the.xemTheCuaToi(moi);
  assert.equal(xem.dot.so, 1);
  assert.equal(xem.dot.batBuoc, true);
  assert.equal(xem.dangKy.ky, 0); // web chính hiểu là chưa gửi thẻ kỳ này
  const ds = await the.dsDangKyThe(session);
  assert.deepEqual(ds.chuaGui.map(x => x.hoSo), [moi]);
  assert.equal(ds.ds[0].kyNay, false);
  await gui(moi);
  assert.equal((await the.xemTheCuaToi(moi)).dangKy.ky, 1);
  assert.deepEqual((await the.dsDangKyThe(session)).chuaGui, []);
});
