// Chạy với Firestore giả lập. Ảnh thành viên: chỉ nhận WebP/JPEG nhỏ, gắn đúng hồ sơ theo MSSV.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { load } = require('./helpers.cjs');

let app, db, photos, session;
const run = 'pho' + randomUUID().slice(0, 6), refs = [];
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(20)]).toString('base64');

before(async () => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Emulator required');
  app = initializeApp({ projectId: 'demo-webdtntn-tests' }, run);
  db = getFirestore(app);
  class AttendanceError extends Error { constructor(message, code = 400) { super(message); this.status = code; } }
  const admin = db.collection('admin_accounts').doc('admin-' + run), login = db.collection('web_sessions').doc('login-' + run);
  await admin.set({ role: 'Quản trị viên', authVersion: 'v1' });
  await login.set({ accountId: admin.id, authVersion: 'v1', expiresAt: Timestamp.fromMillis(Date.now() + 600000) });
  refs.push(admin, login);
  session = { user: { role: 'Quản trị viên', name: 'Admin thử', mssv: 'x' }, accountRef: admin, sessionRef: login, authVersion: 'v1' };
  const guard = load('lib/admin-guard.ts', { 'server-only': {}, './server-session': { readSession: async () => session }, './attendance-service': { AttendanceError } });
  photos = load('lib/member-photos.ts', { 'server-only': {}, '@/lib/admin-guard': guard, '@/lib/attendance-service': { AttendanceError }, '@/lib/firebase-admin': { adminDb: () => db } });
});
after(async () => {
  for (const ref of refs) await ref.delete();
  if (app) await deleteApp(app);
});

test('gắn ảnh theo MSSV, đọc lại đúng; sai định dạng, quá lớn, không có hồ sơ thì từ chối', async () => {
  const user = db.collection('users').doc('u' + run);
  await user.set({ mssv: run, name: 'Bạn thử' });
  refs.push(user, db.collection('member_photos').doc(user.id));
  const kq = await photos.saveMemberPhoto(session, run.toUpperCase(), webp);
  assert.equal(kq.id, user.id);
  const doc = await photos.readMemberPhoto(user.id);
  assert.equal(doc.loai, 'image/webp');
  assert.equal(doc.anh, webp);
  assert.equal(await photos.readMemberPhoto('khong-co'), null);
  await assert.rejects(photos.saveMemberPhoto(session, run, Buffer.from('<svg/>').toString('base64')), e => e.status === 400);
  await assert.rejects(photos.saveMemberPhoto(session, run, 'A'.repeat(300000)), e => e.status === 400);
  await assert.rejects(photos.saveMemberPhoto(session, 'khongcoai' + run, webp), e => e.status === 404);
});

test('hồ sơ cũ ghi mã dạng số ở ô studentId vẫn tìm được', async () => {
  const code = String(9100000000 + Math.floor(Math.random() * 99999));
  const user = db.collection('users').doc('so' + code);
  await user.set({ studentId: Number(code), name: 'Bạn số' });
  refs.push(user, db.collection('member_photos').doc(user.id));
  assert.equal((await photos.saveMemberPhoto(session, code, webp)).id, user.id);
});

test('phiên admin đã đổi thì không lưu được', async () => {
  await assert.rejects(photos.saveMemberPhoto({ ...session, authVersion: 'cu' }, run, webp), e => e.status === 401 || e.status === 403);
});
