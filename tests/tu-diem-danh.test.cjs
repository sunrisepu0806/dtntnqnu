// Thành viên tự quét QR hoạt động. Chạy với Firestore giả lập (FIRESTORE_EMULATOR_HOST), dự án demo-webdtntn-tests.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { load } = require('./helpers.cjs');

let app, db, qr;
const run = 'qr' + randomUUID().slice(0, 6);
const status = code => error => error.status === code;
const BUOC = 30, buoc = (lui = 0) => Math.floor(Date.now() / 1000 / BUOC) - lui;
const CA = { id: '2026-12-04-0', date: '2026-12-04', name: 'Cả ngày' };

async function nguoiMo(role, extra = {}) {
  const ref = db.collection('admin_accounts').doc(run + role.replace(/\s/g, '') + randomUUID().slice(0, 4));
  await ref.set({ role, authVersion: 'v1', ...extra });
  return { user: { role, name: 'Người mở ' + role, mssv: 'x' }, accountRef: ref, authVersion: 'v1' };
}
async function hoatDong(extra = {}) {
  const ref = db.collection('activities').doc(run + randomUUID().slice(0, 6));
  await ref.set({ name: 'Chủ nhật xanh', isActive: true, flow: 'group', sessions: [CA], ...extra });
  return ref.id;
}
async function thanhVien(extra = {}) {
  const ref = db.collection('users').doc(run + randomUUID().slice(0, 6));
  await ref.set({ mssv: ref.id, name: 'Bạn ' + ref.id.slice(-4), to: 'Tổ 2', ...extra });
  return ref.id;
}
const ma = (mo, lui = 0) => `${mo.id}.${buoc(lui)}.${qr.maTheoBuoc(mo.khoa, buoc(lui))}`;

before(() => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Emulator required');
  app = initializeApp({ projectId: 'demo-webdtntn-tests' }, run);
  db = getFirestore(app);
  class AttendanceError extends Error { constructor(message, code = 400) { super(message); this.status = code; } }
  const documentId = v => { if (typeof v !== 'string' || !v || v.includes('/') || v.length > 128) throw new AttendanceError('Mã dữ liệu không hợp lệ.'); return v; };
  const service = { AttendanceError, documentId };
  const model = load('lib/activity-model.ts');
  const firebase = { adminDb: () => db };
  qr = load('lib/tu-diem-danh.ts', {
    'server-only': {}, '@/lib/firebase-admin': firebase, '@/lib/attendance-service': service, '@/lib/activity-model': model,
    '@/lib/member-scope': load('lib/member-scope.ts'),
    '@/lib/scanner-activity': load('lib/scanner-activity.ts', { '@/lib/firebase-admin': firebase, '@/lib/attendance-service': service, '@/lib/activity-model': model }),
  });
});
after(() => deleteApp(app));

test('mở QR, thành viên tự điểm danh một lần; lượt vào đúng sổ và cùng mã chống trùng với lượt quét', async () => {
  const admin = await nguoiMo('Quản trị viên'), act = await hoatDong(), mem = await thanhVien();
  const mo = await qr.moQr(admin, { activityId: act, sessionId: CA.id });
  assert.equal(mo.buocGiay, 30);
  // Mở lại khi đang mở: cùng khóa, để nhiều màn hình hiện cùng mã
  assert.equal((await qr.moQr(admin, { activityId: act, sessionId: CA.id })).khoa, mo.khoa);
  let r = await qr.tuDiemDanh(mem, ma(mo));
  assert.deepEqual(r, { daCo: false, hoatDong: 'Chủ nhật xanh', buoi: 'Cả ngày', ngay: CA.date });
  const recordId = createHash('sha256').update(`${act}/${CA.id}/${mem}`).digest('hex');
  const rec = (await db.collection('attendance').doc(recordId).get()).data();
  assert.equal(rec.selfCheckIn, mo.id);
  assert.equal(rec.accessGroup, '2');
  assert.equal(rec.dedupKey, recordId);
  assert.equal((await db.collection('users').doc(mem).get()).data().groupSessions, 1);
  r = await qr.tuDiemDanh(mem, ma(mo, 1)); // quét lại: không cộng thêm
  assert.equal(r.daCo, true);
  assert.equal((await db.collection('users').doc(mem).get()).data().soBuoiDiemDanh, 1);
  assert.equal((await qr.demQr(admin, { id: mo.id })).soLuot, 1);
});

test('mã sai hay quá hạn bị từ chối; mã của 2 bước trước vẫn nhận', async () => {
  const admin = await nguoiMo('Quét mã'), act = await hoatDong(), mo = await qr.moQr(admin, { activityId: act, sessionId: CA.id });
  const a = await thanhVien(), b = await thanhVien();
  await assert.rejects(qr.tuDiemDanh(a, `${mo.id}.${buoc()}.AAAAAAAAAA`), /không đúng/);
  await assert.rejects(qr.tuDiemDanh(a, ma(mo, 3)), status(410));
  await assert.rejects(qr.tuDiemDanh(a, `${mo.id}.${buoc(-5)}.${qr.maTheoBuoc(mo.khoa, buoc(-5))}`), status(410));
  for (const bad of ['', 'abc', null, `${mo.id}.${buoc()}`, `../x.${buoc()}.AAAAAAAAAA`]) await assert.rejects(qr.tuDiemDanh(a, bad), status(400));
  assert.equal((await qr.tuDiemDanh(b, ma(mo, 2))).daCo, false);
});

test('đóng QR thì hết dùng; mở lại có khóa mới nên mã cũ không còn đúng', async () => {
  const admin = await nguoiMo('Quản trị viên'), act = await hoatDong(), mem = await thanhVien();
  const mo = await qr.moQr(admin, { activityId: act, sessionId: CA.id });
  const cu = ma(mo);
  await qr.dongQr(admin, { id: mo.id });
  await assert.rejects(qr.tuDiemDanh(mem, cu), status(409));
  assert.equal((await qr.demQr(admin, { id: mo.id })).dangMo, false);
  const moi = await qr.moQr(admin, { activityId: act, sessionId: CA.id });
  assert.notEqual(moi.khoa, mo.khoa);
  await assert.rejects(qr.tuDiemDanh(mem, cu), /không đúng/);
  assert.equal((await qr.tuDiemDanh(mem, ma(moi))).daCo, false);
});

test('quyền mở QR; người mở bị khóa hay đổi vai trò thì QR thôi hiệu lực', async () => {
  const act = await hoatDong();
  await assert.rejects(qr.moQr(await nguoiMo('Tổ trưởng', { to: 'Tổ 2' }), { activityId: act, sessionId: CA.id }), status(403));
  await assert.rejects(qr.moQr(null, { activityId: act, sessionId: CA.id }), status(401));
  await assert.rejects(qr.moQr(await nguoiMo('Quản trị viên', { disabled: true }), { activityId: act, sessionId: CA.id }), status(401));
  const scanner = await nguoiMo('Quét mã'), mo = await qr.moQr(scanner, { activityId: act, sessionId: CA.id });
  await scanner.accountRef.update({ disabled: true });
  await assert.rejects(qr.tuDiemDanh(await thanhVien(), ma(mo)), status(409));
  await scanner.accountRef.update({ disabled: false, authVersion: 'v2' }); // đăng xuất mọi nơi
  await assert.rejects(qr.tuDiemDanh(await thanhVien(), ma(mo)), status(409));
});

test('hoạt động đóng, có mật mã, dành cho tổ khác; hồ sơ đã lưu trữ; lượt người quét đã có', async () => {
  const admin = await nguoiMo('Quản trị viên');
  const coMatMa = await hoatDong({ password: 'bi-mat' });
  await assert.rejects(qr.moQr(admin, { activityId: coMatMa, sessionId: CA.id }), status(403));
  await qr.moQr(admin, { activityId: coMatMa, sessionId: CA.id, password: 'bi-mat' });
  await assert.rejects(qr.moQr(admin, { activityId: await hoatDong({ flow: 'department', accessDepartment: 'su-kien' }), sessionId: CA.id }), status(409));
  await assert.rejects(qr.moQr(admin, { activityId: await hoatDong(), sessionId: 'khong-co' }), status(400));

  const act = await hoatDong(), mo = await qr.moQr(admin, { activityId: act, sessionId: CA.id });
  await assert.rejects(qr.tuDiemDanh(await thanhVien({ archived: true }), ma(mo)), status(404));
  await db.collection('activities').doc(act).update({ accessGroup: '3' });
  await assert.rejects(qr.tuDiemDanh(await thanhVien(), ma(mo)), /Tổ 3/);
  await db.collection('activities').doc(act).update({ accessGroup: '2' });
  const daQuet = await thanhVien();
  const recordId = createHash('sha256').update(`${act}/${CA.id}/${daQuet}`).digest('hex');
  await db.collection('attendance').doc(recordId).set({ memberId: daQuet, scannerName: 'Người quét' });
  assert.equal((await qr.tuDiemDanh(daQuet, ma(mo))).daCo, true);
  await db.collection('activities').doc(act).update({ isActive: false });
  await assert.rejects(qr.tuDiemDanh(await thanhVien(), ma(mo)), status(409));
});
