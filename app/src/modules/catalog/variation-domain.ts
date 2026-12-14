export type OptionValue = { id: string; value: string; imageId?: string | null };
export type OptionGroup = { id: string; name: string; allowsImage: boolean; values: OptionValue[] };
export function canonicalOption(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}
export function combinationKey(valueIds: readonly string[]) {
  return [...valueIds].sort().join("|");
}
export const SKU_BATCH_SIZE = 250;

export function combinationCount(groups: readonly OptionGroup[]): bigint {
  return groups.length ? groups.reduce((count, group) => count * BigInt(group.values.length), 1n) : 0n;
}

/** Walk the Cartesian space in place, materializing only the requested batch. */
export function generateCombinations(
  groups: readonly OptionGroup[],
  options: { skip?: ReadonlySet<string>; limit?: number } = {},
): string[][] {
  if (!combinationCount(groups)) return [];
  const indices = groups.map(() => 0);
  const rows: string[][] = [];
  const limit = Math.min(options.limit ?? SKU_BATCH_SIZE, SKU_BATCH_SIZE);
  while (rows.length < limit) {
    const ids = groups.map((group, i) => group.values[indices[i]].id);
    if (!options.skip?.has(combinationKey(ids))) rows.push(ids);
    let i = indices.length - 1;
    while (i >= 0 && ++indices[i] === groups[i].values.length) {
      indices[i] = 0;
      i--;
    }
    if (i < 0) break;
  }
  return rows;
}
export function optionLabel(groups: readonly OptionGroup[], ids: readonly string[]) {
  return groups.flatMap(group => group.values.filter(value => ids.includes(value.id)).map(value => `${group.name}: ${value.value}`)).join(" / ");
}
export function resolveVariant<T extends { optionValueIds?: readonly string[] }>(variants: readonly T[], ids: readonly string[], groupCount: number) {
  if (!groupCount || ids.length !== groupCount || new Set(ids).size !== groupCount) return undefined;
  const key = combinationKey(ids);
  return variants.find(variant => variant.optionValueIds?.length === groupCount && combinationKey(variant.optionValueIds) === key);
}
