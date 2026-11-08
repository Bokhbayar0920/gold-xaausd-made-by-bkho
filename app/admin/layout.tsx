/**
 * Server-side gate for every /admin page: the second of three checks
 * (proxy.ts, this layout, the /api/admin routes). It runs the full check:
 * a verified cookie session, the exact admin email, confirmed, not banned,
 * and the pinned id if ADMIN_USER_ID is set. Anyone else goes to "/", and
 * nothing below renders.
 */
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAdminFromCookies } from "@/lib/server/admin";

export const metadata: Metadata = {
  title: "Admin | Gold Desk",
  robots: { index: false, follow: false },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await getAdminFromCookies();
  if (!admin) redirect("/");
  return children;
}
