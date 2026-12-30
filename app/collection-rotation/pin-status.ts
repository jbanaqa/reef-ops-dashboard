export const skippedPinLabels = {
  SOLD_OUT: "Sold out",
  ARCHIVED: "Archived or draft",
  UNPUBLISHED: "Unpublished",
  MISSING: "Outside this collection",
  OUT_OF_RANGE: "Position unavailable or occupied",
};

export type PinSkipReason = keyof typeof skippedPinLabels;
export type ProductAvailability = "AVAILABLE" | Exclude<PinSkipReason, "OUT_OF_RANGE">;
