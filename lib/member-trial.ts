import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Phần tài khoản thành viên đang thử: chỉ chạy với Firebase giả lập trên máy, không bao giờ với dữ liệu thật. */
export function memberTrial() {
  return process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_TEST_MODE === "true" &&
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === "demo-webdtntn" &&
    process.env.FIRESTORE_EMULATOR_HOST === "127.0.0.1:8185" &&
    process.env.FIREBASE_AUTH_EMULATOR_HOST === "127.0.0.1:9099";
}

/** Khu thành viên đang mở: bản thử trên máy, hoặc bản thật khi bật NEXT_PUBLIC_MEMBER_AREA=on. Bản thật chỉ thu tay, chưa có SePay. */
export function memberArea() {
  return memberTrial() || process.env.NEXT_PUBLIC_MEMBER_AREA === "on";
}

const digest = (value: string) => createHash("sha256").update(value).digest();
const bearerMatches = (request: Request, key: string) =>
  timingSafeEqual(digest(request.headers.get("authorization") || ""), digest("Bearer " + key));

/**
 * Chỉ máy chủ của web chính được gọi API thành viên. Bản thử dùng khóa ngẫu nhiên web chính tạo
 * trong thư mục tạm của máy này; bản thật phải dùng khóa riêng trong biến môi trường của hai máy chủ.
 */
export function memberServiceAllowed(request: Request) {
  // Trình duyệt luôn gửi Origin với POST; máy chủ web chính thì không
  if (request.headers.has("origin")) return false;
  if (!memberTrial()) {
    const key = process.env.MEMBER_SERVICE_KEY || "";
    return process.env.NEXT_PUBLIC_MEMBER_AREA === "on" && key.length >= 32 && bearerMatches(request, key);
  }
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(request.headers.get("host") || "")) return false;
  let key: string;
  try { key = readFileSync(join(tmpdir(), "qnu-member-service-demo.key"), "utf8").trim(); } catch { return false; }
  return /^[a-f0-9]{64}$/.test(key) && bearerMatches(request, key);
}
