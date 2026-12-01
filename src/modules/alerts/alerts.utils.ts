import type { SearchFilter } from "@/modules/search";

// The filter of a search alert as it is stored: every key, null when absent.
export const filterOf = (filter: SearchFilter) => ({
  text: filter.text ?? null,
  kind: filter.kind ?? null,
  categoryKey: filter.categoryKey ?? null,
  documentType: filter.documentType ?? null,
  city: filter.city ?? null,
  dateFrom: filter.dateFrom ?? null,
  dateTo: filter.dateTo ?? null,
  near: filter.near ?? null,
});
