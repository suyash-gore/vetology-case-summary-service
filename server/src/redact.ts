// PRIVACY LAYER: decides exactly what the AI model is allowed to see.

// The row as stored in SQLite (only the fields this file needs).
export type CaseForModel = {
  species: string;
  owner_name: string;
  owner_phone: string;
  radiology_findings: string;
};

// The ONLY data the model ever receives.
export type ModelInput = {
  species: string;
  findings: string;
};

const REMOVED_NAME = "[owner name removed]";
const REMOVED_PHONE = "[phone removed]";

// Dash look-alikes seen in copied or word-processed text: hyphen U+2010,
// non-breaking hyphen U+2011, figure dash U+2012, en dash U+2013, em dash U+2014,
// horizontal bar U+2015, minus sign U+2212, small hyphen-minus U+FE63 and
// full-width hyphen-minus U+FF0D. (Inside a regex character class.)
const UNICODE_DASHES = "\\u2010-\\u2015\\u2212\\uFE63\\uFF0D";

// Escapes characters that have a special meaning inside a regular expression,
// so a name like "O'Brien (Jr.)" is matched literally.
function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ---------------------------------------------------------------------------
// Tier 1a: the owner's NAME
// ---------------------------------------------------------------------------
// Names are compared in a "folded" form: lower case, accents removed, every
// apostrophe look-alike turned into ' and every dash look-alike into -.
// Folding keeps each character one-for-one, so a match position in the folded
// text is the same position in the original text.

const APOSTROPHES = /['\u2018\u2019\u02BC\u2032`\u00B4]/;
const DASHES = new RegExp(`[\\-${UNICODE_DASHES}]`);

function foldChar(ch: string): string {
  if (APOSTROPHES.test(ch)) return "'";
  if (DASHES.test(ch)) return "-";
  const lower = ch.toLowerCase();
  const base = lower.normalize("NFD").replace(/\p{M}/gu, "");
  if (base.length === ch.length) return base;
  return lower.length === ch.length ? lower : ch;
}

function foldText(text: string): string {
  return Array.from(text, foldChar).join("");
}

// Short name parts (2 characters, such as "Li" or "Ng") are only removed when a
// title comes first ("Mr Li"). Removing them everywhere would damage ordinary
// words. Longer parts are removed wherever they appear as whole words.
const TITLE = "(?:mr|mrs|ms|miss|mx|dr|prof)";
const WORD_START = "(?<![\\p{L}\\p{N}_])";
const WORD_END = "(?![\\p{L}\\p{N}_])";

type Range = [number, number]; // [start, end) positions in the text

// Finds every place the owner's name appears in `text`.
function findNameRanges(text: string, ownerName: string): Range[] {
  const folded = foldText(text);
  const name = foldText(ownerName).trim();
  if (name === "") return [];

  const words = name.split(/\s+/).filter(Boolean);
  const longTokens = new Set<string>(); // 3+ characters: removed anywhere
  const shortTokens = new Set<string>(); // 2 characters: removed after a title
  const addToken = (raw: string) => {
    const token = raw.replace(/^['-]+|['-]+$/g, "");
    if (token.length >= 3) longTokens.add(token);
    else if (token.length === 2) shortTokens.add(token);
  };

  for (const word of words) {
    addToken(word); // "o'brien", "smith-jones"
    addToken(word.replace(/['-]/g, "")); // "obrien", "smithjones"
    for (const part of word.split(/['-]+/)) addToken(part); // "brien", "smith", "jones"
  }

  const ranges: Range[] = [];

  // The whole name, with flexible spacing between the words.
  const full = words.map(escapeRegex).join("\\s+");
  const fullRegex = new RegExp(`${WORD_START}${full}${WORD_END}`, "gu");
  for (const m of folded.matchAll(fullRegex)) ranges.push([m.index!, m.index! + m[0].length]);

  for (const token of longTokens) {
    const regex = new RegExp(`${WORD_START}${escapeRegex(token)}${WORD_END}`, "gu");
    for (const m of folded.matchAll(regex)) ranges.push([m.index!, m.index! + m[0].length]);
  }

  for (const token of shortTokens) {
    const regex = new RegExp(
      `${WORD_START}${TITLE}\\.?\\s+(${escapeRegex(token)})${WORD_END}`,
      "gud"
    );
    for (const m of folded.matchAll(regex)) ranges.push(m.indices![1] as Range);
  }

  return ranges;
}

// Merges overlapping ranges and replaces each one with `replacement`.
function replaceRanges(text: string, ranges: Range[], replacement: string): string {
  if (ranges.length === 0) return text;
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const merged: Range[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  let out = "";
  let position = 0;
  for (const [start, end] of merged) {
    out += text.slice(position, start) + replacement;
    position = end;
  }
  return out + text.slice(position);
}

// ---------------------------------------------------------------------------
// Tier 1b: the owner's stored PHONE NUMBER (guaranteed removal)
// ---------------------------------------------------------------------------
// The stored number is compared by its DIGITS only, so "(555) 010-0102",
// "555/010/0102" and "5550100102" are all the same number. This does not
// depend on how the number was formatted, how long it is, or what it looks
// like, so it never relies on the generic phone heuristic below.

// Value (0-9) of any Unicode decimal digit: digits come in runs of ten.
function digitValue(ch: string): number {
  const code = ch.codePointAt(0)!;
  let start = code;
  while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--;
  return (code - start) % 10;
}

// All digits of a string as ASCII digits, with the position of each in the text.
function digitsWithPositions(text: string): { digits: string; positions: number[] } {
  let digits = "";
  const positions: number[] = [];
  let index = 0;
  for (const ch of text) {
    if (/\p{Nd}/u.test(ch)) {
      digits += String(digitValue(ch));
      positions.push(index);
    }
    index += ch.length;
  }
  return { digits, positions };
}

// Anything that can sit between the digits of a phone number.
const NUMBER_SPAN = new RegExp(
  `[+\\uFF0B]?\\p{Nd}(?:[\\p{Nd}\\s().\\-/_\\u00B7\\u2022${UNICODE_DASHES}]*\\p{Nd})?`,
  "gu"
);

function findStoredPhoneRanges(text: string, ownerPhone: string): Range[] {
  const stored = digitsWithPositions(ownerPhone).digits;
  if (stored.length < 5) return []; // too short to match safely

  // The full number, and the national part when a country code was stored.
  const variants = [stored];
  if (stored.length > 10) variants.push(stored.slice(-10));
  if (stored.startsWith("00")) variants.push(stored.slice(2));
  variants.sort((a, b) => b.length - a.length);

  const ranges: Range[] = [];
  for (const span of text.matchAll(NUMBER_SPAN)) {
    const { digits, positions } = digitsWithPositions(span[0]);
    for (const variant of variants) {
      let from = digits.indexOf(variant);
      if (from === -1) continue;
      while (from !== -1) {
        const start = span.index! + positions[from];
        const lastDigit = positions[from + variant.length - 1];
        const lastChar = String.fromCodePoint(span[0].codePointAt(lastDigit)!);
        let end = span.index! + lastDigit + lastChar.length;
        let s = start;
        // Take in a "(" or "+" written directly before the number, and the
        // closing ")" when the number opened with one.
        const around = text.slice(s, end);
        const open = (around.match(/\(/g) ?? []).length;
        const close = (around.match(/\)/g) ?? []).length;
        if (close > open && text[s - 1] === "(") s--;
        if (open > close && text[end] === ")") end++;
        if (text[s - 1] === "+" || text[s - 1] === "\uFF0B") s--;
        ranges.push([s, end]);
        from = digits.indexOf(variant, from + variant.length);
      }
      break; // the longest matching variant is enough for this span
    }
  }
  return ranges;
}

// ---------------------------------------------------------------------------
// Tier 2: dates and phone-LIKE numbers belonging to someone else
// ---------------------------------------------------------------------------
// Clinical text is full of numbers that are not phone numbers: measurements,
// ranges ("9.7-10.5"), lists ("12 14 16 18 mm") and dates. The generic phone
// search therefore works in three steps:
//   1. cut the text around genuine calendar dates (dates are never phones),
//   2. find runs of digits joined by spaces, dots, dashes or brackets,
//   3. classify each run by its STRUCTURE (digit count, grouping, decimals,
//      a following unit, a "call"/"phone" cue) and redact only phone-shaped runs.

const DATE_SEP = `[\\-./${UNICODE_DASHES}]`;
const UNICODE_DASH_CLASS = `[${UNICODE_DASHES}]`;
const DATE_FORMS = [
  // 2026-12-01, 2026.12.01, 2026/12/01 (year first, 1-2 digit month and day)
  `(?:19|20)\\d{2}${DATE_SEP}\\d{1,2}${DATE_SEP}\\d{1,2}`,
  // 15.1.2026, 01.12.2026, 01.12.26 (day first, dots)
  `\\d{1,2}\\.\\d{1,2}\\.(?:(?:19|20)\\d{2}|\\d{2})`,
  // 12/01/2026 (slashes)
  `\\d{1,2}\\/\\d{1,2}\\/(?:19|20)\\d{2}`,
  // 01-12-2026 with a Unicode dash (ASCII hyphens are left to the phone rules)
  `\\d{1,2}${UNICODE_DASH_CLASS}\\d{1,2}${UNICODE_DASH_CLASS}(?:19|20)\\d{2}`,
  // 20261201 (compact)
  `(?:19|20)\\d{6}`
];

// What a date looks like. Used to spot impossible dates such as 2026-02-31:
// they are not dates, so they stay subject to phone redaction.
const DATE_SHAPE = new RegExp(DATE_FORMS.join("|"));

// A date counts only as a whole token: it must not touch other digits, a
// "+", "." or "-" before it, nor a digit, "-", "/" or ".digit" after it.
// The single capture group makes String.split() keep the dates in its result.
const DATE_SPLITTER = new RegExp(
  `((?<![\\d+.\\-/])(?:${DATE_FORMS.join("|")})(?![\\d\\-/]|\\.\\d))`
);

function isValidDay(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

// Checks that a candidate found by DATE_SPLITTER is a REAL calendar date.
// It builds the date and checks that JavaScript did not roll it over into the
// next month, which rejects 2026-02-31 or 29.02.2025 and applies leap years.
function isRealCalendarDate(candidate: string): boolean {
  let m: RegExpMatchArray | null;

  if ((m = candidate.match(new RegExp(`^((?:19|20)\\d{2})${DATE_SEP}(\\d{1,2})${DATE_SEP}(\\d{1,2})$`)))) {
    return isValidDay(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if ((m = candidate.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})$/))) {
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return isValidDay(year, Number(m[2]), Number(m[1]));
  }
  if ((m = candidate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) {
    // Day-first or month-first: either reading may be a real date.
    return (
      isValidDay(Number(m[3]), Number(m[2]), Number(m[1])) ||
      isValidDay(Number(m[3]), Number(m[1]), Number(m[2]))
    );
  }
  if ((m = candidate.match(new RegExp(`^(\\d{1,2})${UNICODE_DASH_CLASS}(\\d{1,2})${UNICODE_DASH_CLASS}(\\d{4})$`)))) {
    return isValidDay(Number(m[3]), Number(m[2]), Number(m[1]));
  }
  if ((m = candidate.match(/^((?:19|20)\d{2})(\d{2})(\d{2})$/))) {
    return isValidDay(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  return false;
}

// A run of digits joined by spaces, dots, dashes or brackets (7+ characters).
const PHONE_SPAN = new RegExp(
  `[+\\uFF0B]?\\p{Nd}[\\p{Nd}\\s().\\-${UNICODE_DASHES}]{5,}\\p{Nd}`,
  "gu"
);

// Words that say "a phone number follows": the run is then treated as a phone.
const PHONE_CUE = /(?:\b(?:tel|telephone|phone|ph|mobile|mob|cell|call|contact|fax|whatsapp|sms|text)\b[:.]?\s*)$/i;

// A unit right after the digits means the run is a measurement, not a phone.
// Only units that cannot be ordinary words are listed ("in", "s", "m" are not).
const UNIT_AFTER =
  /^\s*(?:%|\u00B0|(?:mm|cm|km|kg|mg|mcg|\u00B5g|\u03BCg|ug|ng|pg|ml|dl|\u00B5l|\u03BCl|iu|mmol|mmhg|bpm|rpm|hu|hz|khz|ms|min|hr|hrs|deg|cc|oz|lb|lbs|ppm|meq|pmol|umol)(?![\p{L}\p{N}]))/iu;

// Decides from the STRUCTURE of the digit groups whether a run looks like a
// phone number. `groups` are the digit groups, `separators` what lies between.
function looksLikePhone(groups: string[], separators: string, hasPlus: boolean): boolean {
  const digitCount = groups.reduce((sum, g) => sum + g.length, 0);
  if (digitCount < 7 || digitCount > 15) return false; // phone numbers are 7-15 digits
  if (groups.length === 1) return true; // one unbroken number

  // Decimals and ranges ("10.5", "9.7-10.5"): a dot only joins short groups
  // in numbers, whereas dotted phone numbers use groups of 3 or more digits.
  if (separators.includes(".") && groups.some((g) => g.length < 3)) return false;

  if (groups.length > 5) return false;

  const startsWithZero = groups[0].startsWith("0");
  const longest = Math.max(...groups.map((g) => g.length));
  const spacedOnly = /^\s*$/.test(separators); // only spaces between the groups
  const uniform = groups.every((g) => g.length === groups[0].length);

  // A list of short numbers ("12 14 16 18", "100-200-300-400").
  if (groups.length >= 4 && longest >= 2 && longest <= 3 && !hasPlus && !startsWithZero) return false;
  // Equal-sized groups separated only by spaces ("100 200 300").
  if (uniform && longest >= 2 && spacedOnly && !hasPlus && !startsWithZero) return false;
  // Two equal-length groups in rising order joined by a dash: a range ("1200-1600").
  if (
    groups.length === 2 &&
    uniform &&
    longest >= 3 &&
    /^[\-\u2010-\u2015\u2212\uFE63\uFF0D]$/.test(separators.trim()) &&
    Number(groups[0]) < Number(groups[1])
  ) {
    return false;
  }
  return true;
}

function describeRun(run: string): { groups: string[]; separators: string; hasPlus: boolean } {
  const hasPlus = /^[+\uFF0B]/.test(run);
  const groups = run.split(/[^\p{Nd}]+/u).filter(Boolean);
  const separators = (run.match(/[^\p{Nd}]+/gu) ?? []).join("").replace(/^[+\uFF0B]/, "");
  return { groups, separators, hasPlus };
}

// Replaces phone-looking numbers with a placeholder and leaves clinical
// numbers (measurements, ranges, lists) alone.
function redactPhoneNumbers(text: string): string {
  const redacted = text.replace(PHONE_SPAN, (match: string, offset: number) => {
    const before = text.slice(Math.max(0, offset - 30), offset);
    const after = text.slice(offset + match.length);
    const digitCount = (match.match(/\p{Nd}/gu) ?? []).length;
    const whole = describeRun(match);

    // An impossible date such as 2026-02-31 is not clinical data: redact it.
    if (DATE_SHAPE.test(match)) return digitCount >= 7 ? REMOVED_PHONE : match;

    // "call 555..." / "phone: 555...": the writer says it is a phone number.
    if (PHONE_CUE.test(before)) {
      return digitCount >= 7 && digitCount <= 15 ? REMOVED_PHONE : match;
    }

    // A unit after the run ("... 18 mm") belongs to the LAST group only, so
    // judge the run without it: "555-010-0199 3 cm" is still a phone, while
    // "12 14 16 18 mm" is not.
    if (UNIT_AFTER.test(after)) {
      const lastGroup = whole.groups[whole.groups.length - 1];
      const cut = match.lastIndexOf(lastGroup);
      const rest = match.slice(0, cut).replace(/[^\p{Nd}]+$/u, "");
      if (rest === "") return match;
      const part = describeRun(rest);
      return looksLikePhone(part.groups, part.separators, part.hasPlus)
        ? REMOVED_PHONE + match.slice(rest.length)
        : match;
    }

    return looksLikePhone(whole.groups, whole.separators, whole.hasPlus) ? REMOVED_PHONE : match;
  });

  // A "(" that was part of the number is removed with it: "(555) 010-0102".
  return redacted.replace(/\((\[phone removed\])(?!\))/g, "$1");
}

// Removes the owner's name and phone number, and any other phone-looking
// number, from free text. Genuine calendar dates and clinical numbers are kept.
export function scrubText(
  text: string,
  ownerName: string,
  ownerPhone: string
): string {
  // 1. Owner name (whole words; accents, case, apostrophes and hyphens ignored).
  let result = replaceRanges(text, findNameRanges(text, ownerName), REMOVED_NAME);

  // 2. The owner's stored phone number, compared by digits.
  result = replaceRanges(result, findStoredPhoneRanges(result, ownerPhone), REMOVED_PHONE);

  // 3. Other phone-like numbers. The text is first split around real calendar
  //    dates, and phone matching runs on each piece between the dates, so a
  //    phone-like match can never run across a date. A candidate that is not a
  //    real date (such as 2026-02-31) is treated as ordinary text.
  const pieces = result.split(DATE_SPLITTER);
  let output = "";
  let pending = ""; // text waiting for phone redaction
  pieces.forEach((piece, index) => {
    // split() puts each candidate date at an odd index.
    if (index % 2 === 1 && isRealCalendarDate(piece)) {
      output += redactPhoneNumbers(pending) + piece; // keep the real date as it is
      pending = "";
    } else {
      pending += piece;
    }
  });
  return output + redactPhoneNumbers(pending);
}

// True when `text` still contains the owner's name or phone number, or any
// phone-looking number. Used to reject model replies that repeat personal data.
export function containsOwnerData(text: string, ownerName: string, ownerPhone: string): boolean {
  return scrubText(text, ownerName, ownerPhone) !== text;
}

// Stops findings text from closing or imitating our <findings> wrapper tag.
// Any "<findings ...>", "</findings ...>" or "<findings/>" form is removed,
// whatever attributes, spacing or case it uses, and so is an unfinished
// "<findings" with no closing ">".
export function defuseDelimiters(text: string): string {
  return text.replace(/<\s*\/?\s*findings(?![\p{L}\p{N}_])[^<>]{0,200}>?/giu, "[tag removed]");
}

// ALLOWLIST approach: build a brand-new object from named fields.
// owner_name and owner_phone are never copied into it, so even if someone
// adds a new database column later, it cannot leak to the model by accident.
// The patient name is also excluded because the summary does not need it.
export function buildModelInput(row: CaseForModel): ModelInput {
  const cleaned = scrubText(
    row.radiology_findings,
    row.owner_name,
    row.owner_phone
  );

  return {
    species: row.species,
    findings: defuseDelimiters(cleaned)
  };
}
