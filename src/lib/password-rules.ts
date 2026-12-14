/**
 * What a new password needs (the user's choice, 2026-12-11): at least 8 characters, with a capital, a lowercase letter,
 * a number and a symbol. The checklist under the field ticks each one off as people type (NewPasswordField), and the
 * server checks again wherever a password is set: signing up, resetting it and changing it. Letters with accents count
 * as letters, and anything that isn't a letter or a number counts as a symbol, a space included. Passwords set before
 * the rule still work.
 */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;

export const PASSWORD_RULES = [
  { key: "length", label: `At least ${PASSWORD_MIN} characters`, need: `at least ${PASSWORD_MIN} characters`, test: (p: string) => [...p].length >= PASSWORD_MIN },
  { key: "upper", label: "A capital letter", need: "a capital letter", test: (p: string) => /\p{Lu}/u.test(p) },
  { key: "lower", label: "A lowercase letter", need: "a lowercase letter", test: (p: string) => /\p{Ll}/u.test(p) },
  { key: "number", label: "A number", need: "a number", test: (p: string) => /\p{Nd}/u.test(p) },
  { key: "symbol", label: "A symbol, like ! or #", need: "a symbol, like ! or #", test: (p: string) => /[^\p{L}\p{N}]/u.test(p) },
] as const;

/** For password managers that make up passwords (Safari's, for one): make one that meets the rules. */
export const PASSWORD_MANAGER_RULES = `minlength: ${PASSWORD_MIN}; required: lower; required: upper; required: digit; required: special;`;

/** What the password still needs, as one sentence ("Your password needs a number and a symbol."), or null if none. */
export function passwordProblem(password: string): string | null {
  if (!password) return "Choose a password.";
  if (password.length > PASSWORD_MAX) return `Keep it under ${PASSWORD_MAX} characters.`;
  const needs = PASSWORD_RULES.filter((r) => !r.test(password)).map((r) => r.need);
  if (!needs.length) return null;
  const list = needs.length === 1 ? needs[0] : `${needs.slice(0, -1).join(", ")} and ${needs[needs.length - 1]}`;
  return `Your password needs ${list}.`;
}
