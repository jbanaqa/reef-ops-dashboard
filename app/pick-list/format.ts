const dateLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  dateStyle: "full",
});
const shortDateLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
});
const shortDateWithYear = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
  year: "numeric",
});

export function pickDateLabel(date: string) {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.valueOf()) ? date : dateLabel.format(parsed);
}

export function pickShortDate(date: string, reportDate: string) {
  const parsed = new Date(`${date}T00:00:00Z`);
  const format = date.slice(0, 4) === reportDate.slice(0, 4) ? shortDateLabel : shortDateWithYear;
  return Number.isNaN(parsed.valueOf()) ? date : format.format(parsed);
}
