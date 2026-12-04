// Chạy với Firestore giả lập, trong dự án demo-webdtntn-tests (không dùng dữ liệu của web thử).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const { load } = require('./helpers.cjs');

let app, db, api, guard, session, permissions, makeApi, n = 0;
// Hộp thư giả lập: 'outbox' như bản thử; 'smtp' ghi lại email thay vì gửi thật
const mail = { mode: 'outbox', sent: [], fail: false };
const run = randomUUID().slice(0, 8);
const sha = value => createHash('sha256').update(value).digest('hex');
const status = code => error => error.status === code;
const pass = () => randomBytes(12).toString('base64url');
const created = [];

before(async () => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Emulator required');
  app = initializeApp({ projectId: 'demo-webdtntn-tests' }, 'member-' + run);
  db = getFirestore(app);
  class AttendanceError extends Error { constructor(message, code = 400) { super(message); this.status = code; } }
  const admin = db.collection('admin_accounts').doc('admin-' + run), login = db.collection('web_sessions').doc('login-' + run);
  created.push(admin, login);
  await admin.set({ role: 'Quản trị viên', authVersion: 'v1' });
  await login.set({ accountId: admin.id, authVersion: 'v1', expiresAt: Timestamp.fromMillis(Date.now() + 600000) });
  session = { user: { role: 'Quản trị viên', name: 'Admin' }, accountRef: admin, sessionRef: login, authVersion: 'v1' };
  guard = load('lib/admin-guard.ts', { 'server-only': {}, './server-session': { readSession: async () => session }, './attendance-service': { AttendanceError } });
  permissions = load('lib/permissions.ts');
  makeApi = (store, passwords) => load('lib/member-accounts.ts', {
    'server-only': {}, '@/lib/admin-guard': guard, '@/lib/firebase-admin': { adminDb: () => store },
    '@/lib/passwords': passwords,
    '@/lib/permissions': permissions,
    '@/lib/member-mail': { mailMode: () => mail.mode, sendMemberMail: async (kind, to, token) => { if (mail.fail) throw Error('smtp'); mail.sent.push({ kind, to, token }); } },
    'firebase-admin/firestore': { FieldValue, Timestamp },
  });
  api = makeApi(db, load('lib/passwords.ts', { 'server-only': {} }));
});
after(async () => {
  if (!app) return;
  for (const name of ['member_accounts', 'member_login_keys', 'member_login_limits', 'member_sessions', 'member_password_links', 'member_email_links', 'member_test_outbox']) {
    await db.recursiveDelete(db.collection(name));
  }
  for (const log of (await db.collection('operation_logs').get()).docs) if (String(log.data().memberId || '').startsWith('p' + run)) await log.ref.delete();
  for (const ref of created) await ref.delete();
  await deleteApp(app);
});

async function person(extra = {}) {
  const mssv = `${run}${++n}`, id = 'p' + mssv, email = `${mssv}@example.test`;
  const ref = db.collection('users').doc(id);
  created.push(ref);
  await ref.set({ mssv, name: 'Bạn thử ' + n, accessGroup: '2', ...extra });
  return { mssv, id, email };
}
const tokenOf = async id => (await db.collection('member_test_outbox').doc(id).get()).data()?.token;
const account = async id => (await db.collection('member_accounts').doc(id).get()).data();
async function ready() {
  const p = { ...await person(), password: pass() };
  await api.createMemberAccount(session, p);
  await api.setMemberPassword(await first(p), p.password);
  return p;
}
// Đăng nhập lần đầu bằng MSSV, nhận mã để đặt mật khẩu mới
async function first(p) {
  const result = await api.loginMember(p.mssv, p.mssv);
  assert.deepEqual(Object.keys(result), ['changeToken']);
  return result.changeToken;
}
async function edit(p, changes) {
  const a = await account(p.id);
  return api.updateMemberAccount(session, { id: p.id, email: a.email, disabled: a.disabled, revision: a.revision, ...changes });
}

test('đăng nhập bằng MSSV hoặc email; sai, chưa đặt và không tồn tại trả lời như nhau', async () => {
  const p = await ready();
  for (const id of [p.mssv, ' ' + p.email.toUpperCase()]) {
    const { user } = await api.loginMember(id, p.password);
    assert.equal(user.mssv, p.mssv); assert.equal(user.group, '2'); assert.equal('permissions' in user, false);
  }
  const fresh = await person();
  await api.createMemberAccount(session, { ...fresh });
  const seen = new Set();
  for (const id of [p.mssv, fresh.mssv, 'khong-co-' + run]) await assert.rejects(api.loginMember(id, pass()), e => { seen.add(e.status + e.message); return e.status === 401; });
  assert.equal(seen.size, 1);
  for (const bad of [null, {}, [], 5]) await assert.rejects(api.loginMember(bad, bad), status(401));
});

test('không lưu mật khẩu hay mã gốc của phiên và link đã dùng; nhật ký không chứa bí mật', async () => {
  const p = await person(), password = pass();
  await api.createMemberAccount(session, p);
  await api.sendMemberLink(session, { id: p.id });
  const link = await tokenOf(p.id);
  await api.setMemberPassword(link, password);
  const { token } = await api.loginMember(p.mssv, password);
  assert.ok((await db.collection('member_sessions').doc(sha(token)).get()).exists);
  let all = '';
  for (const name of ['member_accounts', 'member_sessions', 'member_password_links', 'member_login_keys', 'member_test_outbox', 'operation_logs']) {
    all += JSON.stringify((await db.collection(name).get()).docs.map(d => [d.id, d.data()]));
  }
  for (const secret of [password, token, link]) assert.ok(!all.includes(secret));
  assert.match((await account(p.id)).passwordHash, /^scrypt:/);
  assert.ok(!JSON.stringify(await api.listMemberAccounts()).includes('scrypt:'));
});

test('20 lượt thử cùng lúc chỉ được kiểm tra tối đa 5 lượt; mật khẩu đúng cũng phải chờ', async () => {
  const p = await ready(), codes = { 401: 0, 429: 0 };
  await Promise.all(Array.from({ length: 20 }, () => api.loginMember(p.mssv, pass()).catch(e => { codes[e.status || e.message] = (codes[e.status || e.message] || 0) + 1; })));
  assert.deepEqual(Object.keys(codes), ['401', '429']); // không có lỗi 500
  assert.equal(codes[401] + codes[429], 20);
  assert.ok(codes[401] <= 5);
  // Lượt bị Firestore hủy vì tranh chấp không được kiểm tra mật khẩu, nên có thể còn lượt chưa dùng
  for (let i = codes[401]; i < 5; i++) await assert.rejects(api.loginMember(p.mssv, pass()), status(401));
  await assert.rejects(api.loginMember(p.mssv, p.password), e => e.status === 429 && e.retryAfter > 0);
  const result = [];
  for (let i = 0; i < 6; i++) await api.loginMember('ma-' + run, pass()).catch(e => result.push(e.status));
  assert.deepEqual(result, [401, 401, 401, 401, 401, 429]); // tài khoản không có thật cũng bị giới hạn như vậy
  await db.collection('member_login_limits').doc(sha('mssv:' + p.mssv)).update({ lockedUntil: Date.now() - 1 });
  assert.ok((await api.loginMember(p.mssv, p.password)).token);
});

test('không ghi nhận được lượt thử thì không kiểm tra mật khẩu', async () => {
  for (const [code, expected] of [[10, 429], [14, undefined]]) {
    let checked = 0;
    const busy = { collection: name => db.collection(name), runTransaction: async () => { throw Object.assign(Error('thử'), { code }); } };
    const limited = makeApi(busy, { hashPassword: async () => '', verifyPassword: async () => { checked++; return true; } });
    await assert.rejects(limited.loginMember('ai-do-' + run, pass()), e => e.status === expected && (code !== 10 || e.retryAfter === 5));
    assert.equal(checked, 0);
  }
});

test('link chỉ dùng một lần kể cả khi gửi cùng lúc; link hết hạn hoặc bị thay thì không dùng được', async () => {
  const p = await person();
  await api.createMemberAccount(session, p);
  await api.sendMemberLink(session, { id: p.id });
  const old = await tokenOf(p.id);
  await assert.rejects(api.setMemberPassword(old, 'ngan'), status(400));
  await assert.rejects(api.setMemberPassword(old, p.email), status(400));
  await api.sendMemberLink(session, { id: p.id });
  await assert.rejects(api.setMemberPassword(old, pass()), status(410));
  const second = await tokenOf(p.id), choices = [pass(), pass()];
  const results = await Promise.allSettled(choices.map(x => api.setMemberPassword(second, x)));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const won = results.findIndex(r => r.status === 'fulfilled');
  await assert.rejects(api.loginMember(p.mssv, choices[1 - won]), status(401));
  assert.ok((await api.loginMember(p.mssv, choices[won])).token);
  await api.sendMemberLink(session, { id: p.id });
  const third = await tokenOf(p.id);
  await db.collection('member_accounts').doc(p.id).update({ 'passwordLink.expiresAt': Date.now() - 1 });
  await assert.rejects(api.setMemberPassword(third, pass()), status(410));
});

test('quên mật khẩu: không lộ tài khoản, không gửi dồn dập, đổi xong thì phiên cũ hết hiệu lực', async () => {
  const p = await ready(), { token } = await api.loginMember(p.mssv, p.password);
  assert.equal(await api.requestPasswordLink('khong-co-' + run), undefined);
  assert.equal(await api.requestPasswordLink(p.email), undefined);
  const link = await tokenOf(p.id);
  await api.requestPasswordLink(p.mssv);
  assert.equal(await tokenOf(p.id), link);
  assert.ok(await api.readMember(token)); // chỉ yêu cầu link thì chưa làm mất phiên
  await api.setMemberPassword(link, pass());
  assert.equal(await api.readMember(token), null);
  await assert.rejects(api.loginMember(p.mssv, p.password), status(401));
});

test('khóa hay đổi email đều kết thúc phiên cũ; chỉ báo bị khóa khi mật khẩu đúng', async () => {
  const p = await ready();
  for (const change of [{ email: 'moi-' + p.email }, { disabled: true }]) {
    const { token } = await api.loginMember(p.mssv, p.password);
    await edit(p, change);
    assert.equal(await api.readMember(token), null);
  }
  await assert.rejects(api.loginMember(p.mssv, p.password), status(403));
  await assert.rejects(api.loginMember(p.mssv, pass()), status(401));
  await assert.rejects(api.loginMember(p.email, p.password), status(401)); // email cũ
  await assert.rejects(api.sendMemberLink(session, { id: p.id }), status(409));
  await edit(p, { disabled: false });
  assert.ok((await api.loginMember('moi-' + p.email, p.password)).token);
  await api.sendMemberLink(session, { id: p.id });
  const link = await tokenOf(p.id);
  await edit(p, { email: 'moi2-' + p.email });
  await assert.rejects(api.setMemberPassword(link, pass()), status(410)); // link đã gửi tới email cũ
});

test('phiên hết hạn, hồ sơ bị lưu trữ, đăng xuất một máy và mọi máy', async () => {
  const p = await ready(), login = async () => (await api.loginMember(p.mssv, p.password)).token;
  const a = await login(), b = await login(), c = await login();
  await db.collection('member_sessions').doc(sha(a)).update({ expiresAt: Timestamp.fromMillis(Date.now() - 1) });
  assert.equal(await api.readMember(a), null);
  await api.logoutMember(b, false);
  assert.equal(await api.readMember(b), null);
  assert.ok(await api.readMember(c));
  await assert.rejects(api.logoutMember(b, true), status(401));
  const d = await login();
  await api.logoutMember(c, true);
  assert.equal(await api.readMember(d), null);
  const e = await login();
  await db.collection('users').doc(p.id).update({ archived: true });
  assert.equal(await api.readMember(e), null);
  for (const bad of [null, '', '../x', 'a'.repeat(43), {}]) assert.equal(await api.readMember(bad), null);
});

test('mỗi phiên chỉ trả về đúng thành viên của mình', async () => {
  const a = await ready(), b = await ready();
  const x = await api.loginMember(a.mssv, a.password), y = await api.loginMember(b.mssv, b.password);
  assert.equal((await api.readMember(x.token)).user.mssv, a.mssv);
  assert.equal((await api.readMember(y.token)).user.mssv, b.mssv);
});

test('không trùng thành viên hay email, kể cả khi tạo cùng lúc; không ghi đè bản vừa sửa', async () => {
  const a = await person(), b = await person(), c = await person(), shared = `chung-${run}@example.test`;
  const twice = await Promise.allSettled(['x', 'y'].map(i => api.createMemberAccount(session, { ...a, email: i + a.email })));
  assert.equal(twice.filter(r => r.status === 'fulfilled').length, 1);
  const same = await Promise.allSettled([b, c].map(p => api.createMemberAccount(session, { ...p, email: shared })));
  assert.equal(same.filter(r => r.status === 'fulfilled').length, 1);
  const d = await ready();
  await assert.rejects(edit(d, { email: shared }), status(409));
  const old = (await account(d.id)).revision;
  await edit(d, { email: 'khac-' + d.email });
  await assert.rejects(edit(d, { disabled: true, revision: old }), status(409));
  await assert.rejects(api.createMemberAccount(session, { mssv: 'khongco' + run, email: 'x@example.test' }), status(404));
  const dup = await person(), other = db.collection('users').doc('khac-' + dup.id);
  created.push(other);
  await other.set({ mssv: dup.mssv, name: 'Hồ sơ trùng' });
  await assert.rejects(api.createMemberAccount(session, { ...dup }), status(409));
});

test('tài khoản thành viên không có quyền: quyền hay vai trò gửi lên đều bị bỏ qua', async () => {
  const extra = { permissions: ['Thủ quỹ'], role: 'Quản trị viên', isAdmin: true }, p = { ...await person(), password: pass() };
  await api.createMemberAccount(session, { ...p, ...extra });
  await api.setMemberPassword(await first(p), p.password);
  await edit(p, { ...extra, email: 'doi-' + p.email });
  const data = await account(p.id), { user } = await api.loginMember(p.mssv, p.password);
  for (const name of Object.keys(extra)) { assert.equal(name in data, false); assert.equal(name in user, false); }
  // Dữ liệu cũ của bản thử trước còn quyền thì cũng không trả về
  await db.collection('member_accounts').doc(p.id).update(extra);
  const { token } = await api.loginMember(p.mssv, p.password);
  assert.deepEqual(Object.keys((await api.readMember(token)).user).sort(), ['group', 'mssv', 'name']);
});

test('phiên thường hết hạn sau 12 giờ; chọn duy trì đăng nhập thì sau 30 ngày', async () => {
  const p = await ready(), hour = 60 * 60 * 1000;
  for (const [value, hours] of [[undefined, 12], [false, 12], ['true', 12], [1, 12], [true, 720]]) {
    const { token, expiresAt, remember } = await api.loginMember(p.mssv, p.password, value);
    const saved = (await db.collection('member_sessions').doc(sha(token)).get()).data();
    assert.equal(remember, value === true);
    assert.equal(saved.expiresAt.toMillis(), expiresAt);
    assert.ok(Math.abs(expiresAt - Date.now() - hours * hour) < 60000);
    assert.equal((await api.startPasswordChange(token, p.password)).remember, value === true);
  }
  const { token } = await api.loginMember(p.mssv, p.password, true);
  await api.resetMemberPassword(session, { id: p.id });
  assert.equal(await api.readMember(token), null); // phiên 30 ngày vẫn bị chặn ngay khi đặt lại
});

test('chỉ quản trị viên còn quyền mới sửa được; tài khoản thành viên tách khỏi tài khoản quản trị', async () => {
  const p = await ready(), another = await person(), original = session;
  try {
    session = null;
    await assert.rejects(guard.requireAdmin(), status(401));
    session = { ...original, user: { role: 'Tổ trưởng' } };
    await assert.rejects(guard.requireAdmin(), status(403));
  } finally { session = original; }
  await session.accountRef.update({ role: 'Tổ trưởng' }); // vừa mất quyền giữa chừng
  try {
    await assert.rejects(edit(p, { disabled: true }), status(401));
    await assert.rejects(api.sendMemberLink(session, { id: p.id }), status(401));
    await assert.rejects(api.resetMemberPassword(session, { id: p.id }), status(401));
    await assert.rejects(api.createMissingAccounts(session), status(401));
    await assert.rejects(api.createMemberAccount(session, { ...another }), status(401));
  } finally { await session.accountRef.update({ role: 'Quản trị viên' }); }
  assert.equal((await account(p.id)).disabled, false);
  const { token } = await api.loginMember(p.mssv, p.password);
  assert.equal(token.split('.').length, 1); // không phải JWT của trang quản trị
  assert.equal((await db.collection('admin_accounts').doc(p.id).get()).exists, false);
  assert.equal((await db.collection('web_sessions').doc(sha(token)).get()).exists, false);
});

test('lần đầu: MSSV chỉ để đặt mật khẩu mới, không mở phiên; đổi xong thì MSSV hết dùng được', async () => {
  const p = await person();
  await api.createMemberAccount(session, { mssv: p.mssv }); // không cần email
  const old = await first(p), token = await first(p);
  assert.equal((await db.collection('member_sessions').get()).docs.filter(d => d.data().accountId === p.id).length, 0);
  assert.equal(await api.readMember(token), null); // mã đặt mật khẩu không phải phiên
  assert.equal(await tokenOf(p.id), undefined);
  await assert.rejects(api.setMemberPassword(old, pass()), status(410)); // lượt cũ bị thay
  await assert.rejects(api.setMemberPassword(token, ' ' + p.mssv.toUpperCase() + ' '), status(400));
  const password = pass();
  await api.setMemberPassword(token, password);
  await assert.rejects(api.loginMember(p.mssv, p.mssv), status(401));
  assert.ok((await api.loginMember(p.mssv, password)).token);
  assert.equal(await api.requestPasswordLink(p.mssv), undefined); // không có email thì không tạo link
  assert.equal(await tokenOf(p.id), undefined);
  await assert.rejects(api.sendMemberLink(session, { id: p.id }), status(409));
});

test('lần đầu cũng bị giới hạn số lần thử, và không vào được nếu bị khóa hay lượt đặt đã hết hạn', async () => {
  const p = await person();
  await api.createMemberAccount(session, p);
  const token = await first(p);
  await db.collection('member_accounts').doc(p.id).update({ 'passwordLink.expiresAt': Date.now() - 1 });
  await assert.rejects(api.setMemberPassword(token, pass()), status(410));
  const before = await first(p);
  await edit(p, { disabled: true });
  await assert.rejects(api.setMemberPassword(before, pass()), status(410));
  await assert.rejects(api.loginMember(p.mssv, p.mssv), status(403));
  await db.collection('member_login_limits').doc(sha('mssv:' + p.mssv)).delete();
  for (let i = 0; i < 5; i++) await assert.rejects(api.loginMember(p.mssv, pass()), status(401));
  await assert.rejects(api.loginMember(p.mssv, p.mssv), status(429));
});

test('đặt lại: chặn ngay người đang chiếm tài khoản và đưa mật khẩu về MSSV', async () => {
  const p = await ready();
  const { token } = await api.loginMember(p.mssv, p.password);
  const { changeToken } = await api.startPasswordChange(token, p.password);
  await api.resetMemberPassword(session, { id: p.id });
  assert.equal(await api.readMember(token), null);
  await assert.rejects(api.setMemberPassword(changeToken, pass()), status(410)); // lượt đổi đang dở cũng bị hủy
  await assert.rejects(api.loginMember(p.mssv, p.password), status(401));
  assert.equal((await account(p.id)).passwordHash, undefined);
  const password = pass();
  await api.setMemberPassword(await first(p), password);
  assert.ok((await api.loginMember(p.mssv, password)).token);
  await assert.rejects(api.resetMemberPassword(session, { id: 'khong-co-' + run }), status(404));
  await assert.rejects(api.resetMemberPassword(session, { id: '../x' }), status(400));
});

test('tự đổi mật khẩu cần phiên và mật khẩu hiện tại, có giới hạn số lần thử', async () => {
  const p = await ready(), { token } = await api.loginMember(p.mssv, p.password), password = pass();
  await assert.rejects(api.startPasswordChange('a'.repeat(43), p.password), status(401));
  for (const bad of [null, {}, '', pass()]) await assert.rejects(api.startPasswordChange(token, bad), status(400));
  const { changeToken } = await api.startPasswordChange(token, p.password);
  assert.ok(await api.readMember(token)); // chưa lưu mật khẩu mới thì vẫn đăng nhập
  await api.setMemberPassword(changeToken, password);
  assert.equal(await api.readMember(token), null);
  const again = await api.loginMember(p.mssv, password);
  for (let i = 0; i < 5; i++) await assert.rejects(api.startPasswordChange(again.token, pass()), status(400));
  await assert.rejects(api.startPasswordChange(again.token, password), status(429));
});

test('tạo cho tất cả: không trùng khi bấm cùng lúc, bỏ qua mã trùng và hồ sơ lưu trữ, giữ tài khoản cũ', async () => {
  const kept = await ready(), dup = await person(), twin = db.collection('users').doc('sinh-doi-' + dup.id);
  created.push(twin);
  await twin.set({ mssv: dup.mssv, name: 'Hồ sơ trùng' });
  const gone = await person({ archived: true }), many = [];
  for (let i = 0; i < 120; i++) many.push(await person());
  const results = await Promise.all([api.createMissingAccounts(session), api.createMissingAccounts(session)]);
  assert.ok(results[0].created + results[1].created >= 120);
  const total = (await db.collection('member_accounts').get()).size;
  assert.equal((await api.createMissingAccounts(session)).created, 0);
  assert.equal((await db.collection('member_accounts').get()).size, total);
  for (const p of [many[0], many[119]]) assert.ok(await first(p));
  for (const id of [dup.id, twin.id, gone.id]) assert.equal(await account(id), undefined);
  assert.ok((await api.loginMember(kept.mssv, kept.password)).token);
  const logs = (await db.collection('operation_logs').where('action', '==', 'member-account.create-many').get()).docs;
  assert.equal(logs.reduce((sum, log) => sum + log.data().memberIds.length, 0), results[0].created + results[1].created);
  created.push(...logs.map(log => log.ref));
});

test('API chỉ mở trong bản thử, cho máy chủ có khóa đúng', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'member-key-')), key = randomBytes(32).toString('hex');
  const good = {
    NODE_ENV: 'development', NEXT_PUBLIC_TEST_MODE: 'true', NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'demo-webdtntn',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8185', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  };
  const allowed = (headers, env = good) => load('lib/member-trial.ts', { 'server-only': {}, 'node:os': { tmpdir: () => dir } }, { process: { env } })
    .memberServiceAllowed({ headers: new Headers({ host: 'localhost:3001', authorization: 'Bearer ' + key, ...headers }) });
  try {
    assert.equal(allowed({}), false); // chưa có khóa
    fs.writeFileSync(path.join(dir, 'qnu-member-service-demo.key'), key);
    assert.equal(allowed({}), true);
    for (const bad of [{ authorization: '' }, { authorization: 'Bearer sai' }, { host: '192.168.1.5:3001' }, { host: 'dtntnqnu.vercel.app' }, { origin: 'http://localhost:3001' }]) {
      assert.equal(allowed(bad), false);
    }
    for (const [name, value] of [['NODE_ENV', 'production'], ['NEXT_PUBLIC_TEST_MODE', 'false'], ['NEXT_PUBLIC_FIREBASE_PROJECT_ID', 'web-that'],
      ['FIRESTORE_EMULATOR_HOST', undefined], ['FIREBASE_AUTH_EMULATOR_HOST', undefined]]) {
      assert.equal(allowed({}, { ...good, [name]: value }), false, name);
    }
  } finally { fs.rmSync(dir, { recursive: true }); }
});

const emailTokenOf = async id => (await db.collection('member_test_outbox').doc('email-' + id).get()).data()?.token;

test('thành viên tự thêm email: cần mật khẩu, xác nhận qua link rồi mới dùng để đăng nhập và lấy lại mật khẩu', async () => {
  const p = await ready(), { token } = await api.loginMember(p.mssv, p.password);
  const moi = `moi-${run}-${n}@example.test`;
  await assert.rejects(api.requestEmailChange(token, moi, pass()), status(400));
  await assert.rejects(api.requestEmailChange(token, 'khong-phai-email', p.password), status(400));
  await assert.rejects(api.requestEmailChange('x'.repeat(43), moi, p.password), status(401));
  assert.deepEqual(await api.requestEmailChange(token, moi.toUpperCase(), p.password), { pendingEmail: moi });
  // Chưa xác nhận: email cũ vẫn là email của tài khoản, email mới chưa đăng nhập được
  const truoc = await api.readMember(token);
  assert.equal(truoc.email, p.email); assert.equal(truoc.pendingEmail, moi);
  await assert.rejects(api.loginMember(moi, p.password), status(401));
  await assert.rejects(api.requestEmailChange(token, moi, p.password), status(429));
  const link = await emailTokenOf(p.id);
  assert.deepEqual(await api.confirmEmail(link), { email: moi });
  await assert.rejects(api.confirmEmail(link), status(410));
  const sau = await api.readMember(token); // không bị đăng xuất
  assert.equal(sau.email, moi); assert.equal(sau.pendingEmail, '');
  assert.equal((await api.loginMember(moi, p.password)).user.mssv, p.mssv);
  await assert.rejects(api.loginMember(p.email, p.password), status(401)); // email cũ không còn dùng
  assert.ok(!(await db.collection('member_login_keys').doc(sha('email:' + p.email)).get()).exists);
  assert.ok(!JSON.stringify((await db.collection('member_email_links').get()).docs.map(d => d.data())).includes(link));
});

test('không nhận email của tài khoản khác; link xác nhận cũ hết hiệu lực khi xin link mới hoặc quản trị đổi email', async () => {
  const a = await ready(), b = await ready(), { token } = await api.loginMember(b.mssv, b.password);
  await assert.rejects(api.requestEmailChange(token, a.email, b.password), status(409));
  const moi = `doi-${run}-${n}@example.test`;
  await api.requestEmailChange(token, moi, b.password);
  const link = await emailTokenOf(b.id);
  await edit(b, { email: `qt-${run}-${n}@example.test` });
  await assert.rejects(api.confirmEmail(link), status(410));
  await assert.rejects(api.confirmEmail('khong-hop-le'), status(410));
});

test('bản thật: link quên mật khẩu và link xác nhận gửi qua email, không lưu mã gốc; chưa cài hộp thư thì báo rõ', async () => {
  const p = await ready();
  mail.mode = 'smtp'; mail.sent = [];
  try {
    await api.requestPasswordLink(p.mssv);
    assert.equal(mail.sent.length, 1);
    assert.equal(mail.sent[0].kind, 'password'); assert.equal(mail.sent[0].to, p.email);
    assert.equal(await tokenOf(p.id), undefined);
    const moi = 'mk-' + pass();
    await api.setMemberPassword(mail.sent[0].token, moi);
    const { token } = await api.loginMember(p.mssv, moi);
    await api.requestEmailChange(token, `smtp-${run}-${n}@example.test`, moi);
    assert.equal(mail.sent[1].kind, 'email');
    assert.equal(await emailTokenOf(p.id), undefined);
    await api.confirmEmail(mail.sent[1].token);
    mail.fail = true;
    await assert.rejects(api.sendMemberLink(session, { id: p.id }), status(502));
    await api.requestPasswordLink(p.mssv); // quên mật khẩu không báo lỗi gửi
    mail.fail = false; mail.mode = 'off';
    await assert.rejects(api.sendMemberLink(session, { id: p.id }), status(503));
    await assert.rejects(api.requestEmailChange(token, `off-${run}@example.test`, moi), status(503));
  } finally { mail.mode = 'outbox'; mail.fail = false; }
});
