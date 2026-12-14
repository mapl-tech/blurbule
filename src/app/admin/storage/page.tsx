import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { adminZone } from "@/lib/zones";
import { PageSkeleton } from "@/components/ui";
import { Storage } from "@/components/admin/Storage";

export const metadata = { title: "Admin: Storage" };

async function AdminStorage({ searchParams }: { searchParams: PageProps<"/admin/storage">["searchParams"] }) {
  const admin = await requireUser(["admin"], "/admin/storage");
  const sp = await searchParams;
  return (
    <div className="container-page pt-10 [&>:first-child]:mt-0">
      <Storage saved={sp.prices === "saved"} zone={adminZone(admin.timezone)} />
    </div>
  );
}

export default function AdminStoragePage(props: PageProps<"/admin/storage">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AdminStorage searchParams={props.searchParams} />
    </Suspense>
  );
}
