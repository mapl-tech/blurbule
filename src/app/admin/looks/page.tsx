import { redirect } from "next/navigation";

/** The Looks tab became Reports (the user, 2026-12-13): old links and bookmarks land there. */
export default function AdminLooksPage() {
  redirect("/admin/reports");
}
