import { AttendanceError } from "@/lib/attendance-service";
import { reportResponse as memberReport } from "@/lib/member-report";
import { confirmEmail, loginMember, logoutMember, MemberError, readMember, requestEmailChange, requestPasswordLink, setMemberPassword, startPasswordChange } from "@/lib/member-accounts";
import { memberChooseExtra, memberFees, memberSetSize } from "@/lib/fees";
import { readMemberPhoto } from "@/lib/member-photos";
import { dangKyThe, xemTheCuaToi } from "@/lib/the-thanh-vien";
import { memberArea, memberServiceAllowed } from "@/lib/member-trial";
import { thongBaoChoThanhVien } from "@/lib/thong-bao";
import { tuDiemDanh } from "@/lib/tu-diem-danh";
import { forgetMemberReport } from "@/lib/member-report-cache";

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

// Máy chủ web chính gọi vào đây. Người dùng được xác định từ phiên, không bao giờ từ mã sinh viên gửi lên.
export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  if (!memberServiceAllowed(request)) return json({ error: "Không tìm thấy." }, 404);
  const { action } = await params;
  const token = request.headers.get("x-member-session");
  try {
    const text = await request.text();
    // Đăng kí thẻ có thể kèm một ảnh nhỏ (tối đa 200 KB)
    if (text.length > (action === "card-register" ? 300_000 : 4096)) throw new MemberError("Dữ liệu quá lớn.", 413);
    let body: Record<string, unknown> = {};
    if (text) { try { body = JSON.parse(text) || {}; } catch { throw new MemberError("Dữ liệu chưa hợp lệ."); } }
    switch (action) {
      case "login": return json(await loginMember(body.identifier, body.password, body.remember));
      case "forgot":
        // Trả lời sau cùng một khoảng thời gian, dù tài khoản có tồn tại hay không
        await Promise.all([requestPasswordLink(body.identifier), new Promise((done) => setTimeout(done, 1000))]);
        return json({ success: true });
      case "change": return json(await startPasswordChange(token, body.password));
      case "password": await setMemberPassword(body.token, body.password); return json({ success: true });
      case "logout": await logoutMember(token, false); return json({ success: true });
      case "logout-all": await logoutMember(token, true); return json({ success: true });
      case "me": {
        const member = await readMember(token);
        if (!member) throw new MemberError("Phiên đăng nhập đã hết hạn.", 401);
        // Dùng chung cách tính với báo cáo hiện có. Tra cứu công khai theo MSSV đã khóa; chỉ còn gọi từ đây.
        const report = await memberReport(new Request("http://internal/?mssv=" + encodeURIComponent(member.user.mssv)));
        const data = report.ok ? await report.json() : null;
        const own = data?.member?.studentId === member.user.mssv ? data : null;
        return json({ user: { ...member.user, email: member.email, pendingEmail: member.pendingEmail }, report: own && {
          totalPoints: own.member.totalPoints, totalSessions: own.member.totalSessions, records: [...own.records].reverse(), // mới nhất trước
        } });
      }
      case "fee":
      case "fee-size":
      case "fee-choice": {
        if (!memberArea()) return json({ error: "Không tìm thấy." }, 404);
        // Chỉ dùng tài khoản của phiên; không nhận mã thành viên từ yêu cầu
        const member = await readMember(token);
        if (!member) throw new MemberError("Phiên đăng nhập đã hết hạn.", 401);
        return json({ phieu: action === "fee" ? await memberFees(member.accountId)
          : action === "fee-size" ? await memberSetSize(member.accountId, body) : await memberChooseExtra(member.accountId, body) });
      }
      case "photo": {
        // Chỉ ảnh của chủ phiên
        const member = await readMember(token);
        if (!member) throw new MemberError("Phiên đăng nhập đã hết hạn.", 401);
        return json(await readMemberPhoto(member.accountId) ?? { anh: null });
      }
      case "card":
      case "card-register": {
        if (!memberArea()) return json({ error: "Không tìm thấy." }, 404);
        // Thẻ của chủ phiên; thông tin in trên thẻ lấy từ hồ sơ, không nhận từ yêu cầu
        const member = await readMember(token);
        if (!member) throw new MemberError("Phiên đăng nhập đã hết hạn.", 401);
        return json(action === "card" ? await xemTheCuaToi(member.accountId) : await dangKyThe(member.accountId, body));
      }
      case "email": return json(await requestEmailChange(token, body.email, body.password));
      case "confirm-email": return json(await confirmEmail(body.token));
      case "notices": {
        // Tổ lấy từ hồ sơ của phiên, không nhận từ yêu cầu
        const member = await readMember(token);
        if (!member) throw new MemberError("Phiên đăng nhập đã hết hạn.", 401);
        return json({ thongBao: await thongBaoChoThanhVien(member.user.group) });
      }
      case "self-checkin": {
        // Người điểm danh là chủ phiên; yêu cầu chỉ mang mã QR
        const member = await readMember(token);
        if (!member) throw new MemberError("Phiên đăng nhập đã hết hạn.", 401);
        const ketQua = await tuDiemDanh(member.accountId, body.ma);
        if (!ketQua.daCo) forgetMemberReport(member.user.mssv); // để điểm mới hiện ngay
        return json({ ketQua });
      }
      default: return json({ error: "Không tìm thấy." }, 404);
    }
  } catch (error) {
    if (error instanceof AttendanceError) return json({ error: error.message }, error.status);
    if (error instanceof MemberError) return json({ error: error.message }, error.status, error.retryAfter ? { "Retry-After": String(error.retryAfter) } : {});
    console.error("Member API failed:", action, error instanceof Error ? error.name : "unknown");
    return json({ error: "Chưa xử lý được. Vui lòng thử lại." }, 500);
  }
}
