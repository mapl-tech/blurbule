/**
 * Every question on /faq, grouped by topic, in the order people tend to ask them. The home page shows six of these
 * (HOME_FAQ), so an answer is only ever written once. Each answer must match what the site really does and what the
 * Terms and Privacy Policy say; change them together.
 */

// Fees an artist might owe are named by their percentages, never in dollars (the user, 2026-12-15: "keep this simple,
// it shouldnt have exact numbers, percentages and stuff are fine"); taken from the fee rules, so they always match.
import { CANCEL_PERCENT, NO_SHOW_FEE_PERCENT } from "./booking-rules";

export type FaqItem = {
  id: string;
  q: string;
  a: string;
  /** A page that goes further, shown under the answer. */
  link?: { href: string; label: string };
};

export type FaqGroup = { id: string; title: string; items: FaqItem[] };

export const FAQ_GROUPS: FaqGroup[] = [
  {
    id: "matching",
    title: "Finding your matches",
    items: [
      {
        id: "account",
        q: "Do I have to sign up to see my matches?",
        a: "Nope. Add your photo and your closest matches show up straight away. You’ll need an account to unlock a tutorial or book a live session.",
        link: { href: "/start", label: "Find my matches" },
      },
      {
        id: "which-photos",
        q: "Which photo do I need?",
        a: "Just one: your bare face, no makeup, looking straight at the camera in natural light. Snap it there and then, or upload one you already have. Your own device does the measuring.",
      },
      {
        id: "how-matching",
        q: "How do you pick my matches?",
        a: "We compare your skin tone, undertone, features and face proportions with each artist’s. Skin tone counts the most: an artist on your shade is the strongest match, and one a shade away is close behind. Artists can’t pay to be shown higher.",
      },
      {
        id: "two-shades",
        q: "What if I’m between two shades?",
        a: "Choose both. You can be on one shade or on two that sit next to each other, and both count fully: an artist on either one shares your skin tone. You can change your shades on your face profile at any time.",
        link: { href: "/skin-tone", label: "Find my shade" },
      },
      {
        id: "undertone",
        q: "What’s an undertone, anyway?",
        a: "The colour under the surface of your skin: warm, cool, neutral or olive. We ask which way your skin leans, and match it alongside your skin tone, because the same shade of makeup can look different on two undertones. Not sure? Choose Not sure: your matches then come from your skin tone and features.",
      },
      {
        id: "skin-type",
        q: "Why do you ask my skin type?",
        a: "Because it changes how makeup goes on. We use the American Academy of Dermatology’s skin types: normal, dry, oily and combination. Each look then offers a tip for your skin. It doesn’t change your match score: when two artists match you equally closely, the one who shares your skin type comes first. Not sure which you are? Wash your face, leave it bare for 30 minutes, then look: shiny all over is oily, tight or flaky is dry, shiny only across your forehead, nose and chin is combination, and comfortable is normal.",
        link: { href: "/profile", label: "Add your skin type" },
      },
      {
        id: "new-matches",
        q: "Will I get new matches later?",
        a: "Yes. When a new artist joins and they’re one of your closest matches, you’ll see it in your notifications, and on your phone too if you turn notifications on.",
      },
    ],
  },
  {
    id: "privacy",
    title: "Your photo and privacy",
    items: [
      {
        id: "photos",
        q: "What happens to my face photo?",
        a: "Your phone or computer measures it itself, so your photo isn’t sent anywhere for that. Not signed up yet? We only receive the measurements, use them to find your matches, and don’t keep them. Signed up? Your photo and measurements are saved to your account, so you don’t have to take it again. Artists and other learners never see them, and you can delete them whenever you like.",
        link: { href: "/privacy", label: "Read the Privacy Policy" },
      },
      {
        id: "who-sees",
        q: "Who can see my photo?",
        a: "Only you, and a few of our staff when their work needs it, such as helping you with your matches or looking into a report. Artists and other learners never see your photo or your results. Artists’ face profile photos stay private too: what you see are the before and after photos they take for each look.",
      },
      {
        id: "delete",
        q: "How do I delete my face data?",
        a: "On your face profile page, whenever you like. We email you a link to confirm it’s you, and your photo and measurements are deleted as soon as you confirm. Deleting your account deletes them too.",
        link: { href: "/profile", label: "Go to your face profile" },
      },
      {
        id: "sell",
        q: "Do you sell my data?",
        a: "No. We never sell your face data or any of your personal information, and we don’t use advertising or analytics cookies.",
      },
    ],
  },
  {
    id: "tutorials",
    title: "Video tutorials",
    items: [
      {
        id: "unlock",
        q: "What do I get when I unlock a tutorial?",
        a: "The artist’s video, with timestamps to jump between steps when the artist adds them, and a list of every product and shade used in the look. Some artists add captions too. You pay once, and the tutorial stays in your library to rewatch whenever you like.",
      },
      {
        id: "verified",
        q: "What does the Verified badge mean?",
        a: "A learner who bought the tutorial ticked every item on their checklist after watching it, and reported no problem: the video plays all the way through, it’s in English with clear sound and a sharp picture, it shows the complete look from bare skin to finished, and every product is listed with its shade. Only video tutorials can have the badge. Verified tutorials are shown first on an artist’s page. Artists can’t pay for the badge, or for a better spot.",
      },
      {
        id: "tutorial-refund",
        q: "Can I get a refund on a tutorial?",
        a: "A tutorial opens as soon as you’ve paid, so once it’s unlocked it can’t be cancelled for a refund. You agree to this before you pay. After you buy it, we send you its checklist: you have 72 hours to tick it and tell us if anything’s missing. Our team looks into what you told us before the artist is paid: they may ask the artist to fix the tutorial, or refund you.",
        link: { href: "/terms#buying-tutorials", label: "Read the Terms" },
      },
      {
        id: "product-links",
        q: "Where do the product links go?",
        a: "To online stores that sell the product. We check that each link goes to the product the artist named.",
      },
    ],
  },
  {
    id: "sessions",
    title: "Live sessions",
    items: [
      {
        id: "what-happens",
        q: "What happens in a live session?",
        a: "You book a session for one of your artist’s looks, at its own length and price. They teach it in English, and the look is done on their own face, by them or by someone they work with, while you watch and ask questions as they go. Once they confirm, you get the look’s full product list, with shades and where to buy, so you can follow along. If the look takes longer than booked, they finish it anyway, at no extra cost to you. It’s recorded, so you can rewatch it from your library. Afterwards we send you its checklist, so you can tell us within 72 hours if anything was missing.",
      },
      {
        id: "cancel",
        q: "Can I cancel or move a live session?",
        a: `Up to 24 hours before it starts, you can move it once, to one of your artist’s free times, or cancel for a fee of ${CANCEL_PERCENT}% of the session price, plus processing fees and any applicable taxes, and get the rest back. Within 24 hours it can’t be moved or cancelled: if you can’t make it, or don’t join within 15 minutes of the start, your artist records the session for you to watch, and there’s no refund. If your artist can’t make it, they can ask for the times you’re free and pick one, or cancel. If you’re not free at another time, your booked time stands, and it’s up to them to keep it or cancel it. If they cancel, you get all your money back. The same goes if they don’t show when you join. If neither of you joins, or you told them you couldn’t make it and they don’t join, the session doesn’t go ahead, and you get back what you paid less the card processing fee and the service fee.`,
      },
      {
        id: "charged",
        q: "When am I charged for a live session?",
        a: "When you book, the full amount is reserved on your card, not charged. Your artist has 24 hours to confirm the time, and you’re charged only once they do. Until then, you can withdraw your booking for free from its page. If they can’t make it, it’s released and you can choose another time.",
      },
      {
        id: "artist-stops",
        q: "What happens to my request if the artist stops teaching live?",
        a: "It’s declined straight away, nothing is charged, and the amount reserved on your card is released. The same goes if the look comes off sale, or the artist is hidden or suspended, before they answer. Sessions they’ve already confirmed still go ahead.",
      },
      {
        id: "what-you-need",
        q: "What do I need to join?",
        a: "A phone, tablet or computer with a camera and microphone, and an up-to-date browser. There’s nothing to install. You can turn your camera off or mute yourself at any time. If you have trouble joining, tell us from the session’s page and our team will help.",
      },
    ],
  },
  {
    id: "paying",
    title: "Prices and paying",
    items: [
      {
        id: "cost",
        q: "How much does it cost?",
        a: "Seeing your matches is free. Each artist sets the price of their tutorials and live sessions, and you see the full price before you pay. If you live in Canada, GST/HST is added at checkout.",
      },
      {
        id: "how-pay",
        q: "How do I pay?",
        a: "By card, through Stripe. Prices are in US dollars. You’ll confirm your email address before your first payment. We only charge your card when you choose to pay, and refunds go back to the card you paid with.",
      },
      {
        id: "subscription",
        q: "Is there a subscription?",
        a: "No. You pay once for each tutorial you unlock and each live session you book, and nothing renews.",
      },
    ],
  },
  {
    id: "artists",
    title: "For makeup artists",
    items: [
      {
        id: "start-teaching",
        q: "I’m a makeup pro. How do I start teaching?",
        a: "Create an artist account and fill in your profile: how long you’ve been doing makeup, your styles and a short bio. Then add your looks: full looks, or parts like an eye look or a lip combo. Teach each one as a video tutorial, live, or both, each with its own price, and save it as a draft until it’s ready. Only full looks are used to match you with learners. Tutorials are in English, with clear sound and a sharp picture from a good camera. A tutorial earns the Verified badge when a learner who bought it confirms it had everything, and Verified tutorials are listed first.",
        link: { href: "/signup?role=expert", label: "Start teaching" },
      },
      {
        id: "own-face",
        q: "Do I have to do my own makeup?",
        a: "No. Every look you sell, as a tutorial or live, must be done on your own face, the one in your face profile photo, because that’s what learners are matched on. You can apply the makeup yourself, or someone else can apply it on you.",
      },
      {
        id: "earn",
        q: "How much do I earn?",
        a: "You set your own prices. From each tutorial or live session you sell, we deduct a 10% service fee and your share of the card processing fee (the learner pays the other share), and any taxes that apply: if you live in Canada, GST/HST on our fees. The rest is what you earn. Wise’s fee comes off each transfer to you.",
      },
      {
        id: "payouts",
        q: "How do I get paid?",
        a: `Through Wise, to a US bank account in your name, or to a Wise account if you don’t have a US bank account. Each sale is sent 72 hours after it (for a live session, after it ends and you’ve sent its checklist), unless the learner tells us something was wrong, and Wise’s fee comes off each transfer. A sale too small to cover the fee on its own goes with your next one. Before your first payout, and before you offer live sessions, you fill in your tax information on your Payouts page. To publish tutorials or offer live sessions, you also save a card on file there, for any fees you might owe: if you cancel a live session, a cancellation fee of ${CANCEL_PERCENT}% of the session price, plus processing fees, and if the learner joins a session and you don’t, a no-show fee of ${NO_SHOW_FEE_PERCENT}% of the session price, plus processing fees.`,
      },
      {
        id: "running-over",
        q: "What if a live session runs over?",
        a: "You finish the look. You set each look’s session length, from 30 minutes to 4 hours, and if the look takes longer you carry on until it’s done. The extra time isn’t paid, and the learner isn’t charged for it. We keep 30 minutes free after each of your sessions, so a little extra time doesn’t make you late for the next one. If a look often runs over, give it a longer session.",
      },
      {
        id: "change-look",
        q: "Can I change a look after someone buys or books it?",
        a: "Yes, at any time: its name, photos, products and prices. Learners who’ve already bought or booked it keep it as it was when they paid, on their receipt, and in a live session you teach it the way they booked it. The session’s page shows you that version. A tutorial’s video can’t be replaced once it’s bought, unless our team asks you to fix it.",
      },
      {
        id: "artist-face",
        q: "Who can see my face?",
        a: "Your face profile photo is only for matching, so learners never see it, and only a few of our staff can open it, when their work needs it. Everyone who visits sees your skin tone, undertone, skin type and features, on your profile and next to your looks, and the before and after photos of each look you publish, so learners can see how close your face is to theirs. Your measurements aren’t shown.",
      },
      {
        id: "affiliate",
        q: "Can I use my own affiliate links?",
        a: "No. Product links can’t earn you anything: affiliate, referral and discount codes are taken out, shortened and affiliate links are turned away, and links to a shop of your own aren’t allowed. We check that each link goes to the product you named.",
      },
    ],
  },
  {
    id: "app",
    title: "Using Blurbule",
    items: [
      {
        id: "is-there-an-app",
        q: "Is there an app?",
        a: "Blurbule works in the browser on any phone, tablet or computer. On your phone you can add it to your home screen, and it opens full screen like an app.",
      },
      {
        id: "contact",
        q: "How do I get in touch?",
        a: "Send us a message from the contact page and we’ll reply by email.",
        link: { href: "/contact", label: "Contact us" },
      },
    ],
  },
];

/** The six the home page asks, in its order: the questions people have before they start. */
const HOME_IDS = ["account", "photos", "how-matching", "cost", "cancel", "start-teaching"];

export const HOME_FAQ: FaqItem[] = HOME_IDS.map((id) => FAQ_GROUPS.flatMap((g) => g.items).find((i) => i.id === id)!);

/** The anchor a question opens at on /faq. */
export const faqAnchor = (item: FaqItem) => `q-${item.id}`;
