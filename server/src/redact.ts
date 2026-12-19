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

// Escapes characters that have a special meaning inside a regular expression,
// so a name like "O'Brien (Jr.)" is matched literally.
function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Calendar dates that must not be mistaken for phone numbers.
// Two formats are recognised, both with a 4-digit year (1900-2099):
//   ISO     YYYY-MM-DD   e.g. 2026-12-01
//   dotted  DD.MM.YYYY   e.g. 01.12.2026
// Month (01-12) and day (01-31) are range-checked, so number-like text such as
// "12.34.5678" is not treated as a date and is still redacted like a phone.
// These patterns only find CANDIDATES; isRealCalendarDate() below then rejects
// impossible days such as 2026-02-31 or 29.02.2025.
// ASSUMPTION: dotted dates are day-first (DD.MM.YYYY). Month-first dotted dates
// with a day above 12 (e.g. 12.31.2026) are not recognised and would be
// redacted; this is the privacy-safe direction.
// Dash look-alikes seen in copied or word-processed text: hyphen U+2010,
// non-breaking hyphen U+2011, figure dash U+2012, en dash U+2013, em dash U+2014,
// horizontal bar U+2015, minus sign U+2212, small hyphen-minus U+FE63 and
// full-width hyphen-minus U+FF0D. (Inside a regex character class.)
const UNICODE_DASHES = "\\u2010-\\u2015\\u2212\\uFE63\\uFF0D";
// Any dash a date may use between its parts: the ASCII hyphen or a look-alike.
const DATE_DASH = `[\\-${UNICODE_DASHES}]`;

const ISO_DATE =
  `(?:19|20)\\d{2}${DATE_DASH}(?:0[1-9]|1[0-2])${DATE_DASH}(?:0[1-9]|[12]\\d|3[01])`;
const DOTTED_DATE =
  "(?:0[1-9]|[12]\\d|3[01])\\.(?:0[1-9]|1[0-2])\\.(?:19|20)\\d{2}";
// Day-first with dashes (DD-MM-YYYY) is accepted ONLY with a Unicode dash, so
// ASCII "01-12-2026" keeps the behaviour it had before (treated as phone-like).
const UNICODE_DASH = `[${UNICODE_DASHES}]`;
const DASHED_DATE =
  `(?:0[1-9]|[12]\\d|3[01])${UNICODE_DASH}(?:0[1-9]|1[0-2])${UNICODE_DASH}(?:19|20)\\d{2}`;

// A date counts only as a whole token: it must not touch other digits, a
// "+", ".", or "-" before it, nor a digit, "-" or ".digit" after it.
// (So "2026-12-0123" is not a date.) The single capture group makes
// String.split() keep the dates in its result.
const DATE_SPLITTER = new RegExp(
  `((?<![\\d+.-])(?:${ISO_DATE}|${DOTTED_DATE}|${DASHED_DATE})(?![\\d-]|\\.\\d))`
);

// Checks that a candidate found by DATE_SPLITTER is a REAL calendar date
// (the patterns above only check the shape and the month/day ranges).
// This rejects 2026-02-31, 2026-04-31 and 29.02.2025, and applies the leap-year
// rules (2024-02-29 and 2000-02-29 exist; 2025-02-29 and 1900-02-29 do not).
// It works by building the date and checking that JavaScript did not roll it
// over into the next month. The years are limited to 1900-2099 by the patterns.
function isRealCalendarDate(candidate: string): boolean {
  const dashClass = `[\\-${UNICODE_DASHES}]`;
  const iso = candidate.match(new RegExp(`^(\\d{4})${dashClass}(\\d{2})${dashClass}(\\d{2})$`));
  // Day-first dates: dotted (01.12.2026) or with Unicode dashes (01–12–2026).
  const dotted = candidate.match(new RegExp(`^(\\d{2})[.${UNICODE_DASHES}](\\d{2})[.${UNICODE_DASHES}](\\d{4})$`));

  let year: number;
  let month: number;
  let day: number;
  if (iso) {
    [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  } else if (dotted) {
    [day, month, year] = [Number(dotted[1]), Number(dotted[2]), Number(dotted[3])];
  } else {
    return false;
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

// Replaces phone-looking numbers (at least 7 digits, optionally separated by
// spaces, dashes, dots or brackets) with a placeholder.
// Unicode variants are accepted too: any decimal digit (\p{Nd}, which includes
// full-width digits such as "５５５") and the common dash look-alikes
// (see UNICODE_DASHES above). Dates are still protected because
// scrubText() splits the text around real calendar dates before calling this.
function redactPhoneNumbers(text: string): string {
  return text.replace(
    new RegExp(`[+\\uFF0B]?\\p{Nd}[\\p{Nd}\\s().\\-${UNICODE_DASHES}]{5,}\\p{Nd}`, "gu"),
    (match) => {
      const digitCount = (match.match(/\p{Nd}/gu) ?? []).length;
      return digitCount >= 7 ? REMOVED_PHONE : match;
    }
  );
}

// Removes the owner's name and any phone-looking number from free text.
export function scrubText(
  text: string,
  ownerName: string,
  ownerPhone: string
): string {
  let result = text;

  // 1. Owner name: match the full name and individual parts only as
  //    complete words, so name fragments do not corrupt unrelated words.
  const nameParts = ownerName.split(/\s+/).filter((part) => part.length >= 3);

  for (const name of [ownerName, ...nameParts]) {
    const escapedName = escapeRegex(name);
    const nameRegex = new RegExp(
      `(?<![\\p{L}\\p{N}_])${escapedName}(?![\\p{L}\\p{N}_])`,
      "giu"
    );

    result = result.replace(nameRegex, REMOVED_NAME);
  }

  // 2. The exact phone number stored for this owner.
  result = result.split(ownerPhone).join(REMOVED_PHONE);

  // 3. Redact phone-looking numbers, but never touch calendar dates.
  //    The text is first split around dates. Phone matching then runs on each
  //    piece between the dates, so a phone-like match can never run across a
  //    date (for example "2026-12-01 3" can no longer be read as one number).
  //    A candidate that is not a real calendar date (such as 2026-02-31) is
  //    treated as ordinary text, so it is still subject to phone redaction.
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
  result = output + redactPhoneNumbers(pending);

  return result;
}

// Stops findings text from closing our <findings> wrapper tag early.
// Otherwise, untrusted findings could escape the data block and interfere
// with the instructions surrounding it in the model prompt.
export function defuseDelimiters(text: string): string {
  return text.replace(/<\/?\s*findings\s*>/gi, "[tag removed]");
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
