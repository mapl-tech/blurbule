/**
 * Every question on /faq, grouped by topic, in the order people tend to ask them; an answer is only ever written
 * once (the home page's six moved back here alone, the user, 2026-12-20). Each answer must match what the site really does and what the
 * Terms and Privacy Policy say; change them together.
 */

// Fees an artist might owe are named by their percentages, never in dollars (the user, 2026-12-15: "keep this simple,
// it shouldnt have exact numbers, percentages and stuff are fine"); taken from the fee rules, so they always match.
import { ARTIST_SERVICE_PERCENT, CANCEL_PERCENT, LEARNER_EARLY_FEE_WORDS, LEARNER_LATE_FEE_WORDS } from "./booking-rules";
import { FREE_LOOKS, SPOT_BUNDLE_WORDS, SPOT_PRICE_WORDS } from "./look-spot-rules";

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
        a: "It stays private: artists and other learners never see your photo or your results. Artists’ face profile photos stay private too: what you see are the before and after photos they take for each look.",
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
        a: "The artist’s video, with timestamps to jump between steps when the artist adds them, and a list of every product and shade used in the look. Some artists add captions too. It plays uninterrupted, with no ads. You pay once, and the tutorial stays in your library to rewatch whenever you like.",
      },
      {
        id: "verified",
        q: "What does the Verified badge mean?",
        a: "A learner who bought the tutorial ticked every item on their checklist after watching it and reported no problem, or our team checked it against the same checklist: the video plays all the way through, it’s in English with clear sound and a sharp picture, it shows the complete look from bare to finished, and every product is listed with its shade. Only video tutorials can have the badge. Verified tutorials are shown first on an artist’s page. Artists can pay for our team’s check, but only a tutorial that meets every item passes: nobody can buy the badge itself, or a better spot.",
      },
      {
        id: "tutorial-refund",
        q: "Can I get a refund on a tutorial?",
        a: "A tutorial opens as soon as you’ve paid, so once it’s unlocked it can’t be cancelled for a refund. You agree to this before you pay. After you buy it, we send you its checklist: you have 72 hours to tick it and tell us if anything’s missing. Once it’s sent with everything ticked, or if you don’t send it within 72 hours, the artist is paid, and you can’t report a problem with the tutorial later. If something’s missing, our team looks into it before the artist is paid: they may ask the artist to fix the tutorial, or refund you. Tutorials and live sessions aren’t promised to be perfect: if one meets every item on its checklist, small mistakes aren’t refunded, and our team looks at every report case by case.",
        link: { href: "/terms#buying-tutorials", label: "Read the Terms" },
      },
      {
        id: "product-links",
        q: "Where do the product links go?",
        a: "To online stores that sell the product. We check links against the product the artist named, and the ones we’ve confirmed show “Link verified”.",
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
        a: "You book a session for one of your artist’s looks, at its own length and price. They teach it in English, one to one on a video call, and the look is done on their face, by them or by someone they work with, while you watch and ask questions as they go. Once the session is over, you get the look’s full product list, with shades and where to buy. If the look takes longer than booked, they finish it anyway, at no extra cost to you. Your artist records it, so you can rewatch it from your library. Afterwards we send you its checklist, so you can tell us within 72 hours if anything was missing. If you don’t send it by then, we take it that nothing was.",
      },
      {
        id: "cancel",
        q: "Can I cancel or move a live session?",
        a: `More than 24 hours before it starts, you can move it once, to one of your artist’s free times, or cancel and get back what you paid, less ${LEARNER_EARLY_FEE_WORDS}, the card processing fee and any applicable taxes on them. Within 24 hours it can’t be moved, but you can have your artist record the session for you to watch whenever you like, with no refund, or cancel and get back what you paid, less ${LEARNER_LATE_FEE_WORDS}, the card processing fee and any applicable taxes on them. If you don’t join within 15 minutes of the start, your artist records it for you, with no refund. If your artist can’t make it, they can ask for the times you’re free and pick one, or cancel. If you’re not free at another time, your booked time stands, and it’s up to them to keep it or cancel it. If they cancel, at any time, you get all your money back. The same goes if they don’t show when you join. If neither of you joins, or you asked for a recording and they don’t join, or nothing is recorded for you, the session doesn’t go ahead, and you get back what you paid, less ${LEARNER_EARLY_FEE_WORDS}, the card processing fee and any applicable taxes on them.`,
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
        a: "Seeing your matches is free. Each artist sets the price of their tutorials and live sessions. The card processing fee and any applicable taxes are added at checkout.",
      },
      {
        id: "how-pay",
        q: "How do I pay?",
        a: "By card, through Stripe. Prices are in US dollars. You’ll confirm your email address before your first payment. We only charge your card when you choose to pay, and refunds go back to the card you paid with.",
      },
      {
        id: "subscription",
        q: "Is there a subscription?",
        a: `Not for learners: you pay once for each tutorial you unlock and each live session you book, and nothing renews. Artists publish their first ${FREE_LOOKS} looks for free, and each look above that takes a look spot, from ${SPOT_PRICE_WORDS} a month.`,
      },
      {
        id: "ads",
        q: "Are there ads?",
        a: "No. Tutorials and live sessions play uninterrupted, with no ads, and so do their replays.",
      },
    ],
  },
  {
    id: "tries",
    title: "Tries",
    items: [
      {
        id: "what-are-tries",
        q: "What are Tries?",
        a: "Photos learners post on a look’s page to show how it turned out on them. Members can heart them and comment, and the look’s artist can reply with a tip.",
      },
      {
        id: "who-can-post",
        q: "Who can post a Try?",
        a: "Learners who unlocked the look, by buying its tutorial or having a live session for it. You can post up to 10 a day.",
      },
      {
        id: "who-sees-tries",
        q: "Who can see my Try?",
        a: "Only signed-in Blurbule members, on the look’s page. If your note or a comment names what’s in the tutorial, like a product or a step, only people who unlocked the look see that part. People who aren’t signed in can’t see it, and nor can anyone you’ve blocked. We never use Try photos for matching.",
      },
      {
        id: "delete-try",
        q: "Can I delete a Try?",
        a: "Anytime. Tap the three dots on it and choose Delete. Its photo, hearts and comments go for good.",
      },
      {
        id: "unkind-comment",
        q: "Someone left an unkind comment. What can I do?",
        a: "Tap the three dots on it to report it or block them. Our team reads every report and decides what to hide. On your own Try, you can also remove comments or turn them off.",
        link: { href: "/community-rules", label: "Read the community rules" },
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
        a: "Create an artist account and fill in your profile: how long you’ve been doing makeup, your styles and a short bio. Then add your looks: full looks, or parts like an eye look or a lip combo. Teach each one as a video tutorial, live, or both, each with its own price, and save it as a draft until it’s ready. Only full looks are used to match you with learners. Tutorials are in English, with clear sound and a sharp picture from a good camera. A tutorial earns the Verified badge when a learner who bought it confirms it had everything, or when our team checks it and finds everything there. Verified tutorials are listed first.",
        link: { href: "/for-artists", label: "Start teaching" },
      },
      {
        // The user, 2026-12-18: "teach from the comfort of your home" / "make money straight from your couch", then "shouldnt be exact and redundant, use common sense and creativty": each place says it its own way.
        id: "from-home",
        q: "Do I need a studio?",
        a: "No. Your living room will do nicely, couch included. Film your tutorials and join your live sessions wherever you like, as long as the picture is sharp and the sound is clear. For live sessions, you’ll also need a steady internet connection.",
      },
      {
        id: "own-face",
        q: "Do I have to do my own makeup?",
        a: "No. Every look you sell, as a tutorial or live, must be done on your face, the one in your face profile photo, because that’s what learners are matched on. You can apply the makeup yourself, or someone else can apply it on you.",
      },
      {
        id: "earn",
        q: "How much do I earn?",
        a: `You set your own prices. From each tutorial or live session you sell, we deduct a ${ARTIST_SERVICE_PERCENT}% platform fee and your share of the card processing fee (the learner pays the other share), and any applicable taxes on our fees. The rest is what you earn. Wise’s fee comes off each transfer to you.`,
      },
      {
        id: "payouts",
        q: "How do I get paid?",
        a: `Through Wise, to an account in your name. You choose where: a bank account, in your own currency, like Canadian dollars or euros, which Wise changes your earnings into at the mid-market rate (what arrives depends on the rate that day), or in US dollars at a US bank; or a Wise account, in US dollars, which may cost less than being paid in another currency. Each sale is sent once the learner sends its checklist with everything ticked, or 72 hours after it if they don’t send one (for a live session, once it’s over and you’ve sent your checklist too), unless the learner tells us something was wrong, and Wise’s fee comes off each transfer. A sale too small to cover the fee on its own goes with your next one. Fill in your tax information on your Payouts page too: until it’s in, learners can’t find your looks and we can’t pay you out. To publish tutorials or offer live sessions, you also save a card on file there, for anything you might owe: if you cancel a live session, the card processing fee that refunding the learner costs us and the cost of charging your card, or within 24 hours of it, a late cancellation fee of ${CANCEL_PERCENT}% of the price you set for the session, plus the card processing fee and what charging your card costs; if the learner joins a session and you don’t, a no-show fee, the same as a late cancellation fee; look spots, for your looks above the free 3; and our team’s check of a tutorial, when you ask for one. Any applicable taxes are added to each. Anything the card doesn’t cover comes off your future earnings.`,
      },
      {
        id: "look-spots",
        q: "Does it cost anything to list my looks?",
        a: `Your first ${FREE_LOOKS} published looks are free, and a look you teach both as a tutorial and live counts as 2. Drafts are free: you can have one at a time, so publish or delete it to start another. Each look above 3 takes a look spot: from ${SPOT_PRICE_WORDS} a month, or less each in bundles (${SPOT_BUNDLE_WORDS}), charged to your card on file with the card processing fee and any applicable taxes. Any number costs the same a month as in the Blurbule app, and you see the price before you pay. Look spots renew on the same date each month for each look above 3 you have then, and we remind you 3 days before. They aren’t refunded, used or not. To stop paying for a look, cancel its renewal on your Looks page: it stays until they renew, then it’s deleted. Learners who bought or booked it keep it. If a renewal can’t be charged, it’s owed, your newest looks above 3 are hidden until it’s paid, and they’re deleted if it’s still unpaid when the next month starts.`,
      },
      {
        id: "team-check",
        q: "Can your team check my tutorial for the Verified badge?",
        a: "Yes. A Verified badge gives learners more confidence to buy your look, and you don’t have to wait for a learner’s checklist. Open a published tutorial in your studio and choose to have it checked: it’s $2.59, charged to your card on file with the card processing fee and any applicable taxes. Our team watches it and ticks the same checklist learners do. If every item is met, it gets the badge. If not, we tell you what to change, and check it again for free once you ask. While a check is waiting for us, or for your changes, learners’ checklists don’t give it the badge: only our check can. The badge goes with the video, so a new video needs its own check or a learner’s fully ticked checklist. A check isn’t refunded, even if you delete the look before it’s checked.",
      },
      {
        id: "running-over",
        q: "What if a live session runs over?",
        a: "You finish the look. You set each look’s session length, from 30 minutes to 4 hours, and if the look takes longer you carry on until it’s done. The extra time isn’t paid, and the learner isn’t charged for it. We keep 30 minutes free after each of your sessions, so a little extra time doesn’t make you late for the next one. If a look often runs over, give it a longer session.",
      },
      {
        id: "change-look",
        q: "Can I change a look after someone buys or books it?",
        a: "Yes, at any time: its name, photos, products and prices. Learners who’ve already bought or booked it keep it as it was when they paid, on their receipt, and in a live session you teach it the way they booked it. The session’s page shows you that version. You can put up a new tutorial video at any time too: learners who already bought it keep the video they bought, and new learners get the new one. A fix our team asks you for goes to everyone who bought the video being fixed.",
      },
      {
        id: "artist-face",
        q: "Who can see my face?",
        a: "Your face profile photo is only for matching, so learners never see it. Learners see your skin tone, undertone, skin type and features, on your profile and next to your looks, and the before and after photos of each look you publish, so they can see how close your face is to theirs. Anyone can share a link to a published look: wherever it goes, its preview shows the look’s after photo, its name and your first name, and so does the page it opens for someone who hasn’t added a face photo.",
      },
      {
        id: "affiliate",
        q: "Can I use my own affiliate links?",
        a: "No. We take any affiliate, referral or discount code out of your links for you, and shortened and affiliate links are turned away. You can link to your own online store, if that’s where you got the product. We check each link against the product you named, and learners see “Link verified” on the ones we’ve confirmed.",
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

/** The anchor a question opens at on /faq. */
export const faqAnchor = (item: FaqItem) => `q-${item.id}`;
