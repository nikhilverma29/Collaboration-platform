/**
 * Derive a deterministic 2-6 character uppercase project key from a project name,
 * matching the migration backfill logic and disambiguating workspace collisions.
 */
export function deriveProjectKey(name: string, existingKeys: Iterable<string> = []): string {
  const used = new Set(Array.from(existingKeys, (k) => k.trim().toUpperCase()).filter(Boolean));
  const prefixPart = name.split(/[—–]/)[0] ?? name;
  const words = prefixPart.match(/[A-Za-z]+/g) ?? [];

  let base = "";
  if (words.length >= 3) {
    base = words
      .slice(0, 5)
      .map((w) => w[0]!.toUpperCase())
      .join("");
  } else if (words.length >= 1) {
    base = words[0]!.slice(0, 3).toUpperCase();
  }

  if (base.length < 2) {
    base = name.replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase();
  }
  if (base.length < 2) {
    base = "PRJ";
  }

  const maxBase = base.slice(0, 6);
  let candidate = maxBase;
  let suffix = 2;
  while (used.has(candidate)) {
    const suffixStr = String(suffix);
    candidate = `${maxBase.slice(0, Math.max(1, 6 - suffixStr.length))}${suffixStr}`;
    suffix += 1;
  }

  return candidate;
}
