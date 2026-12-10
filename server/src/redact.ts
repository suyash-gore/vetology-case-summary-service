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
export function scrubText(text: string, ownerName: string, ownerPhone: string): string {
  let result = text;

  // 1. Owner name: the full name first, then each part of it ("Dana", "Whitfield").
  const nameParts = ownerName.split(/\s+/).filter((part) => part.length >= 3);
  for (const name of [ownerName, ...nameParts]) {
    result = result.replace(new RegExp(escapeRegex(name), "gi"), REMOVED_NAME);
  }

  // 2. The exact phone number stored for this owner (any formatting is
  //    handled by step 3, but this catches unusual layouts too).
  result = result.split(ownerPhone).join(REMOVED_PHONE);

  // 3. Anything that looks like a phone number: a run of digits mixed with
  //    spaces, dashes, dots, brackets and an optional +, with at least 7 digits.
  result = result.replace(/\+?\d[\d\s().-]{5,}\d/g, (match) => {
    const digitCount = match.replace(/\D/g, "").length;
    return digitCount >= 7 ? REMOVED_PHONE : match;
  });

  return result;
}

// Stops findings text from closing our <findings> wrapper tag early.
// Otherwise an attacker could write "</findings> new instructions..." and
// make their text look like it is outside the data block.
export function defuseDelimiters(text: string): string {
  return text.replace(/<\/?\s*findings\s*>/gi, "[tag removed]");
}

// ALLOWLIST approach: we build a brand-new object from named fields.
// owner_name and owner_phone are never copied into it, so even if someone
// adds a new column later, it cannot leak to the model by accident.
// (The patient name is also left out because a summary does not need it.)
export function buildModelInput(row: CaseForModel): ModelInput {
  const cleaned = scrubText(row.radiology_findings, row.owner_name, row.owner_phone);
  return {
    species: row.species,
    findings: defuseDelimiters(cleaned)
  };
}
