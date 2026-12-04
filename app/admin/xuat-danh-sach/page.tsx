import { redirect } from "next/navigation";

// Đã gộp vào trang Nhập, xuất Excel của mục Thành viên.
export default function XuatDanhSach() {
  redirect("/admin/thanh-vien/cong-cu?tab=so-doi");
}
