// Limits on what artists write and pick, shared by the forms (they count and cap as people type) and the actions
// that save them.

/** The shortest bio the artist profile takes. */
export const BIO_MIN = 40;
/** The longest: a couple of sentences, so an artist's page stays quick to read (the user's limit, 2026-12-11). */
export const BIO_MAX = 200;
/** How many "Styles you're known for" an artist can pick (the user's limit, 2026-12-11). */
export const STYLES_MAX = 3;
/** How many style tags one look can carry (the user's limit, 2026-12-11). */
export const LOOK_TAGS_MAX = 3;
/**
 * The longest name a look can have, so it reads at a glance on a card (the user, 2026-12-18: "consider character
 * limit"; it was 80). Lists show two lines of it and end a longer one with "…".
 */
export const LOOK_TITLE_MAX = 50;
