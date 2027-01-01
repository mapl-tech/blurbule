import { PortalIfAsked } from "@/components/PortalFrame";
import { Suspense } from "react";
import { SHARE_CARD_SIZE, shareableLook, shareCardPath, shareCardWords } from "@/lib/share-card";
import { one } from "@/lib/db";
import { PageSkeleton } from "@/components/ui";
import { LookDetail } from "@/components/LookDetail";

export async function generateMetadata({ params }: PageProps<"/looks/[id]">) {
  const { id } = await params;
  // Both read at once: the tab's title and, for a look anyone may open, its link preview.
  const [look, shared] = await Promise.all([
    one<{ title: string; status: string; hidden_at: string | null }>(
      "SELECT l.title, l.status, e.hidden_at FROM looks l LEFT JOIN expert_profiles e ON e.user_id = l.expert_id WHERE l.id = ?",
      id,
    ),
    // A look anyone may open shows its finished photo, name and artist's first name when its link is shared (the user,
    // 2026-12-31; lib/share-card.tsx). Every other look keeps the site's own picture and words, from the layout.
    shareableLook(id),
  ]);
  const title = look?.status === "published" && !look.hidden_at ? look.title : "Look";
  if (!shared) return { title, robots: { index: false } };
  const { alt, byline } = shareCardWords(shared);
  const image = { url: shareCardPath(shared), ...SHARE_CARD_SIZE, alt, type: "image/jpeg" };
  return {
    title,
    description: byline,
    robots: { index: false },
    openGraph: { type: "website", siteName: "Blurbule", locale: "en_US", url: `/looks/${shared.id}`, title: shared.title, description: byline, images: [image] },
    twitter: { card: "summary_large_image", title: shared.title, description: byline, images: [{ url: image.url, alt }] },
  };
}

export default function LookPage(props: PageProps<"/looks/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <PortalIfAsked searchParams={props.searchParams}>
        <LookDetail params={props.params} searchParams={props.searchParams} />
      </PortalIfAsked>
    </Suspense>
  );
}
