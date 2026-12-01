const dateLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  dateStyle: "full",
});

export function pickDateLabel(date: string) {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.valueOf()) ? date : dateLabel.format(parsed);
}
