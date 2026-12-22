import type { NextRequest } from "next/server";
import { banksFor, hasBankList } from "@/lib/payout-banks";

// The banks to choose from on the Payouts page's account form, for an account in a currency where Wise asks which bank
// it's at (lib/payout-banks.ts): ?currency=NGN. Wise's public list, nothing about anyone.
export async function GET(request: NextRequest) {
  const currency = (request.nextUrl.searchParams.get("currency") ?? "").toUpperCase();
  if (!hasBankList(currency)) return Response.json({ error: "No bank list for that currency." }, { status: 404 });
  return Response.json({ banks: await banksFor(currency) }, { headers: { "cache-control": "private, max-age=3600" } });
}
