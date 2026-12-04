import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { memberTrial } from "@/lib/member-trial";

/*
 * Gửi email cho thành viên: link đặt lại mật khẩu và link xác nhận email.
 * Bản thử trên máy: không gửi thật, link nằm trong "hộp thư giả" ở trang Tài khoản thành viên.
 * Bản thật: gửi qua SMTP của hộp thư Đội (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM).
 */
const WEB_THANH_VIEN = (process.env.MEMBER_SITE_URL || "https://dtntnqnu.io.vn").replace(/\/+$/, "");

export type MailMode = "outbox" | "smtp" | "off";

export function mailMode(): MailMode {
  if (memberTrial()) return "outbox";
  const { SMTP_HOST, SMTP_USER, SMTP_PASS } = process.env;
  return SMTP_HOST && SMTP_USER && SMTP_PASS ? "smtp" : "off";
}

let transport: Transporter | undefined;
function smtp() {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT) || 465;
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST, port, secure: port === 465, requireTLS: port !== 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
    });
  }
  return transport;
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const MAU = {
  password: {
    subject: "Đặt lại mật khẩu khu thành viên",
    hash: "dat-mat-khau",
    lines: ["Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu khu thành viên Đội Thanh niên Tình nguyện.", "Bấm link dưới đây để đặt mật khẩu mới. Link dùng được một lần, trong 30 phút."],
    button: "Đặt mật khẩu mới",
  },
  email: {
    subject: "Xác nhận email khu thành viên",
    hash: "xac-nhan-email",
    lines: ["Bạn vừa thêm email này vào tài khoản khu thành viên Đội Thanh niên Tình nguyện.", "Bấm link dưới đây để xác nhận. Sau đó, khi quên mật khẩu, link đặt lại sẽ được gửi về email này. Link dùng được trong 30 phút."],
    button: "Xác nhận email",
  },
} as const;

/** Gửi một email có link. Ném lỗi nếu chưa gửi được; người gọi quyết định báo cho ai. */
export async function sendMemberMail(kind: keyof typeof MAU, to: string, token: string, name = "") {
  const mau = MAU[kind];
  const link = `${WEB_THANH_VIEN}/dang-nhap#${mau.hash}=${token}`;
  const chao = name ? `Chào ${name},` : "Chào bạn,";
  const cuoi = "Nếu không phải bạn yêu cầu, bạn cứ bỏ qua email này. Không ai trong Đội hỏi mật khẩu của bạn.";
  await smtp().sendMail({
    from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject: mau.subject,
    text: [chao, "", ...mau.lines, "", link, "", cuoi].join("\n"),
    html: `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#1e293b;max-width:520px">
<p>${escape(chao)}</p>${mau.lines.map((l) => `<p>${escape(l)}</p>`).join("")}
<p><a href="${escape(link)}" style="display:inline-block;background:#1f45b5;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:bold">${mau.button}</a></p>
<p style="font-size:14px;color:#475569">Nếu nút không bấm được, mở link này: <br>${escape(link)}</p>
<p style="font-size:14px;color:#475569">${escape(cuoi)}</p></div>`,
  });
}
