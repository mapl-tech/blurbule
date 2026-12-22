// What artists tick off (the user, 2026-12-12: "before & after the video session is done or before & after tutorial is
// put up, there is a completion checklist to ensure that the artist is aware of all the information that must be
// included and that after the session is done, all the checklist items were addressed"). Drafted from the terms, for
// the user to change. Only look-kinds.ts is imported, which imports nothing, so forms can show them. Changing the
// wording? Raise CHECKLIST_VERSION: what each artist ticked is kept as it was shown to them.
import { lookSpan } from "./look-kinds";

// 2: the 'elsewhere' line reworded, the live 'time' lines now say the artist finishes the look, and the tutorial's
// 'brands' line (paid or gifted products) taken out (the user, 2026-12-15).
// 3: the before-session 'time' line reworded to sound friendlier (the user, 2026-12-15: "try to stay within time, make
// sure the look is done and questions answered before the end of the session, stay within time as an extra time taken
// is unpaid. only paid for the time allocated for the session").
// 4: the 'complete' lines say the look is done on the artist's face, by them or someone else, and the 'products'
// lines no longer say the artist uses each one (the user, 2026-12-15: "the makeup look has to be done on the person
// whose face was uploaded. however someone else can do the makeup on that same face").
// 5: a tutorial's 'complete' lines name what the look covers, like "the complete lip combo … from bare lips to finished"
// (the user, 2026-12-17: "The bare-skin-to-finished checklist wording excludes partial looks"; tutorialChecklist).
// 6: a live session's 'complete' lines name what the look covers too, like "the complete lip combo" (partial looks are
// taught live as well: the user, 2026-12-12; sessionBeforeChecklist and the rest), and the learner's 'time' line reads
// more simply (text audit 2026-12-18, P4).
// 7: the artist's before-session list has a 'record' line: they press Start recording and Stop recording in the session
// room (the user, 2026-12-18), and record it for a learner who doesn't join.
// 8: the 'complete' lines are the same for every kind of look, "the complete look … from bare to finished" (the user,
// 2026-12-19: "make generic like 'It shows the complete look on the artist’s face, from bare to finished.'"; look-kinds.ts).
// 9: the live sessions' 'complete' lines say "from bare to finished" too, as the tutorials' do (proofread, 2026-12-19),
// and the artist's lists end with their sign-off that a refund for anything they miss is theirs (the user, 2026-12-13:
// "artists sign off that they're responsible for refunds when their tutorials/sessions don't meet the minimum standard").
export const CHECKLIST_VERSION = 9;

export type ChecklistItem = { id: string; text: string };

/**
 * A tutorial's video: ticked to publish the look, and again before each change to a look on sale, a new video or anything
 * else (the user, 2026-12-15; EditChecklist.tsx).
 */
export const TUTORIAL_CHECKLIST: readonly ChecklistItem[] = [
  { id: "english", text: "It’s spoken in English, and my voice is clear and easy to hear." },
  { id: "camera", text: "It’s filmed with a good camera, so the picture is sharp and well lit." },
  { id: "complete", text: "It shows the complete look done on my face (the one in my face photo), from bare to finished." },
  { id: "products", text: "Every product used in it is in my product list, with its shade." },
  { id: "own", text: "I made it, and I have the right to use everything in it, music included." },
  { id: "elsewhere", text: "It doesn’t contain any handles, links, watermarks or contact details." },
  { id: "refunds", text: "If it doesn’t meet everything on this list, I’m responsible for the learner’s refund: I’m not paid for that sale, and I pay the card processing fee." },
];

/**
 * A tutorial's checklist for a look of this kind (lib/look-kinds.ts lookSpan): its 'complete' line is "the complete
 * look … from bare to finished" for every kind since 2026-12-19. The ids are the same for every kind.
 */
export function tutorialChecklist(kind: string | null | undefined): readonly ChecklistItem[] {
  const { noun, bare } = lookSpan(kind);
  return TUTORIAL_CHECKLIST.map((i) =>
    i.id === "complete" ? { ...i, text: `It shows the complete ${noun} done on my face (the one in my face photo), from ${bare} to finished.` } : i,
  );
}

/** Before a live session: the artist reads it and says they're ready, and only then can they join. */
export const SESSION_BEFORE_CHECKLIST: readonly ChecklistItem[] = [
  { id: "english", text: "Teach in English, from a quiet spot, so you’re clear and easy to hear." },
  { id: "camera", text: "Use a good camera, with your face well lit and in focus." },
  { id: "products", text: "Have every product for the look ready, and name each one, with its shade, as it’s used." },
  { id: "complete", text: "Have the complete look done on your face, from bare to finished (by you or someone else), and answer the learner’s questions as you go." },
  { id: "record", text: "Press Start recording in the session room when you begin the look, and Stop recording once it’s finished, so the learner can rewatch it. If they don’t join, record it for them all the same." },
  { id: "time", text: "Try to stay within the booked time: make sure the look is done and the learner’s questions are answered before the session ends. You’re paid for the booked time only, so any extra time isn’t paid." },
  { id: "here", text: "Keep it on Blurbule: no contact details, social media or payments outside it." },
  { id: "refunds", text: "If the session doesn’t meet everything on this list, you’re responsible for the learner’s refund: you’re not paid for it, and you pay the card processing fee." },
];

/** After a live session: the artist ticks what they did and sends it. Their pay for the session waits for it. */
export const SESSION_AFTER_CHECKLIST: readonly ChecklistItem[] = [
  { id: "english", text: "I taught in English, with clear sound and a good camera." },
  { id: "complete", text: "The complete look was done on my face, from bare to finished." },
  { id: "products", text: "I named every product used, with its shade." },
  { id: "questions", text: "I answered the learner’s questions." },
  { id: "time", text: "I stayed for the whole booked time, and until the look was finished." },
  { id: "here", text: "I kept everything on Blurbule: no contact details or payments outside it." },
];

/**
 * What a learner checks after buying a tutorial (the user, 2026-12-12: "a checklist should also be sent to the learner
 * after they purchase and they have 72h to complete and let us know if something is missing"): the artist's own items,
 * as the learner sees them. Anything not ticked goes to our team as a problem (lib/learner-checks.ts).
 */
export const LEARNER_TUTORIAL_CHECKLIST: readonly ChecklistItem[] = [
  { id: "plays", text: "The video plays all the way through." },
  { id: "english", text: "It’s in English, and the artist is clear and easy to hear." },
  { id: "camera", text: "The picture is sharp and well lit." },
  { id: "complete", text: "It shows the complete look on the artist’s face, from bare to finished." },
  { id: "matches", text: "It’s the look its page showed." },
  { id: "products", text: "Every product used is in its shopping list, with its shade." },
  { id: "elsewhere", text: "It doesn’t contain any handles, links, watermarks or contact details." },
  { id: "else", text: "Nothing else was wrong." },
];

/** What a learner checks after buying a tutorial of a look of this kind: its 'complete' line names what the look covers. */
export function learnerTutorialChecklist(kind: string | null | undefined): readonly ChecklistItem[] {
  const { noun, bare } = lookSpan(kind);
  return LEARNER_TUTORIAL_CHECKLIST.map((i) =>
    i.id === "complete" ? { ...i, text: `It shows the complete ${noun} on the artist’s face, from ${bare} to finished.` } : i,
  );
}

/**
 * What a learner checks after a live session (the user, 2026-12-12: "the learner should also receive a checklist that
 * they complete after the session is done and they have 72h to report if something was missing or checklist items not
 * complete"): what the artist ticks after it, as the learner saw it.
 */
export const LEARNER_SESSION_CHECKLIST: readonly ChecklistItem[] = [
  { id: "time", text: "The artist was on time and stayed for the whole booked time, until the look was finished." },
  { id: "english", text: "They taught in English, and I could see and hear them clearly." },
  { id: "complete", text: "The complete look was done on the artist’s face, from bare to finished." },
  { id: "products", text: "They named every product used, with its shade." },
  { id: "questions", text: "They answered my questions." },
  { id: "here", text: "They kept everything on Blurbule: they didn’t ask for my contact details, or for payment outside it." },
  { id: "else", text: "Nothing else was wrong." },
];

/**
 * A session the learner wasn't at, so the artist recorded it for them (the user, 2026-12-13): the learner checks the
 * recording, and nobody is asked about the learner's questions.
 */
export const LEARNER_RECORDING_CHECKLIST: readonly ChecklistItem[] = [
  { id: "time", text: "The recording runs to the end of the session." },
  { id: "english", text: "It’s in English, and I can see and hear the artist clearly." },
  { id: "complete", text: "The complete look was done on the artist’s face, from bare to finished." },
  { id: "products", text: "They named every product used, with its shade." },
  { id: "here", text: "They kept everything on Blurbule: no contact details, and no asking for payment outside it." },
  { id: "else", text: "Nothing else was wrong." },
];
export const SESSION_AFTER_RECORDED_CHECKLIST: readonly ChecklistItem[] = SESSION_AFTER_CHECKLIST.filter((i) => i.id !== "questions");

/**
 * A live session's checklists for a look of this kind (lib/look-kinds.ts lookSpan): their 'complete' line says "the
 * complete look" for every kind, as the tutorial's do. The ids are the same for every kind. `recorded`: the learner
 * wasn't there, so the artist recorded it for them.
 */
export function sessionBeforeChecklist(kind: string | null | undefined): readonly ChecklistItem[] {
  const { noun } = lookSpan(kind);
  return SESSION_BEFORE_CHECKLIST.map((i) =>
    i.id === "complete" ? { ...i, text: `Have the complete ${noun} done on your face, from bare to finished (by you or someone else), and answer the learner’s questions as you go.` } : i,
  );
}
export function sessionAfterChecklist(kind: string | null | undefined, recorded = false): readonly ChecklistItem[] {
  const { noun } = lookSpan(kind);
  return (recorded ? SESSION_AFTER_RECORDED_CHECKLIST : SESSION_AFTER_CHECKLIST).map((i) =>
    i.id === "complete" ? { ...i, text: `The complete ${noun} was done on my face, from bare to finished.` } : i,
  );
}
export function learnerSessionChecklist(kind: string | null | undefined, recorded = false): readonly ChecklistItem[] {
  const { noun } = lookSpan(kind);
  return (recorded ? LEARNER_RECORDING_CHECKLIST : LEARNER_SESSION_CHECKLIST).map((i) =>
    i.id === "complete" ? { ...i, text: `The complete ${noun} was done on the artist’s face, from bare to finished.` } : i,
  );
}

/** What the publish card says while a look's video isn't ticked off: the studio page links it to the checklist. */
export const CHECKLIST_PROBLEM = "Tick the checklist for your video.";

/**
 * What the publish card says while a look's timestamps were saved for an earlier video (lib/snapshots.ts
 * chaptersToCheck): the studio page links it to them.
 */
export const CHAPTERS_PROBLEM = "Check your timestamps against your new video, then save them.";

/** The longest note an artist can add to their after-session checklist. */
export const CHECKLIST_NOTE_MAX = 600;
