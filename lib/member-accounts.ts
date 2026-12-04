import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { FieldValue, Timestamp, type DocumentData, type Transaction } from "firebase-admin/firestore";
import { verifyAdmin, type requireAdmin } from "@/lib/admin-guard";
import { adminDb } from "@/lib/firebase-admin";
import { hashPassword, verifyPassword } from "@/lib/passwords";
import { groupNumber } from "@/lib/permissions";
import { mailMode, sendMemberMail } from "@/lib/member-mail";

/*
 * member_accounts/{mã hồ sơ users}: mỗi hồ sơ có tối đa một tài khoản; hồ sơ users vẫn là nơi giữ tên, tổ.
 * member_login_keys/{sha256 của MSSV hoặc email}: bảo đảm MSSV và email không trùng.
 * member_sessions, member_password_links, member_email_links: khóa là sha256 của mã ngẫu nhiên, không lưu mã gốc.
 * Thành viên tự thêm email: gửi link xác nhận về email mới, bấm link rồi email mới được dùng để lấy lại mật khẩu.
 * Chưa có passwordHash: mật khẩu tạm là MSSV, chỉ dùng để đặt mật khẩu mới chứ không mở phiên.
 * Tài khoản thành viên không có quyền quản lý nào; quyền chỉ nằm trong admin_accounts.
 * Mọi thay đổi về email, khóa tài khoản hay mật khẩu đều đổi authVersion, nên phiên cũ hết hiệu lực.
 */
const SESSION_MS = 12 * 60 * 60 * 1000;
const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
const LINK_MS = 30 * 60 * 1000;
const CHANGE_MS = 10 * 60 * 1000;
const CREATE_CHUNK = 25;
const LINK_EVERY_MS = 60 * 1000;
const EMAIL_EVERY_MS = 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 30 * 1000;
const BUSY_MS = 5 * 1000;
const MAX_ATTEMPTS = 5;
const MIN_PASSWORD = 10;
const MAX_PASSWORD = 128;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const MSSV = /^[A-Za-z0-9_-]{4,24}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class MemberError extends Error {
  constructor(message: string, public status = 400, public retryAfter = 0) { super(message); }
}

type AdminSession = Awaited<ReturnType<typeof requireAdmin>>;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");
const normalize = (value: unknown) => typeof value === "string" ? value.normalize("NFKC").trim().toLowerCase() : "";
const loginKey = (value: string) => sha256((value.includes("@") ? "email:" : "mssv:") + value);
const memberMssv = (id: string, data: DocumentData) => String(data.mssv || data.studentId || data.msv || id).trim();
const memberGroup = (data: DocumentData) => groupNumber(data.accessGroup || data.to_id || data.to || data.group) || "";

const refs = () => {
  const db = adminDb();
  return {
    db,
    account: (id: string) => db.collection("member_accounts").doc(id),
    member: (id: string) => db.collection("users").doc(id),
    key: (value: string) => db.collection("member_login_keys").doc(loginKey(value)),
    limit: (value: string) => db.collection("member_login_limits").doc(loginKey(value)),
    session: (token: string) => db.collection("member_sessions").doc(sha256(token)),
    link: (id: string) => db.collection("member_password_links").doc(id),
    emailLink: (id: string) => db.collection("member_email_links").doc(id),
    outbox: (id: string) => db.collection("member_test_outbox").doc(id),
    log: () => db.collection("operation_logs").doc(),
  };
};

// Tài khoản không tồn tại vẫn tốn công kiểm tra như tài khoản thật, để không dò được qua thời gian trả lời.
let decoy: Promise<string> | undefined;
const decoyHash = () => (decoy ||= hashPassword(randomUUID()));

/** Ghi nhận lượt thử trước khi kiểm tra mật khẩu, nên gửi nhiều yêu cầu cùng lúc cũng không vượt giới hạn. */
async function reserveAttempt(identifier: string) {
  const r = refs(), ref = r.limit(identifier);
  const wait = await r.db.runTransaction(async (tx) => {
    const now = Date.now(), old = (await tx.get(ref)).data();
    if (old?.lockedUntil > now) return old!.lockedUntil - now;
    const fresh = !old || old.lockedUntil || now - old.startedAt >= WINDOW_MS;
    const count = fresh ? 1 : old.count + 1;
    tx.set(ref, {
      count, startedAt: fresh ? now : old.startedAt, lockedUntil: count >= MAX_ATTEMPTS ? now + LOCK_MS : 0,
      expiresAt: Timestamp.fromMillis(now + WINDOW_MS),
    });
    return 0;
  }).catch((error) => {
    // Quá nhiều lượt cùng lúc (Firestore ABORTED): chưa ghi nhận được thì không kiểm tra mật khẩu
    if (error?.code === 10) return BUSY_MS;
    throw error;
  });
  if (wait) throw new MemberError("Bạn đã thử nhiều lần. Hãy chờ rồi thử lại.", 429, Math.ceil(wait / 1000));
}

function publicUser(id: string, member: DocumentData) {
  return {
    mssv: memberMssv(id, member), name: String(member.fullName || member.name || member.hoTen || ""),
    group: memberGroup(member),
  };
}

export async function loginMember(identifierInput: unknown, password: unknown, rememberInput?: unknown) {
  const identifier = normalize(identifierInput);
  if (!identifier || identifier.length > 254 || typeof password !== "string" || !password || password.length > MAX_PASSWORD) {
    throw new MemberError("Thông tin đăng nhập chưa đúng.", 401);
  }
  await reserveAttempt(identifier);
  const r = refs();
  const accountId = (await r.key(identifier).get()).data()?.accountId;
  const found = typeof accountId === "string" ? (await r.account(accountId).get()).data() : undefined;
  const hashed = await verifyPassword(password, found?.passwordHash || await decoyHash());
  const correct = found && (found.passwordHash ? hashed : normalize(password) === found.mssvKey);
  if (!correct) throw new MemberError("Thông tin đăng nhập chưa đúng.", 401);

  const remember = rememberInput === true, token = newToken(), expiresAt = Date.now() + (remember ? REMEMBER_MS : SESSION_MS);
  return r.db.runTransaction(async (tx) => {
    const [account, member, key] = await Promise.all([tx.get(r.account(accountId)), tx.get(r.member(accountId)), tx.get(r.key(identifier))]);
    const data = account.data(), profile = member.data();
    // Tài khoản có thể vừa bị sửa trong lúc kiểm tra mật khẩu
    if (!data || data.passwordHash !== found.passwordHash || data.authVersion !== found.authVersion || key.data()?.accountId !== accountId) {
      throw new MemberError("Thông tin đăng nhập chưa đúng.", 401);
    }
    if (data.disabled === true || !profile || profile.archived) throw new MemberError("Tài khoản đang bị khóa. Bạn liên hệ Ban Chấp hành để được hỗ trợ.", 403);
    tx.delete(r.limit(identifier));
    if (!data.passwordHash) {
      const link = writeLink(tx, accountId, data, false);
      tx.update(account.ref, { passwordLink: link.saved });
      return { changeToken: link.token };
    }
    tx.create(r.session(token), { accountId, authVersion: data.authVersion, remember, expiresAt: Timestamp.fromMillis(expiresAt) });
    return { token, expiresAt, remember, user: publicUser(accountId, profile) };
  });
}

/** Đang đăng nhập và nhập đúng mật khẩu hiện tại thì được đặt mật khẩu mới. */
export async function startPasswordChange(token: unknown, password: unknown) {
  const current = await readMember(token);
  if (!current) throw new MemberError("Phiên đăng nhập đã hết hạn.", 401);
  if (typeof password !== "string" || !password || password.length > MAX_PASSWORD) throw new MemberError("Mật khẩu hiện tại chưa đúng.");
  const r = refs(), found = (await r.account(current.accountId).get()).data();
  if (!found) throw new MemberError("Phiên đăng nhập đã hết hạn.", 401);
  await reserveAttempt(found.mssvKey);
  if (!await verifyPassword(password, found.passwordHash)) throw new MemberError("Mật khẩu hiện tại chưa đúng.");
  return r.db.runTransaction(async (tx) => {
    const [login, account] = await Promise.all([tx.get(r.session(token as string)), tx.get(r.account(current.accountId))]);
    const data = account.data();
    if (!login.exists || !data || data.disabled === true || data.authVersion !== found.authVersion || login.data()?.authVersion !== data.authVersion) {
      throw new MemberError("Phiên đăng nhập đã hết hạn.", 401);
    }
    const link = writeLink(tx, current.accountId, data, false);
    tx.update(account.ref, { passwordLink: link.saved });
    tx.delete(r.limit(data.mssvKey));
    return { changeToken: link.token, remember: login.data()?.remember === true };
  });
}

/** Kiểm tra lại phiên, tài khoản và hồ sơ ở mỗi yêu cầu. */
export async function readMember(token: unknown) {
  if (typeof token !== "string" || !TOKEN.test(token)) return null;
  const r = refs(), session = (await r.session(token).get()).data();
  if (!session || typeof session.accountId !== "string" || session.expiresAt.toMillis() <= Date.now()) return null;
  const [account, member] = await Promise.all([r.account(session.accountId).get(), r.member(session.accountId).get()]);
  const data = account.data(), profile = member.data();
  if (!data || data.disabled === true || data.authVersion !== session.authVersion || !profile || profile.archived) return null;
  const pending = data.emailLink && data.emailLink.expiresAt > Date.now() ? String(data.emailLink.email) : "";
  return { accountId: session.accountId as string, user: publicUser(session.accountId, profile), email: String(data.email || ""), pendingEmail: pending };
}

export async function logoutMember(token: unknown, everywhere: boolean) {
  if (typeof token !== "string" || !TOKEN.test(token)) return;
  const r = refs();
  if (!everywhere) { await r.session(token).delete(); return; }
  const current = await readMember(token);
  if (!current) throw new MemberError("Phiên đăng nhập đã hết hạn.", 401);
  await r.db.runTransaction(async (tx) => {
    const [session, account] = await Promise.all([tx.get(r.session(token)), tx.get(r.account(current.accountId))]);
    if (!session.exists || session.data()?.authVersion !== account.data()?.authVersion) throw new MemberError("Phiên đăng nhập đã hết hạn.", 401);
    tx.update(account.ref, { authVersion: randomUUID() });
    tx.delete(session.ref);
  });
}

/**
 * Mã mới thay mã cũ. byEmail: bản thử để link vào hộp thư giả; bản thật không lưu mã gốc,
 * người gọi gửi email sau khi lưu xong. Không gửi email thì mã chỉ trả về cho người vừa nhập đúng mật khẩu.
 */
function writeLink(tx: Transaction, id: string, account: DocumentData, byEmail: boolean) {
  const r = refs(), token = newToken(), linkId = sha256(token), now = Date.now(), expiresAt = now + (byEmail ? LINK_MS : CHANGE_MS);
  if (account.passwordLink?.id) tx.delete(r.link(account.passwordLink.id));
  tx.create(r.link(linkId), { accountId: id, expiresAt: Timestamp.fromMillis(expiresAt) });
  if (byEmail && mailMode() === "outbox") tx.set(r.outbox(id), { email: account.email, token, expiresAt, kind: "password" });
  else tx.delete(r.outbox(id));
  return { token, saved: { id: linkId, createdAt: now, expiresAt } };
}

/** Luôn kết thúc bình thường, để không cho biết tài khoản có tồn tại hay không. */
export async function requestPasswordLink(identifierInput: unknown) {
  const identifier = normalize(identifierInput);
  if (!identifier || identifier.length > 254) return;
  const r = refs(), mode = mailMode();
  if (mode === "off") return;
  const mail = await r.db.runTransaction(async (tx) => {
    const accountId = (await tx.get(r.key(identifier))).data()?.accountId;
    if (typeof accountId !== "string") return null;
    const [account, member] = await Promise.all([tx.get(r.account(accountId)), tx.get(r.member(accountId))]);
    const data = account.data();
    if (!data || !data.email || data.disabled === true || !member.exists || member.data()?.archived) return null;
    if (data.passwordLink && Date.now() - data.passwordLink.createdAt < LINK_EVERY_MS) return null;
    const link = writeLink(tx, accountId, data, true);
    tx.update(account.ref, { passwordLink: link.saved });
    return { to: String(data.email), token: link.token, name: publicUser(accountId, member.data()!).name };
  });
  if (mail && mode === "smtp") {
    // Không báo lỗi cho người yêu cầu, để không lộ tài khoản nào có email
    await sendMemberMail("password", mail.to, mail.token, mail.name).catch((error) => console.error("Member mail failed:", error instanceof Error ? error.name : "unknown"));
  }
}

const expiredLink = () => new MemberError("Lượt đặt mật khẩu này đã hết hạn hoặc đã được dùng. Bạn hãy đăng nhập lại hoặc yêu cầu link mới.", 410);

export async function setMemberPassword(token: unknown, password: unknown) {
  if (typeof token !== "string" || !TOKEN.test(token)) throw expiredLink();
  if (typeof password !== "string" || password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
    throw new MemberError(`Mật khẩu cần từ ${MIN_PASSWORD} đến ${MAX_PASSWORD} ký tự.`);
  }
  const r = refs(), linkId = sha256(token);
  async function check(read: (ref: FirebaseFirestore.DocumentReference) => Promise<FirebaseFirestore.DocumentSnapshot>) {
    const accountId = (await read(r.link(linkId))).data()?.accountId;
    if (typeof accountId !== "string") throw expiredLink();
    const [account, member] = await Promise.all([read(r.account(accountId)), read(r.member(accountId))]);
    const data = account.data();
    if (!data || data.disabled === true || !member.exists || member.data()?.archived || data.passwordLink?.id !== linkId || data.passwordLink.expiresAt <= Date.now()) throw expiredLink();
    return { accountId, data, mssv: memberMssv(accountId, member.data()!) };
  }
  // Kiểm tra link trước khi băm mật khẩu, rồi kiểm tra lại lúc lưu
  const before = await check((ref) => ref.get());
  if ([before.data.email, before.mssv.toLowerCase()].includes(password.trim().toLowerCase())) throw new MemberError("Không dùng mã sinh viên hoặc email làm mật khẩu.");
  const passwordHash = await hashPassword(password);
  await r.db.runTransaction(async (tx) => {
    const { accountId, data } = await check((ref) => tx.get(ref));
    tx.update(r.account(accountId), { passwordHash, authVersion: randomUUID(), passwordLink: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() });
    tx.delete(r.link(linkId));
    tx.delete(r.outbox(accountId));
    tx.delete(r.limit(data.mssvKey));
    tx.delete(r.limit(data.email));
    tx.create(r.log(), { action: "member-account.password", actorId: accountId, actorName: "Thành viên", memberId: accountId, timestamp: FieldValue.serverTimestamp() });
  });
}

// ---- Thành viên tự thêm hoặc đổi email ----

/** Đang đăng nhập và nhập đúng mật khẩu thì được gửi link xác nhận về email mới. Email cũ vẫn dùng đến khi xác nhận. */
export async function requestEmailChange(token: unknown, emailInput: unknown, password: unknown) {
  const current = await readMember(token);
  if (!current) throw new MemberError("Phiên đăng nhập đã hết hạn.", 401);
  const email = normalize(emailInput);
  if (!EMAIL.test(email) || email.length > 254) throw new MemberError("Email chưa đúng.");
  if (typeof password !== "string" || !password || password.length > MAX_PASSWORD) throw new MemberError("Mật khẩu hiện tại chưa đúng.");
  const mode = mailMode();
  if (mode === "off") throw new MemberError("Web chưa gửi được email. Bạn liên hệ Ban Chấp hành nhé.", 503);
  const r = refs(), id = current.accountId, found = (await r.account(id).get()).data();
  if (!found) throw new MemberError("Phiên đăng nhập đã hết hạn.", 401);
  await reserveAttempt(found.mssvKey);
  if (!await verifyPassword(password, found.passwordHash)) throw new MemberError("Mật khẩu hiện tại chưa đúng.");
  if (email === found.email) throw new MemberError("Đây đã là email của tài khoản.");
  const linkToken = newToken(), linkId = sha256(linkToken);
  await r.db.runTransaction(async (tx) => {
    const [login, account, byEmail] = await Promise.all([tx.get(r.session(token as string)), tx.get(r.account(id)), tx.get(r.key(email))]);
    const data = account.data(), now = Date.now(), expiresAt = now + LINK_MS;
    if (!login.exists || !data || data.disabled === true || data.authVersion !== found.authVersion || login.data()?.authVersion !== data.authVersion) {
      throw new MemberError("Phiên đăng nhập đã hết hạn.", 401);
    }
    if (byEmail.exists && byEmail.data()?.accountId !== id) throw new MemberError("Email này đã được tài khoản khác dùng.", 409);
    if (data.emailLink && now - data.emailLink.createdAt < EMAIL_EVERY_MS) throw new MemberError("Bạn vừa gửi yêu cầu. Chờ một phút rồi thử lại nhé.", 429, 60);
    if (data.emailLink?.id) tx.delete(r.emailLink(data.emailLink.id));
    tx.create(r.emailLink(linkId), { accountId: id, email, expiresAt: Timestamp.fromMillis(expiresAt) });
    tx.update(account.ref, { emailLink: { id: linkId, email, createdAt: now, expiresAt } });
    tx.delete(r.limit(data.mssvKey));
    if (mode === "outbox") tx.set(r.outbox("email-" + id), { email, token: linkToken, expiresAt, kind: "email" });
  });
  if (mode === "smtp") {
    try { await sendMemberMail("email", email, linkToken, current.user.name); }
    catch { throw new MemberError("Chưa gửi được email. Bạn kiểm tra lại địa chỉ hoặc thử lại sau.", 502); }
  }
  return { pendingEmail: email };
}

const expiredEmailLink = () => new MemberError("Link xác nhận đã hết hạn hoặc đã được dùng. Bạn đăng nhập rồi thêm email lại nhé.", 410);

/** Bấm link trong email: email mới thành email của tài khoản. Không đăng xuất các thiết bị đang dùng. */
export async function confirmEmail(token: unknown) {
  if (typeof token !== "string" || !TOKEN.test(token)) throw expiredEmailLink();
  const r = refs(), linkId = sha256(token);
  return r.db.runTransaction(async (tx) => {
    const link = (await tx.get(r.emailLink(linkId))).data();
    if (!link || typeof link.accountId !== "string" || typeof link.email !== "string") throw expiredEmailLink();
    const id = link.accountId, email = link.email;
    const [account, member, byEmail] = await Promise.all([tx.get(r.account(id)), tx.get(r.member(id)), tx.get(r.key(email))]);
    const data = account.data();
    if (!data || data.disabled === true || !member.exists || member.data()?.archived || data.emailLink?.id !== linkId || data.emailLink.expiresAt <= Date.now()) throw expiredEmailLink();
    if (byEmail.exists && byEmail.data()?.accountId !== id) throw new MemberError("Email này đã được tài khoản khác dùng.", 409);
    if (data.email && data.email !== email) tx.delete(r.key(data.email));
    tx.set(r.key(email), { accountId: id });
    // Link đặt mật khẩu đã gửi về email cũ không dùng được nữa
    if (data.passwordLink) { tx.delete(r.link(data.passwordLink.id)); tx.delete(r.outbox(id)); }
    tx.update(account.ref, {
      email, emailLink: FieldValue.delete(), revision: (Number(data.revision) || 0) + 1, updatedAt: FieldValue.serverTimestamp(),
      ...(data.passwordLink ? { passwordLink: FieldValue.delete() } : {}),
    });
    tx.delete(r.emailLink(linkId));
    tx.delete(r.outbox("email-" + id));
    tx.create(r.log(), { action: "member-account.email", actorId: id, actorName: "Thành viên", memberId: id, timestamp: FieldValue.serverTimestamp() });
    return { email };
  });
}

// ---- Phần dành cho quản trị viên ----

export async function listMemberAccounts() {
  const r = refs();
  const [accounts, outbox] = await Promise.all([r.db.collection("member_accounts").get(), r.db.collection("member_test_outbox").get()]);
  const members = accounts.empty ? [] : await r.db.getAll(...accounts.docs.map((doc) => r.member(doc.id)));
  return {
    accounts: accounts.docs.map((doc, index) => {
      const data = doc.data(), member = members[index].data() || {};
      return {
        id: doc.id, ...publicUser(doc.id, member), email: String(data.email || ""), disabled: data.disabled === true,
        hasPassword: Boolean(data.passwordHash), missingMember: !members[index].exists || Boolean(member.archived), revision: Number(data.revision) || 0,
      };
    }),
    outbox: outbox.docs.map((doc) => doc.data()).filter((mail) => mail.expiresAt > Date.now())
      .map((mail) => ({ email: String(mail.email), token: String(mail.token), expiresAt: Number(mail.expiresAt), kind: mail.kind === "email" ? "email" : "password" })),
  };
}

function accountInput(body: Record<string, unknown>) {
  const email = normalize(body.email);
  if (email && (!EMAIL.test(email) || email.length > 254)) throw new MemberError("Email chưa đúng.");
  return { email };
}

const newAccount = (mssvKey: string, email = "") => ({
  email, mssvKey, disabled: false, authVersion: randomUUID(), revision: 1,
  createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
});

/** Tạo tài khoản cho mọi thành viên chưa có. Chạy lại không tạo trùng; hồ sơ có mã sai hoặc trùng được bỏ qua. */
export async function createMissingAccounts(session: AdminSession) {
  const r = refs();
  const [members, accounts] = await Promise.all([r.db.collection("users").get(), r.db.collection("member_accounts").select().get()]);
  const existing = new Set(accounts.docs.map((doc) => doc.id));
  const active = members.docs.filter((doc) => !doc.data().archived)
    .map((doc) => ({ id: doc.id, mssvKey: normalize(memberMssv(doc.id, doc.data())) }));
  const seen = new Map<string, number>();
  for (const { mssvKey } of active) seen.set(mssvKey, (seen.get(mssvKey) || 0) + 1);
  const missing = active.filter((item) => !existing.has(item.id));
  const valid = missing.filter((item) => MSSV.test(item.mssvKey) && seen.get(item.mssvKey) === 1);
  let created = 0;
  for (let start = 0; start < valid.length; start += CREATE_CHUNK) {
    const part = valid.slice(start, start + CREATE_CHUNK);
    created += await r.db.runTransaction(async (tx) => {
      await verifyAdmin(tx, session);
      const found = await tx.getAll(...part.map((item) => r.account(item.id)), ...part.map((item) => r.key(item.mssvKey)), ...part.map((item) => r.member(item.id)));
      const ready = part.filter((item, index) => {
        const member = found[index + part.length * 2].data();
        return !found[index].exists && !found[index + part.length].exists && member && !member.archived && normalize(memberMssv(item.id, member)) === item.mssvKey;
      });
      for (const item of ready) {
        tx.create(r.account(item.id), newAccount(item.mssvKey));
        tx.create(r.key(item.mssvKey), { accountId: item.id });
      }
      if (ready.length) tx.create(r.log(), {
        action: "member-account.create-many", actorId: session.accountRef.id, actorName: session.user.name,
        memberIds: ready.map((item) => item.id), timestamp: FieldValue.serverTimestamp(),
      });
      return ready.length;
    });
  }
  return { created, skipped: missing.length - created };
}

/** Đưa mật khẩu về MSSV, đăng xuất mọi thiết bị và hủy link cũ. */
export async function resetMemberPassword(session: AdminSession, body: Record<string, unknown>) {
  const id = typeof body.id === "string" ? body.id : "";
  if (!id || id.includes("/") || id.length > 128) throw new MemberError("Dữ liệu chưa hợp lệ.");
  const r = refs();
  await r.db.runTransaction(async (tx) => {
    await verifyAdmin(tx, session);
    const account = await tx.get(r.account(id)), data = account.data();
    if (!data) throw new MemberError("Tài khoản không tồn tại.", 404);
    if (data.passwordLink) tx.delete(r.link(data.passwordLink.id));
    tx.delete(r.outbox(id));
    tx.delete(r.limit(data.mssvKey));
    if (data.email) tx.delete(r.limit(data.email));
    tx.update(account.ref, {
      passwordHash: FieldValue.delete(), passwordLink: FieldValue.delete(),
      authVersion: randomUUID(), revision: data.revision + 1, updatedAt: FieldValue.serverTimestamp(),
    });
    tx.create(r.log(), {
      action: "member-account.reset", actorId: session.accountRef.id, actorName: session.user.name, memberId: id, timestamp: FieldValue.serverTimestamp(),
    });
  });
}

export async function createMemberAccount(session: AdminSession, body: Record<string, unknown>) {
  const { email } = accountInput(body);
  const mssv = typeof body.mssv === "string" ? body.mssv.trim() : "";
  if (!MSSV.test(mssv)) throw new MemberError("Mã sinh viên chưa đúng.");
  const r = refs(), users = r.db.collection("users");
  await r.db.runTransaction(async (tx) => {
    await verifyAdmin(tx, session);
    const [direct, ...matches] = await Promise.all([
      tx.get(users.doc(mssv)), ...["mssv", "studentId", "msv"].map((field) => tx.get(users.where(field, "==", mssv).limit(2))),
    ]);
    const found = new Map([...(direct.exists && memberMssv(direct.id, direct.data()!) === mssv ? [direct] : []), ...matches.flatMap((item) => item.docs)]
      .filter((doc) => !doc.data()!.archived).map((doc) => [doc.id, doc]));
    if (!found.size) throw new MemberError("Không tìm thấy hồ sơ thành viên có mã này.", 404);
    if (found.size > 1) throw new MemberError("Có nhiều hồ sơ trùng mã này. Hãy kiểm tra danh sách thành viên trước.", 409);
    const member = [...found.values()][0], id = member.id, mssvKey = normalize(mssv);
    const [account, byMssv, byEmail] = await Promise.all([tx.get(r.account(id)), tx.get(r.key(mssvKey)), email ? tx.get(r.key(email)) : null]);
    if (account.exists || byMssv.exists) throw new MemberError("Thành viên này đã có tài khoản.", 409);
    if (byEmail?.exists) throw new MemberError("Email này đã được dùng.", 409);
    tx.create(r.account(id), newAccount(mssvKey, email));
    tx.create(r.key(mssvKey), { accountId: id });
    if (email) tx.create(r.key(email), { accountId: id });
    tx.create(r.log(), { action: "member-account.create", actorId: session.accountRef.id, actorName: session.user.name, memberId: id, timestamp: FieldValue.serverTimestamp() });
  });
}

export async function updateMemberAccount(session: AdminSession, body: Record<string, unknown>) {
  const { email } = accountInput(body);
  const id = typeof body.id === "string" ? body.id : "";
  if (!id || id.includes("/") || id.length > 128 || typeof body.disabled !== "boolean") throw new MemberError("Dữ liệu chưa hợp lệ.");
  const disabled = body.disabled, r = refs();
  await r.db.runTransaction(async (tx) => {
    await verifyAdmin(tx, session);
    const [account, byEmail] = await Promise.all([tx.get(r.account(id)), email ? tx.get(r.key(email)) : null]);
    const old = account.data();
    if (!old) throw new MemberError("Tài khoản không tồn tại.", 404);
    if (old.revision !== body.revision) throw new MemberError("Tài khoản vừa được sửa ở nơi khác. Hãy tải lại rồi thử lại.", 409);
    if (byEmail?.exists && byEmail.data()?.accountId !== id) throw new MemberError("Email này đã được dùng.", 409);
    const changed = [
      ...(email !== old.email ? ["email"] : []), ...(disabled !== (old.disabled === true) ? ["disabled"] : []),
    ];
    if (!changed.length) return;
    // Đổi email hoặc khóa tài khoản: link đã gửi trước đó không dùng được nữa
    const dropLink = old.passwordLink && (changed.includes("email") || disabled);
    if (dropLink) { tx.delete(r.link(old.passwordLink.id)); tx.delete(r.outbox(id)); }
    const dropEmailLink = old.emailLink && changed.includes("email");
    if (dropEmailLink) { tx.delete(r.emailLink(old.emailLink.id)); tx.delete(r.outbox("email-" + id)); }
    if (changed.includes("email")) {
      if (old.email) tx.delete(r.key(old.email));
      if (email) tx.set(r.key(email), { accountId: id });
    }
    tx.update(account.ref, {
      email, disabled, authVersion: randomUUID(), revision: old.revision + 1, updatedAt: FieldValue.serverTimestamp(),
      ...(dropLink ? { passwordLink: FieldValue.delete() } : {}), ...(dropEmailLink ? { emailLink: FieldValue.delete() } : {}),
    });
    tx.create(r.log(), {
      action: "member-account.update", actorId: session.accountRef.id, actorName: session.user.name, memberId: id, changed,
      before: { disabled: old.disabled === true }, after: { disabled }, timestamp: FieldValue.serverTimestamp(),
    });
  });
}

export async function sendMemberLink(session: AdminSession, body: Record<string, unknown>) {
  const id = typeof body.id === "string" ? body.id : "";
  if (!id || id.includes("/") || id.length > 128) throw new MemberError("Dữ liệu chưa hợp lệ.");
  const r = refs(), mode = mailMode();
  if (mode === "off") throw new MemberError("Web chưa cài hộp thư gửi email. Hãy dùng Đặt lại mật khẩu.", 503);
  const mail = await r.db.runTransaction(async (tx) => {
    await verifyAdmin(tx, session);
    const [account, member] = await Promise.all([tx.get(r.account(id)), tx.get(r.member(id))]);
    const data = account.data();
    if (!data || !member.exists || member.data()?.archived) throw new MemberError("Tài khoản hoặc hồ sơ không tồn tại.", 404);
    if (!data.email) throw new MemberError("Tài khoản này chưa có email.", 409);
    if (data.disabled === true) throw new MemberError("Hãy mở khóa tài khoản trước khi gửi link.", 409);
    const link = writeLink(tx, id, data, true);
    tx.update(account.ref, { passwordLink: link.saved });
    tx.create(r.log(), { action: "member-account.link", actorId: session.accountRef.id, actorName: session.user.name, memberId: id, timestamp: FieldValue.serverTimestamp() });
    return { to: String(data.email), token: link.token, name: publicUser(id, member.data()!).name };
  });
  if (mode === "smtp") {
    try { await sendMemberMail("password", mail.to, mail.token, mail.name); }
    catch { throw new MemberError("Chưa gửi được email. Kiểm tra lại địa chỉ email hoặc cài đặt hộp thư rồi thử lại.", 502); }
  }
}
