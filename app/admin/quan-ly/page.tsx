import ManagementHub from "@/components/admin/ManagementHub";

// ?tab=transfer|history|report mở thẳng mục đó (lối tắt từ trang Tổng quan)
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const { tab } = await searchParams;
  return <ManagementHub initialTab={typeof tab === "string" ? tab : undefined} />;
}
