/** Standard yearly leave quotas per employee (company policy). */
export const YEARLY_LEAVE_ALLOCATIONS: Record<string, number> = {
  CASUAL: 20,
  SICK: 10,
  UNPAID: 0, // unlimited — no balance gate
};

/** @deprecated use YEARLY_LEAVE_ALLOCATIONS */
export const REMAINING_YEAR_ALLOCATIONS = YEARLY_LEAVE_ALLOCATIONS;

export const MENSTRUATION_LEAVE_CODE = "MENSTRUATION";
export const COMP_OFF_LEAVE_CODE = "COMP_OFF";

/** Paid pool removed — kept empty for backward-compatible imports. */
export const POOLED_LEAVE_CODES = [] as const;
export type PooledLeaveCode = never;
export const PAID_POOL_SELECT_VALUE = "__PAID_POOL__";

export function isPooledLeaveCode(_code: string) {
  return false;
}

/** Leave types removed from active use (kept in DB for old records). */
export const REMOVED_LEAVE_TYPE_CODES = [
  "ANNUAL",
  "COMP_OFF",
  "MENSTRUATION",
  "EARNED",
  "OPTIONAL",
  "HALF_DAY", // half-day is a duration on Casual/Sick/Unpaid, not its own type
] as const;

export const ACTIVE_LEAVE_TYPE_CODES = ["CASUAL", "SICK", "UNPAID"] as const;

/** Types that skip remaining-balance checks (always applyable). */
export function isUnlimitedLeaveCode(code: string) {
  return code === "UNPAID";
}

export function activeLeaveTypeWhere() {
  return {
    isActive: true,
    code: { notIn: [...REMOVED_LEAVE_TYPE_CODES] },
  };
}
