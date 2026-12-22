/**
 * Text from a form as it was typed. A browser sends each line break in a text box as two characters (CR LF) when a
 * form is submitted, while the box's own limit (maxLength) and our "N left" counters count one: without this, a
 * message that fits by the counter could be refused here, or lose its last few characters (2026-12-21). Every CR LF,
 * and any lone CR, becomes one LF before text is checked or saved.
 */
export const asTyped = (text: string) => text.replace(/\r\n?/g, "\n");

/** A form's fields as an object for a schema to check, with line breaks as typed (asTyped). Files are left as they are. */
export const formFields = (formData: FormData) =>
  Object.fromEntries([...formData.entries()].map(([name, value]) => [name, typeof value === "string" ? asTyped(value) : value]));
