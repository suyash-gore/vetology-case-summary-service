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

  // 3. Redact phone-looking numbers, but preserve ISO dates (YYYY-MM-DD).
  result = result.replace(
    /\+?\d[\d\s().-]{5,}\d/g,
    (match) => {
      const digitCount = match.replace(/\D/g, "").length;

      // Do not mistake an ISO date for a phone number.
      if (/^\d{4}-\d{2}-\d{2}$/.test(match.trim())) {
        return match;
      }

      return digitCount >= 7 ? REMOVED_PHONE : match;
    }
  );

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
