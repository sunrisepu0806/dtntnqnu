// Kỳ vào Đội: mỗi học kỳ tuyển một đợt thành viên. Lưu dạng "2026-1" (năm học 2026–2027, học kỳ 1)
// để so sánh trước sau bằng chuỗi; hiển thị là "HK1 2026–2027".
const KEY = /^(20\d{2})-([12])$/;

export const joinTermLabel = (key: string) => {
  const m = KEY.exec(key);
  return m ? `HK${m[2]} ${m[1]}–${Number(m[1]) + 1}` : "";
};

/** Đọc "2026-1", "HK1 2026-2027", "Học kỳ 1 năm 2026–2027", "1/2026-2027". Trả về "" nếu bỏ trống, null nếu sai. */
export function parseJoinTerm(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > 60) return null;
  const text = value.normalize("NFC").trim().toLowerCase();
  if (!text) return "";
  if (KEY.test(text)) return text;
  const m = /^(?:hk|học kỳ|hoc ky|kỳ|ky)?\s*([12])\s*(?:năm|nam|\/|,|-)?\s*(20\d{2})\s*[-–—/]\s*(20\d{2})$/.exec(text);
  if (!m || Number(m[3]) !== Number(m[2]) + 1) return null;
  return `${m[2]}-${m[1]}`;
}

/** Học kỳ của một ngày: tháng 8 đến 12 là học kỳ 1, tháng 1 đến 7 là học kỳ 2 của năm học trước đó. */
export function termOf(date: Date) {
  const year = date.getFullYear(), month = date.getMonth() + 1;
  return month >= 8 ? `${year}-1` : `${year - 1}-2`;
}

export function previousTerm(key: string) {
  const m = KEY.exec(key);
  if (!m) return "";
  return m[2] === "2" ? `${m[1]}-1` : `${Number(m[1]) - 1}-2`;
}

export function nextTerm(key: string) {
  const m = KEY.exec(key);
  if (!m) return "";
  return m[2] === "1" ? `${m[1]}-2` : `${Number(m[1]) + 1}-1`;
}

/** Danh sách để chọn, mới nhất trước: từ kỳ sau của kỳ hiện tại lùi lại vài năm. */
export function joinTermOptions(date: Date, years = 6) {
  const list: string[] = [];
  for (let key = nextTerm(termOf(date)); list.length < years * 2 && key; key = previousTerm(key)) list.push(key);
  return list;
}
