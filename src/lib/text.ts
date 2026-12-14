/** "soft glam" → "Soft glam". Stored values stay lowercase; this is only for showing them. */
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "A 92%" but "An 87%": a percentage with the article it takes, by how the number sounds (eight, eleven, eighteen, eighty-). */
export const aPercent = (n: number) => `${n === 8 || n === 11 || n === 18 || (n >= 80 && n <= 89) ? "An" : "A"} ${n}%`;

/** A country name as it reads mid-sentence: "the United States", "the Philippines", but "Canada". */
export const inCountry = (name: string) =>
  /^(United |Czech Republic|Netherlands|Bahamas|Philippines|Dominican Republic)/.test(name) ? `the ${name}` : name;
