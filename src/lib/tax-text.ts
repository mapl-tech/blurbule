// The tax forms artists sign on the Payouts page before their first payout (the user, 2026-12-12: artists "provide
// accurate tax identification information"), as substitute forms: a W-9 for US persons, a W-8BEN for everyone else (an
// individual; companies outside the US contact us). The certifications are the IRS's own words, copied from the official
// forms (Form W-9, Rev. March 2024; Form W-8BEN, Rev. October 2021) and kept exactly as written. No imports, so the
// form and the server share them.

export const W9_VERSION = "Form W-9 (Rev. March 2024)";
export const W8BEN_VERSION = "Form W-8BEN (Rev. October 2021)";

/** Line 3a of the W-9, as the form lists it. */
export const W9_CLASSIFICATIONS: [code: string, label: string][] = [
  ["individual", "Individual/sole proprietor"],
  ["c_corp", "C corporation"],
  ["s_corp", "S corporation"],
  ["partnership", "Partnership"],
  ["trust", "Trust/estate"],
  ["llc", "LLC"],
  ["other", "Other"],
];

/** The LLC's tax classification on line 3a (C = C corporation, S = S corporation, P = Partnership). */
export const W9_LLC_CODES: [code: string, label: string][] = [
  ["C", "C = C corporation"],
  ["S", "S = S corporation"],
  ["P", "P = Partnership"],
];

export const W9_LLC_NOTE =
  "Note: Check the “LLC” box above and, in the entry space, enter the appropriate code (C, S, or P) for the tax classification of the LLC, unless it is a disregarded entity. A disregarded entity should instead check the appropriate box for the tax classification of its owner.";

/** Part II of the W-9, word for word. */
export const W9_CERTIFICATION = {
  intro: "Under penalties of perjury, I certify that:",
  items: [
    "1. The number shown on this form is my correct taxpayer identification number (or I am waiting for a number to be issued to me); and",
    "2. I am not subject to backup withholding because (a) I am exempt from backup withholding, or (b) I have not been notified by the Internal Revenue Service (IRS) that I am subject to backup withholding as a result of a failure to report all interest or dividends, or (c) the IRS has notified me that I am no longer subject to backup withholding; and",
    "3. I am a U.S. citizen or other U.S. person (defined below); and",
    "4. The FATCA code(s) entered on this form (if any) indicating that I am exempt from FATCA reporting is correct.",
  ],
  instructions:
    "Certification instructions. You must cross out item 2 above if you have been notified by the IRS that you are currently subject to backup withholding because you have failed to report all interest and dividends on your tax return. For real estate transactions, item 2 does not apply. For mortgage interest paid, acquisition or abandonment of secured property, cancellation of debt, contributions to an individual retirement arrangement (IRA), and, generally, payments other than interest and dividends, you are not required to sign the certification, but you must provide your correct TIN. See the instructions for Part II, later.",
};

/** The IRS's definition behind item 3 ("defined below" on its form), word for word. */
export const W9_US_PERSON = {
  intro: "Definition of a U.S. person. For federal tax purposes, you are considered a U.S. person if you are:",
  items: [
    "An individual who is a U.S. citizen or U.S. resident alien;",
    "A partnership, corporation, company, or association created or organized in the United States or under the laws of the United States;",
    "An estate (other than a foreign estate); or",
    "A domestic trust (as defined in Regulations section 301.7701-7).",
  ],
};

/** What the IRS asks a substitute W-9 to say just above its signature. */
export const IRS_CONSENT_LINE =
  "The IRS does not require your consent to any provision of this document other than the certifications required to avoid backup withholding.";

/** Part III of the W-8BEN, word for word. */
export const W8BEN_CERTIFICATION = {
  intro:
    "Under penalties of perjury, I declare that I have examined the information on this form and to the best of my knowledge and belief it is true, correct, and complete. I further certify under penalties of perjury that:",
  items: [
    "I am the individual that is the beneficial owner (or am authorized to sign for the individual that is the beneficial owner) of all the income or proceeds to which this form relates or am using this form to document myself for chapter 4 purposes;",
    "The person named on line 1 of this form is not a U.S. person;",
    "This form relates to: (a) income not effectively connected with the conduct of a trade or business in the United States; (b) income effectively connected with the conduct of a trade or business in the United States but is not subject to tax under an applicable income tax treaty; (c) the partner’s share of a partnership’s effectively connected taxable income; or (d) the partner’s amount realized from the transfer of a partnership interest subject to withholding under section 1446(f);",
    "The person named on line 1 of this form is a resident of the treaty country listed on line 9 of the form (if any) within the meaning of the income tax treaty between the United States and that country; and",
    "For broker transactions or barter exchanges, the beneficial owner is an exempt foreign person as defined in the instructions.",
  ],
  after: [
    "Furthermore, I authorize this form to be provided to any withholding agent that has control, receipt, or custody of the income of which I am the beneficial owner or any withholding agent that can disburse or make payments of the income of which I am the beneficial owner.",
    "I agree that I will submit a new form within 30 days if any certification made on this form becomes incorrect.",
  ],
  capacity: "I certify that I have the capacity to sign for the person identified on line 1 of this form.",
};
