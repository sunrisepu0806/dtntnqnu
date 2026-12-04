import { nhatKyCongKhai } from "@/lib/web-phu";

// Danh sách Nhật ký cho web chính. Chỉ có bài đang hiện; không có tên người sửa.
// Lưu đệm 5 phút ở CDN để mỗi lượt xem web chính không tốn thêm lượt đọc Firestore.
export async function GET() {
  try {
    return Response.json({ bai: await nhatKyCongKhai() }, { headers: { "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600" } });
  } catch (error) {
    console.error("Public nhat ky failed:", error instanceof Error ? error.name : "unknown");
    return Response.json({ error: "Chưa tải được." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
