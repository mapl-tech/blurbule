import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth";
import { adminCounts, tabCounts } from "@/lib/admin-counts";
import { AdminTabs, AdminTabsFallback, type AdminTabCounts } from "@/components/admin/AdminTabs";

/**
 * Every admin page, laid out like the dashboard the user built for another company (2026-12-12: "little margin and tabs
 * up top to give enough room without clutter"): one slim bar across the top with the logo, the tabs (each its own page,
 * so it can be linked to and opened in a new tab, with what's waiting on each) and the way back to the website, in place
 * of the site's own header and footer. Then the page, edge to edge with narrow margins. Only for our team; each page
 * checks that for itself.
 */
export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div data-admin-shell className="admin-shell">
      <h1 className="sr-only">Blurbule admin</h1>
      {/* The counts need who's asking and the database, and which tab is lit isn't known in advance on a page with
          an id in its address (a blog post's), so the plain links stand in until both are. */}
      <Suspense fallback={<AdminTabsFallback />}>
        <TabsWithCounts />
      </Suspense>
      <div className="admin-body">{children}</div>
    </div>
  );
}

/**
 * The tabs with their counts, for our team. Anyone else is sent away by the page itself (to log in first, then back to
 * that page), so here they get nothing rather than a second redirect that forgets where they were going.
 */
async function TabsWithCounts() {
  const user = await getCurrentUser();
  if (user?.role !== "admin") return null;
  // The tabs are the way around, so they show even if the counting fails; the page itself still says what's wrong.
  let counts: AdminTabCounts = {};
  try {
    counts = tabCounts(await adminCounts());
  } catch (err) {
    console.error("[admin] Couldn't count what's waiting on each tab.", err);
  }
  return <AdminTabs counts={counts} />;
}
