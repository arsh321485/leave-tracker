import { LeaveDuration } from "@prisma/client";

/** Half-day slots that count as 0.5 leave day. */
export function isHalfDayDuration(duration: LeaveDuration | string) {
  return (
    duration === LeaveDuration.HALF_DAY ||
    duration === LeaveDuration.FIRST_HALF ||
    duration === LeaveDuration.SECOND_HALF ||
    duration === "HALF_DAY" ||
    duration === "FIRST_HALF" ||
    duration === "SECOND_HALF"
  );
}

export function normalizeLeaveDuration(duration: LeaveDuration | string): LeaveDuration {
  if (duration === LeaveDuration.FIRST_HALF || duration === "FIRST_HALF") {
    return LeaveDuration.FIRST_HALF;
  }
  if (duration === LeaveDuration.SECOND_HALF || duration === "SECOND_HALF") {
    return LeaveDuration.SECOND_HALF;
  }
  if (duration === LeaveDuration.HALF_DAY || duration === "HALF_DAY") {
    // Legacy generic half-day → first half
    return LeaveDuration.FIRST_HALF;
  }
  return LeaveDuration.FULL_DAY;
}

export function durationLabel(duration: LeaveDuration | string): string {
  const d = normalizeLeaveDuration(duration);
  if (d === LeaveDuration.FIRST_HALF) return "First Half (10:00 AM – 2:00 PM)";
  if (d === LeaveDuration.SECOND_HALF) return "Second Half (2:00 PM – 6:00 PM)";
  return "Full Day";
}

export function durationShortLabel(duration: LeaveDuration | string): string {
  const d = normalizeLeaveDuration(duration);
  if (d === LeaveDuration.FIRST_HALF) return "First Half";
  if (d === LeaveDuration.SECOND_HALF) return "Second Half";
  return "Full Day";
}

/**
 * Same calendar day: first + second half can both exist.
 * Full day conflicts with any leave that day.
 * Same slot conflicts with itself.
 */
export function leaveSlotsConflict(
  a: { start: Date; end: Date; duration: LeaveDuration | string },
  b: { start: Date; end: Date; duration: LeaveDuration | string }
): boolean {
  const aStart = a.start.toISOString().slice(0, 10);
  const aEnd = a.end.toISOString().slice(0, 10);
  const bStart = b.start.toISOString().slice(0, 10);
  const bEnd = b.end.toISOString().slice(0, 10);

  // Date ranges must overlap
  if (aEnd < bStart || bEnd < aStart) return false;

  const aHalf = isHalfDayDuration(a.duration);
  const bHalf = isHalfDayDuration(b.duration);

  // Multi-day or full-day vs anything overlapping → conflict
  if (!aHalf || !bHalf) return true;

  // Both half-day: only conflict if same calendar day AND same slot
  if (aStart !== aEnd || bStart !== bEnd) return true;
  if (aStart !== bStart) return false;

  const aSlot = normalizeLeaveDuration(a.duration);
  const bSlot = normalizeLeaveDuration(b.duration);
  return aSlot === bSlot;
}
