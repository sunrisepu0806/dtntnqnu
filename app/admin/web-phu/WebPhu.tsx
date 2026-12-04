"use client";

import { useState } from "react";
import { useAdminUser } from "@/components/admin/FirebaseSessionGate";
import BanDoDesk from "./BanDoDesk";
import NhatKyDesk from "./NhatKyDesk";
import base from "../sections.module.css";
import styles from "./web-phu.module.css";

const TAB = [["nhat-ky", "Nhật ký"], ["ban-do", "Bản đồ"]] as const;

/** Quản trị web phụ: nội dung web chính do Đội tự thêm. Chỉ Quản trị viên và Trưởng ban Truyền thông. */
export default function WebPhu() {
  const user = useAdminUser();
  const [tab, setTab] = useState<(typeof TAB)[number][0]>("nhat-ky");
  if (!user) return null;
  if (!["Quản trị viên", "Trưởng ban Truyền thông"].includes(user.role)) return <p role="alert" className={base.error}>Chỉ quản trị viên hoặc Trưởng ban Truyền thông mở được trang này.</p>;
  return <section className={base.page}>
    <header className={base.header}><div>
      <h1>Quản trị web phụ</h1>
      <p>Thêm bài Nhật ký và điểm đến trên Bản đồ của web chính dtntnqnu.io.vn, không cần sửa code. Web chính cập nhật sau khoảng 5 phút.</p>
    </div></header>
    <div role="tablist" aria-label="Nội dung" className={styles.tabs}>
      {TAB.map(([id, ten]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{ten}</button>)}
    </div>
    <div role="tabpanel">{tab === "nhat-ky" ? <NhatKyDesk /> : <BanDoDesk />}</div>
  </section>;
}
