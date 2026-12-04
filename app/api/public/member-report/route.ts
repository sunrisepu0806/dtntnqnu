import { reportResponse } from "@/lib/member-report";

// Công khai: chỉ bảng xếp hạng theo tháng (web chính dùng).
// Tra cứu theo MSSV đã khóa: thành viên xem điểm của mình trong khu thành viên sau khi đăng nhập.
export async function GET(request: Request) {
  if (new URL(request.url).searchParams.has("mssv")) {
    return Response.json({ error: "Tra cứu theo mã sinh viên đã chuyển vào khu thành viên: dtntnqnu.io.vn/dang-nhap" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  return reportResponse(request);
}
