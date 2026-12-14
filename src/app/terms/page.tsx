import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";
import { readLegalDoc } from "@/lib/legal-doc";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "The agreement for using Blurbule: accounts, matching, buying tutorials, booking live sessions, fees, refunds and the rules for artists.",
};

export default function TermsPage() {
  return <LegalPage doc={readLegalDoc("terms")} path="/terms" />;
}
