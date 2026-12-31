import type { Metadata } from "next";
import { InviteActions } from "@/components/InviteActions";
import { Lock, Sparkle } from "@/components/icons";
import { INVITE_BODY, INVITE_SUBJECT, inviteLink } from "@/lib/invite";

export const metadata: Metadata = {
  title: "Invite a friend",
  description: "Send a friend Blurbule: they’ll get matched with makeup artists who share their features.",
  robots: { index: false },
};

/**
 * Invite a friend (lib/invite.ts), opened from every newsletter: the phone's share sheet, Copy link and Email a friend,
 * all with the same link to the home page. Open to everyone, signed in or not. One card, like the face-photo card.
 */
export default function InvitePage() {
  return (
    <div className="container-page pt-8 pb-12 md:pt-16 md:pb-20">
      <div className="card mx-auto flex max-w-[40rem] flex-col items-center px-6 py-10 text-center md:px-14 md:py-14">
        <span aria-hidden className="mb-5 flex size-14 items-center justify-center rounded-full bg-blush-100 text-rose-700">
          <Sparkle className="size-7" />
        </span>
        <h1 className="display display-2 text-balance text-ink">Invite a friend</h1>
        <p className="lede mt-4 max-w-[30rem]">Send them Blurbule. They’ll get matched with makeup artists who share their features.</p>
        <InviteActions link={inviteLink()} subject={INVITE_SUBJECT} body={INVITE_BODY} />
        <p className="mt-6 flex max-w-[30rem] items-start gap-2 text-left text-small text-ink-2">
          <Lock className="mt-0.5 size-4 shrink-0 text-rose-700" />
          It’s sent from your own phone or email. We never see your friend’s address.
        </p>
      </div>
    </div>
  );
}
