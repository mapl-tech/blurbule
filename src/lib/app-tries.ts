import "server-only";
import { one } from "@/lib/db";
import type { User } from "@/lib/auth";
import {
  canPostTry,
  myTryCount,
  TRIES_FULL_LINE,
  TRIES_PER_LOOK,
  lookTakesTries,
  lookTries,
  TRY_COMMENT_MAX,
  TRY_HELD_BACK,
  TRY_MORE_LINE,
  TRY_NOTE_MAX,
  TRY_REPORT_DETAILS_MAX,
  TRY_REPORT_REASONS,
  TRIES_SHOWN,
} from "@/lib/tries";

/**
 * Tries in the iPhone app (the user, 2026-12-31: "do the website first, then the mobile app"): a look's Tries as the
 * site's look page shows them (components/Tries.tsx, TryParts.tsx), with the site's words, so the app keeps no copy of
 * its own. Everything about who sees what is lib/tries.ts's, the same for both: members only, the words that name what's
 * in the tutorial never sent to someone who hasn't unlocked the look, blocks both ways, our team's hiding. Apple's rules
 * for what people post (App Review 1.2) are the site's own: Report and Block on every Try and comment, the same
 * refusals of contact details and links, our team reading every report, and Contact us.
 */

/** The words of the Tries screens, the site's (components/Tries.tsx, TryParts.tsx), in the app's short form. */
export const APP_TRY_WORDS = {
  heading: "Tries",
  lede: "How this look turned out on other members.",
  ledeArtist: "How your look turned out on learners.",
  rules: "Be kind: talk about the makeup, never someone’s face or body.",
  rulesLink: "Community rules",
  rulesPath: "/community-rules",
  emptyTitle: "No Tries yet",
  emptyCanPost: "Did this look? Be the first to show how it turned out.",
  emptyArtist: "When learners post how your look turned out, you’ll see it here, and you can leave them a tip.",
  emptyOther: "Learners who unlock this look can post how it turned out.",
  post: "Post a Try",
  full: TRIES_FULL_LINE,
  more: TRY_MORE_LINE,
  heldBack: TRY_HELD_BACK,
  hiddenTag: "Hidden by our team",
  hiddenMine: "Only you and our team can see it.",
  hiddenOther: "Only its poster and our team can see it.",
  artistTag: "Artist",
  commentsOff: "Comments are off. {artist} can still reply.",
  commentPlaceholder: "Say something kind…",
  replyPlaceholder: "Leave a tip…",
  commentButton: "Post",
  replyButton: "Reply",
  form: {
    title: "Post your Try",
    lead: "Show everyone how “{title}” turned out on you.",
    photo: "Your photo",
    choose: "Choose a photo",
    chooseAgain: "Choose another",
    photoHint: "Just you, wearing the look.",
    note: "Add a note (optional)",
    noteHint: "Like what you’d try next time.",
    commentsOff: "Turn off comments",
    commentsOffHint: "The artist can still reply.",
    privacy: "Only Blurbule members can see it, and you can delete it anytime.",
    button: "Post",
    busy: "Posting…",
    cancel: "Cancel",
    noPhoto: "Add a photo of how it turned out first.",
  },
  menu: { turnOff: "Turn comments off", turnOn: "Turn comments on", delete: "Delete", report: "Report", block: "Block {name}", remove: "Remove" },
  report: {
    title: "Report this {what}",
    lead: "Tell our team what’s wrong. It stays between you and us.",
    question: "What’s wrong?",
    details: "Tell us more (optional)",
    button: "Send report",
    busy: "Sending…",
    noReason: "Choose what’s wrong first.",
    doneTitle: "Thanks for telling us",
    doneBody: "Our team will take a look. We never say who reported it.",
  },
  block: {
    title: "Block {name}?",
    body: "You won’t see each other’s Tries or comments, and neither of you can comment on the other’s. They won’t be told.",
    button: "Block",
    doneTitle: "{name} is blocked",
    doneBody: "You won’t see each other on Tries any more. Changed your mind? Unblock them in Blocked members.",
  },
  deleteTry: { title: "Delete this Try?", body: "Its photo, hearts and comments go for good.", button: "Delete", keep: "Keep it" },
  removeComment: { title: "Remove this comment?", body: "It goes for good.", button: "Remove", keep: "Keep it" },
  blocked: {
    title: "Blocked members",
    lede: "You don’t see each other’s Tries or comments. They aren’t told.",
    empty: "Nobody’s blocked.",
    unblock: "Unblock",
  },
} as const;

const reasons = Object.entries(TRY_REPORT_REASONS).map(([value, label]) => ({ value, label }));

/** A look's Tries for the app, as `viewer` may see them, or null when the look shows none. */
export async function appLookTries(lookId: string, viewer: User) {
  // The look and whether it shows Tries are asked at once (a missing look shows none either way).
  const [look, takes] = await Promise.all([
    one<{ id: string; expert_id: string; title: string; artist: string }>(
      "SELECT l.id, l.expert_id, l.title, COALESCE(u.display_name, '') AS artist FROM looks l JOIN users u ON u.id = l.expert_id WHERE l.id = ?",
      lookId,
    ),
    lookTakesTries(lookId),
  ]);
  if (!look || !takes) return null;
  // The Tries and whether the viewer may post one, side by side.
  const [{ tries, total }, posting] = await Promise.all([
    lookTries(look, viewer),
    canPostTry(viewer, look).then(async (may) => {
      const full = may && (await myTryCount(viewer.id, look.id)) >= TRIES_PER_LOOK;
      return { canPost: may && !full, full };
    }),
  ]);
  const isArtist = viewer.id === look.expert_id;
  return {
    look: { id: look.id, title: look.title, artist: look.artist },
    // At most TRIES_PER_LOOK of theirs on one look: canPost goes false and `full` says why (older app builds just lose
    // the button; the server refuses a fourth either way).
    ...posting,
    isArtist,
    staff: viewer.role === "admin",
    shown: TRIES_SHOWN,
    total,
    limits: { note: TRY_NOTE_MAX, comment: TRY_COMMENT_MAX, details: TRY_REPORT_DETAILS_MAX },
    words: APP_TRY_WORDS,
    reasons,
    tries: tries.map((t) => ({
      id: t.id,
      name: t.name,
      authorId: t.authorId,
      photo: t.photo,
      note: t.note,
      noteHeldBack: t.noteHeldBack,
      commentsOff: t.commentsOff,
      hidden: t.hidden,
      hearts: t.hearts,
      hearted: t.hearted,
      mine: t.mine,
      ago: t.ago,
      more: t.more,
      comments: t.comments.map((c) => ({
        id: c.id,
        name: c.name,
        authorId: c.authorId,
        body: c.body,
        byArtist: c.byArtist,
        mine: c.mine,
        hidden: c.hidden,
        removable: c.removable,
        reportable: c.reportable,
        heldBack: c.heldBack,
        ago: c.ago,
      })),
    })),
  };
}
