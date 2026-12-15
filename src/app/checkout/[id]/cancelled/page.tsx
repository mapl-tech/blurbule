import Link from "next/link";
import { PAYMENT_HOLD_MINUTES } from "@/lib/booking-rules";

export const metadata = { title: "Payment cancelled" };

export default function Cancelled() {
  return (
    <div className="container-page max-w-[600px] pt-10 md:pt-16">
      <h1 className="display display-2 text-ink">Payment cancelled</h1>
      <p className="lede mt-4">
        You haven&apos;t been charged. If you were booking a live session, we keep the time reserved for {PAYMENT_HOLD_MINUTES}{" "}
        minutes from when you chose it, in case you want to try again.
      </p>
      <Link href="/matches" className="btn btn-primary mt-8">
        Back to my matches
      </Link>
    </div>
  );
}
