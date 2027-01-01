import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";
import { readLegalDoc } from "@/lib/legal-doc";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "What Blurbule collects, including the face data used for matching, why, who can see it, how long it’s kept and the choices you have.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return <LegalPage doc={readLegalDoc("privacy")} path="/privacy" />;
}
