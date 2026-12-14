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
