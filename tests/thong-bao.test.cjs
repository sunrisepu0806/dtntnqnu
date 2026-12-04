// Thông báo cho thành viên. Chạy với Firestore giả lập (FIRESTORE_EMULATOR_HOST), dự án demo-webdtntn-tests.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { load } = require('./helpers.cjs');

let app, db, tb;
const run = 'tb' + randomUUID().slice(0, 6);
const status = code => error => error.status === code;
const ngay = d => new Date(Date.now() + 7 * 3600_000 + d * 86400_000).toISOString().slice(0, 10);
const TIN = { tieuDe: 'Đổi giờ tập trung', noiDung: 'Tập trung 6h30\n\n\n\nở cổng   trường', loai: 'hoat-dong', pham: '' };

async function tao(role, extra = {}) {
  const account = db.collection('admin_accounts').doc(role.replace(/\s/g, '') + '-' + randomUUID().slice(0, 6)), login = db.collection('web_sessions').doc(randomUUID());
  await account.set({ role, authVersion: 'v1', ...extra });
  await login.set({ accountId: account.id, authVersion: 'v1', expiresAt: Timestamp.fromMillis(Date.now() + 600000) });
  return { user: { role, name: role, mssv: 'x', to: extra.to ?? '' }, accountRef: account, sessionRef: login, authVersion: 'v1' };
}

before(() => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Emulator required');
  app = initializeApp({ projectId: 'demo-webdtntn-tests' }, run);
  db = getFirestore(app);
  class AttendanceError extends Error { constructor(message, code = 400) { super(message); this.status = code; } }
  const web = load('lib/web-phu.ts', {
    'server-only': {}, '@/lib/attendance-service': { AttendanceError }, '@/lib/firebase-admin': { adminDb: () => db },
    '@/lib/nhat-ky-co-san': load('lib/nhat-ky-co-san.ts'), '@/lib/server-session': {},
  });
  const groupNumber = v => String(v ?? '').trim().match(/^(?:Tổ\s*|to_)?([1-5])$/i)?.[1] ?? null;
  tb = load('lib/thong-bao.ts', { 'server-only': {}, '@/lib/firebase-admin': { adminDb: () => db }, '@/lib/permissions': { groupNumber }, '@/lib/web-phu': web });
});
beforeEach(() => db.doc('thong_bao/main').delete());
after(() => deleteApp(app));

test('admin đăng cho cả đội và một tổ; thành viên chỉ thấy tin của đội và tổ mình, không thấy người đăng', async () => {
  const admin = await tao('Quản trị viên');
  let r = await tb.suaThongBao(admin, { viec: 'them', ...TIN });
  assert.equal(r.duLieu.ds[0].noiDung, 'Tập trung 6h30\n\nở cổng trường');
  await tb.suaThongBao(admin, { viec: 'them', ...TIN, tieuDe: 'Riêng tổ 2', pham: '2', loai: 'quy' });
  const to2 = await tb.thongBaoChoThanhVien('Tổ 2'), to3 = await tb.thongBaoChoThanhVien('3');
  assert.deepEqual(to2.map(t => [t.tieuDe, t.nguon]), [['Riêng tổ 2', 'Tổ 2'], ['Đổi giờ tập trung', 'Ban điều hành']]);
  assert.deepEqual(to3.map(t => t.tieuDe), ['Đổi giờ tập trung']);
  assert.equal('nguoiDang' in to2[0] || 'an' in to2[0] || 'pham' in to2[0], false);
  assert.deepEqual((await tb.thongBaoChoThanhVien('')).map(t => t.tieuDe), ['Đổi giờ tập trung']);
});

test('ẩn, hết hạn và ghim: thành viên không thấy tin ẩn, tin ghim lên đầu', async () => {
  const admin = await tao('Quản trị viên');
  const a = (await tb.suaThongBao(admin, { viec: 'them', ...TIN, tieuDe: 'Cũ' })).duLieu.ds[0].id;
  await new Promise(r => setTimeout(r, 5));
  const b = (await tb.suaThongBao(admin, { viec: 'them', ...TIN, tieuDe: 'Mới', hetHan: ngay(0) })).duLieu.ds[0].id;
  assert.deepEqual((await tb.thongBaoChoThanhVien('1')).map(t => t.tieuDe), ['Mới', 'Cũ']);
  await tb.suaThongBao(admin, { viec: 'ghim', id: a, ghim: true });
  assert.deepEqual((await tb.thongBaoChoThanhVien('1')).map(t => [t.tieuDe, t.ghim]), [['Cũ', true], ['Mới', false]]);
  await tb.suaThongBao(admin, { viec: 'an', id: a, an: true });
  assert.deepEqual((await tb.thongBaoChoThanhVien('1')).map(t => t.tieuDe), ['Mới']);
  // Tin đã quá hạn (ghi thẳng vào kho, vì form không cho chọn ngày đã qua)
  const kho = (await db.doc('thong_bao/main').get()).data();
  kho.ds.find(t => t.id === b).hetHan = ngay(-1);
  await db.doc('thong_bao/main').set(kho);
  assert.deepEqual(await tb.thongBaoChoThanhVien('1'), []);
  await tb.suaThongBao(admin, { viec: 'xoa', id: a });
  await assert.rejects(tb.suaThongBao(admin, { viec: 'sua', id: a, ...TIN }), status(404));
});

test('kiểm tra nội dung: tiêu đề, nội dung, loại, phạm vi, ngày hết hạn', async () => {
  const admin = await tao('Quản trị viên');
  const sai = [
    [{ tieuDe: '  ' }, /tiêu đề/], [{ tieuDe: 'x'.repeat(81) }, /80/], [{ noiDung: '\n \n' }, /nội dung/], [{ noiDung: 'x'.repeat(601) }, /600/],
    [{ loai: 'khac' }, /Loại/], [{ loai: 'constructor' }, /Loại/], [{ pham: '7' }, /Phạm vi/], [{ hetHan: ngay(-1) }, /đã qua/], [{ hetHan: '2026-02-30x' }, /chưa đúng/],
  ];
  for (const [doi, loi] of sai) await assert.rejects(tb.suaThongBao(admin, { viec: 'them', ...TIN, ...doi }), loi, JSON.stringify(doi));
  await assert.rejects(tb.suaThongBao(admin, { viec: 'lam-gi' }), /Thao tác/);
  assert.equal((await tb.xemThongBao(admin)).ds.length, 0);
});

test('tổ trưởng chỉ đăng và sửa tin của tổ mình; vai trò khác, tài khoản khóa hay bị đổi quyền thì bị chặn', async () => {
  const admin = await tao('Quản trị viên');
  const ca = (await tb.suaThongBao(admin, { viec: 'them', ...TIN })).duLieu.ds[0].id;
  const to1 = (await tb.suaThongBao(admin, { viec: 'them', ...TIN, pham: '1' })).duLieu.ds[0].id;
  const lead = await tao('Tổ trưởng', { to: 'Tổ 2' });
  const r = await tb.suaThongBao(lead, { viec: 'them', ...TIN, tieuDe: 'Tổ 2 họp', pham: '2' });
  const cua = r.duLieu.ds[0].id;
  assert.deepEqual(r.duLieu.ds.map(t => t.tieuDe), ['Tổ 2 họp']); // không thấy tin của đội hay tổ khác
  assert.equal(r.duLieu.to, '2');
  await assert.rejects(tb.suaThongBao(lead, { viec: 'them', ...TIN, pham: '' }), status(403));
  await assert.rejects(tb.suaThongBao(lead, { viec: 'them', ...TIN, pham: '3' }), status(403));
  await assert.rejects(tb.suaThongBao(lead, { viec: 'sua', id: cua, ...TIN, pham: '' }), status(403));
  for (const id of [ca, to1]) {
    await assert.rejects(tb.suaThongBao(lead, { viec: 'xoa', id }), status(403));
    await assert.rejects(tb.suaThongBao(lead, { viec: 'an', id, an: true }), status(403));
  }
  await tb.suaThongBao(lead, { viec: 'ghim', id: cua, ghim: true });

  const member = await tao('Thành viên', { to: 'Tổ 2' });
  assert.throws(() => tb.kiemTraQuyenThongBao(member), status(403));
  assert.throws(() => tb.kiemTraQuyenThongBao(null), status(401));
  assert.throws(() => tb.kiemTraQuyenThongBao({ ...lead, user: { ...lead.user, to: '' } }), status(403));
  const locked = await tao('Tổ trưởng', { to: 'Tổ 2', disabled: true });
  await assert.rejects(tb.suaThongBao(locked, { viec: 'them', ...TIN, pham: '2' }), status(401));
  // Cookie còn ghi Tổ trưởng nhưng tài khoản vừa bị đổi về thành viên
  const demoted = await tao('Thành viên', { to: 'Tổ 2' });
  await assert.rejects(tb.suaThongBao({ ...demoted, user: { ...demoted.user, role: 'Tổ trưởng' } }, { viec: 'them', ...TIN, pham: '2' }), status(403));
  // Cookie ghi quản trị viên nhưng tài khoản thật chỉ là tổ trưởng: vẫn chỉ đăng được cho tổ mình
  await assert.rejects(tb.suaThongBao({ ...lead, user: { ...lead.user, role: 'Quản trị viên' } }, { viec: 'them', ...TIN, pham: '' }), status(403));
  const log = (await tb.xemThongBao(admin)).nhatKy;
  assert.ok(log.length >= 4 && log[0].viec.includes('Đã ghim'));
});
