import { isOfferRevenueDate, shiftOfferRevenueDay } from "./ranges";

const ARCHIVE_SLICE_DAYS = 30;

export type OfferRevenueArchiveCoverage = {
  from: string;
  through: string;
  nextArchive?: string;
};
export type OfferRevenueArchivePlan = {
  keepPrevious: boolean;
  from: string;
  archive?: { from: string; through: string };
  nextArchive?: string;
};

/** Commit this coverage/cursor only after both recent and archive reads succeed. */
export function planOfferRevenueArchive({ trackingFrom, recentFrom, through, previous }: {
  trackingFrom: string;
  recentFrom: string;
  through: string;
  previous: OfferRevenueArchiveCoverage | null;
}): OfferRevenueArchivePlan {
  if (![trackingFrom, recentFrom, through].every(isOfferRevenueDate) ||
      trackingFrom > through || recentFrom > through ||
      (previous && (!isOfferRevenueDate(previous.from) || !isOfferRevenueDate(previous.through) ||
        previous.from > previous.through ||
        (previous.nextArchive !== undefined && !isOfferRevenueDate(previous.nextArchive))))) {
    throw new Error("Choose valid offer revenue archive dates.");
  }

  const recentStart = recentFrom > trackingFrom ? recentFrom : trackingFrom;
  const historicalEnd = shiftOfferRevenueDay(recentStart, -1);
  // Recent data can bridge an overlapping or immediately adjacent old snapshot.
  // A disconnected snapshot cannot establish the intervening days; rebuild
  // backwards rather than advertise a hole as complete all-time coverage.
  const keepPrevious = previous !== null && previous.through <= through &&
    previous.from <= through && previous.through >= trackingFrom &&
    previous.through >= historicalEnd;
  const priorStart = keepPrevious && previous!.from < recentStart ? previous!.from : recentStart;
  const coveredStart = priorStart < trackingFrom ? trackingFrom : priorStart;

  if (coveredStart > trackingFrom) {
    const archiveThrough = shiftOfferRevenueDay(coveredStart, -1);
    const candidateStart = shiftOfferRevenueDay(archiveThrough, 1 - ARCHIVE_SLICE_DAYS);
    const from = candidateStart < trackingFrom ? trackingFrom : candidateStart;
    const next = shiftOfferRevenueDay(archiveThrough, 1);
    return {
      keepPrevious,
      from,
      archive: { from, through: archiveThrough },
      ...(from === trackingFrom ? { nextArchive: next > historicalEnd ? trackingFrom : next } : {}),
    };
  }

  if (historicalEnd < trackingFrom) return { keepPrevious, from: trackingFrom };

  // Full coverage is durable, but old refunds/removals remain mutable. Re-read
  // one historical chunk per refresh instead of freezing archived revenue.
  const cursor = keepPrevious ? previous!.nextArchive : undefined;
  const archiveFrom = cursor && trackingFrom <= cursor && cursor <= historicalEnd ? cursor : trackingFrom;
  const candidateEnd = shiftOfferRevenueDay(archiveFrom, ARCHIVE_SLICE_DAYS - 1);
  const archiveThrough = candidateEnd > historicalEnd ? historicalEnd : candidateEnd;
  return {
    keepPrevious,
    from: trackingFrom,
    archive: { from: archiveFrom, through: archiveThrough },
    nextArchive: archiveThrough === historicalEnd ? trackingFrom : shiftOfferRevenueDay(archiveThrough, 1),
  };
}
