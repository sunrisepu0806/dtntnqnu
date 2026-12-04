import { notFound } from "next/navigation";
import { memberTrial } from "@/lib/member-trial";
import ThongBaoDesk from "./ThongBaoDesk";

export const metadata = { title: "Thông báo cho thành viên" };

// Thông báo hiện trong khu thành viên, nên đang chạy bản thử giống khu đó
export default function ThongBaoPage() {
  if (!memberTrial()) notFound();
  return <ThongBaoDesk />;
}
