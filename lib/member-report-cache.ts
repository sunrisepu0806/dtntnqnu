// Báo cáo từng thành viên được giữ tạm trong bộ nhớ máy chủ (xem app/api/public/member-report).
// Tách ra đây để chỗ khác xóa được bản giữ tạm của một bạn, ví dụ ngay sau khi bạn đó tự điểm danh.
export const memberCache = new Map<string, { body: unknown; at: number }>();
export function forgetMemberReport(mssv: string) {
  memberCache.delete(mssv.trim().toLowerCase());
}
