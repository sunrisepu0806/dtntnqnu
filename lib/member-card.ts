export type CardMember = {
  id: string;
  name: string;
  major: string;
  className?: string;
  team: string;
  role: string;
  portrait: string;
  notice?: string;
  // Căn ảnh: zoom 1–3, x và y từ -1 đến 1 (0 là giữa)
  zoom?: number;
  x?: number;
  y?: number;
};
