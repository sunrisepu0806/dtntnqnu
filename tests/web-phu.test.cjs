// Quản trị web phụ · Nhật ký. Chạy với Firestore giả lập (FIRESTORE_EMULATOR_HOST), dự án demo-webdtntn-tests.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { load } = require('./helpers.cjs');

let app, db, web, map;
const run = 'web' + randomUUID().slice(0, 6);
const status = code => error => error.status === code;
const BAI = { link: 'https://www.facebook.com/DTNTNQNU/posts/pfbid0abc?__cft__=x&mibextid=y', ngay: '2026-11-20', chuongTrinh: 'Mùa hè xanh', tieuDe: 'Bài thử' };

async function tao(role, extra = {}) {
  const account = db.collection('admin_accounts').doc(role + '-' + randomUUID().slice(0, 6)), login = db.collection('web_sessions').doc(randomUUID());
  await account.set({ role, authVersion: 'v1', ...extra });
  await login.set({ accountId: account.id, authVersion: 'v1', expiresAt: Timestamp.fromMillis(Date.now() + 600000) });
  return { user: { role, name: role, mssv: 'x' }, accountRef: account, sessionRef: login, authVersion: 'v1' };
}

before(() => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Emulator required');
  app = initializeApp({ projectId: 'demo-webdtntn-tests' }, run);
  db = getFirestore(app);
  class AttendanceError extends Error { constructor(message, code = 400) { super(message); this.status = code; } }
  web = load('lib/web-phu.ts', {
    'server-only': {}, '@/lib/attendance-service': { AttendanceError }, '@/lib/firebase-admin': { adminDb: () => db },
    '@/lib/nhat-ky-co-san': load('lib/nhat-ky-co-san.ts'), '@/lib/server-session': {},
  });
  map = load('lib/web-phu-ban-do.ts', {
    'server-only': {}, '@/lib/firebase-admin': { adminDb: () => db }, '@/lib/web-phu': web, '@/lib/ban-do-binh-dinh': load('lib/ban-do-binh-dinh.ts'),
  });
});
beforeEach(() => Promise.all([db.doc('web_phu/nhat_ky').delete(), db.doc('web_phu/ban_do').delete()]));
after(() => deleteApp(app));

test('link chỉ nhận Facebook https, bỏ phần theo dõi; ngày phải có thật', () => {
  assert.equal(web.chuanLink(BAI.link), 'https://www.facebook.com/DTNTNQNU/posts/pfbid0abc');
  assert.equal(web.chuanLink('https://m.facebook.com/story.php?story_fbid=12&id=34&ref=x'), 'https://www.facebook.com/story.php?story_fbid=12&id=34');
  assert.equal(web.chuanLink('https://fb.watch/abc123/'), 'https://fb.watch/abc123/');
  for (const bad of ['javascript:alert(1)', 'http://www.facebook.com/x/posts/1', 'https://facebook.com.evil.vn/x', 'https://evil.vn/?https://www.facebook.com/a', 'https://user@www.facebook.com/a/b', 'https://www.facebook.com/', 42])
    assert.equal(web.chuanLink(bad), null, String(bad));
  assert.equal(web.chuanNgay('25.07.2026'), '2026-07-25');
  assert.equal(web.chuanNgay('2026-02-30'), null);
  assert.equal(web.chuanNgay('2010-01-01'), null);
  assert.equal(web.laVideo('https://www.facebook.com/reel/123/'), true);
});

test('admin thêm, sửa, ẩn, xóa; web chính chỉ thấy bài đang hiện và không thấy người sửa', async () => {
  const admin = await tao('Quản trị viên');
  let r = await web.suaNhatKy(admin, { viec: 'them', ...BAI });
  const id = r.duLieu.bai[0].id;
  assert.equal(r.duLieu.bai[0].link, 'https://www.facebook.com/DTNTNQNU/posts/pfbid0abc');
  await assert.rejects(web.suaNhatKy(admin, { viec: 'them', ...BAI, tieuDe: 'Trùng link' }), /đã có/);
  await assert.rejects(web.suaNhatKy(admin, { viec: 'them', ...BAI, link: 'https://evil.vn/a' }), status(400));
  await assert.rejects(web.suaNhatKy(admin, { viec: 'them', ...BAI, link: 'https://www.facebook.com/b/posts/1', tieuDe: '' }), /tiêu đề/);
  await web.suaNhatKy(admin, { viec: 'them', ...BAI, link: 'https://www.facebook.com/reel/99/', ngay: '25.11.2026', tieuDe: 'Reel thử' });
  r = await web.suaNhatKy(admin, { viec: 'sua', id, ...BAI, tieuDe: 'Bài đã sửa' });
  assert.deepEqual(r.duLieu.bai.map(b => [b.tieuDe, b.video]), [['Reel thử', true], ['Bài đã sửa', false]]);
  await web.suaNhatKy(admin, { viec: 'an', id, an: true });
  let pub = await web.nhatKyCongKhai();
  assert.deepEqual(pub, [{ ngay: '25.11.2026', chuongTrinh: 'Mùa hè xanh', tieuDe: 'Reel thử', link: 'https://www.facebook.com/reel/99/', video: true }]);
  await web.suaNhatKy(admin, { viec: 'xoa', id });
  await assert.rejects(web.suaNhatKy(admin, { viec: 'sua', id, ...BAI }), status(404));
  assert.equal((await web.xemNhatKy(admin)).bai.length, 1);
});

test('Trưởng ban Truyền thông được sửa; vai trò khác, tài khoản bị khóa hay đổi quyền thì bị chặn', async () => {
  const media = await tao('Trưởng ban Truyền thông');
  await web.suaNhatKy(media, { viec: 'them', ...BAI });
  assert.throws(() => web.kiemTraQuyen({ ...media, user: { ...media.user, role: 'Tổ trưởng' } }), status(403));
  assert.throws(() => web.kiemTraQuyen(null), status(401));
  const locked = await tao('Trưởng ban Truyền thông', { disabled: true });
  await assert.rejects(web.suaNhatKy(locked, { viec: 'them', ...BAI, link: 'https://www.facebook.com/a/posts/2' }), status(401));
  // Cookie còn ghi Truyền thông nhưng tài khoản vừa bị đổi sang Tổ trưởng
  const demoted = await tao('Tổ trưởng');
  await assert.rejects(web.suaNhatKy({ ...demoted, user: { ...demoted.user, role: 'Trưởng ban Truyền thông' } }, { viec: 'them', ...BAI, link: 'https://www.facebook.com/a/posts/3' }), status(403));
});

test('nhập 52 bài có sẵn đúng một lần', async () => {
  const admin = await tao('Quản trị viên');
  const r = await web.suaNhatKy(admin, { viec: 'nhap-co-san' });
  assert.equal(r.duLieu.bai.length, 52);
  assert.equal((await web.nhatKyCongKhai())[0].ngay, '25.07.2026');
  await assert.rejects(web.suaNhatKy(admin, { viec: 'nhap-co-san' }), /không nhập lại/);
  await assert.rejects(web.suaNhatKy(admin, { viec: 'la' }), status(400));
});

const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2, 3, 4]);
const DIEM = { ten: 'Mùa hè xanh 2027', ngay: '07.2027', noi: 'Thôn M6', moTa: 'Mô tả thử', the: ['Mùa hè xanh', '2027'], lat: 13.98, lon: 108.93 };

test('bản đồ: chỉ nhận ảnh JPEG/WebP thật, ảnh phải tải trước khi gắn, xóa điểm thì xóa ảnh', async () => {
  const admin = await tao('Quản trị viên');
  await assert.rejects(map.taiAnh(admin, new TextEncoder().encode('<svg onload=alert(1)>')), status(415));
  await assert.rejects(map.taiAnh(admin, new Uint8Array(map.ANH_TOI_DA + 1)), status(413));
  const { id } = await map.taiAnh(admin, WEBP);
  assert.match(id, /^[a-f0-9]{24}$/);
  assert.deepEqual([...(await map.docAnh(id)).bytes], [...WEBP]);
  assert.equal(await map.docAnh('../../users/x'), null);
  await assert.rejects(map.suaBanDo(admin, { viec: 'them', ...DIEM, anh: 'a'.repeat(24) }), /tải lại ảnh/);
  let r = await map.suaBanDo(admin, { viec: 'them', ...DIEM, anh: id, baiViet: 'https://www.facebook.com/DTNTNQNU/posts/1?ref=x' });
  const d = r.duLieu.diem[0];
  assert.equal(d.so, 12);
  assert.equal(d.trongQuyNhon, false);
  r = await map.suaBanDo(admin, { viec: 'them', ...DIEM, ten: 'Dọn biển', lat: 13.766, lon: 109.229 });
  assert.deepEqual(r.duLieu.diem.map(x => [x.so, x.trongQuyNhon]), [[12, false], [13, true]]);
  const pub = await map.banDoCongKhai();
  assert.equal(pub[0].anh, `/api/public/anh/${id}`);
  assert.equal(pub[0].baiViet, 'https://www.facebook.com/DTNTNQNU/posts/1');
  assert.ok(!('nguoiSua' in pub[0]) && !('id' in pub[0]));
  await map.suaBanDo(admin, { viec: 'an', id: d.id, an: true });
  assert.deepEqual((await map.banDoCongKhai()).map(x => x.so), [13]);
  await map.suaBanDo(admin, { viec: 'xoa', id: d.id });
  assert.equal(await map.docAnh(id), null);
  // Số không dùng lại sau khi xóa, để link /diemden/số cũ không trỏ sang điểm khác
  r = await map.suaBanDo(admin, { viec: 'them', ...DIEM, ten: 'Điểm sau' });
  assert.deepEqual(r.duLieu.diem.map(x => x.so), [13, 14]);
});

test('bản đồ: toạ độ phải trong khung Bình Định, dữ liệu sai thì báo lỗi; vai trò khác bị chặn', async () => {
  const media = await tao('Trưởng ban Truyền thông');
  await assert.rejects(map.suaBanDo(media, { viec: 'them', ...DIEM, lat: 21.02, lon: 105.8 }), /cắm ghim/);
  await assert.rejects(map.suaBanDo(media, { viec: 'them', ...DIEM, lat: 'abc' }), /cắm ghim/);
  await assert.rejects(map.suaBanDo(media, { viec: 'them', ...DIEM, the: ['a', 'b', 'c', 'd'] }), /3 thẻ/);
  await assert.rejects(map.suaBanDo(media, { viec: 'them', ...DIEM, baiViet: 'javascript:alert(1)' }), /Facebook/);
  await assert.rejects(map.suaBanDo(media, { viec: 'them', ...DIEM, moTa: '' }), /mô tả/);
  await map.suaBanDo(media, { viec: 'them', ...DIEM });
  const leader = await tao('Tổ trưởng');
  await assert.rejects(map.taiAnh(leader, WEBP), status(403));
  await assert.rejects(map.suaBanDo({ ...leader, user: { ...leader.user, role: 'Quản trị viên' } }, { viec: 'them', ...DIEM }), status(403));
});
