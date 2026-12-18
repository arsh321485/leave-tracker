import type { KnownBlock } from "@slack/web-api";

export function welcomeBlocks(): KnownBlock[] {
  return [
    {
      type: "header",
      text: { type: "plain_text", text: "🏖️ SECUREITLAB LEAVE TRACKER" },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text:
          "Manage leave from Slack.\n\n" +
          "*Casual Leave:* 20 days/year · *Sick Leave:* 10 days/year · *Unpaid* as needed.\n" +
          "*Half day:* First Half (10am–2pm) or Second Half (2–6pm) — deducts 0.5 from the leave type you choose.\n\n" +
          "Managers approve or reject requests directly in Slack.",
      },
    },
    {
      type: "actions",
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "🏖️ Apply Leave" },
          action_id: "apply_leave",
          style: "primary",
        },
        {
          type: "button",
          text: { type: "plain_text", text: "📊 My Balance" },
          action_id: "my_balance",
        },
        {
          type: "button",
          text: { type: "plain_text", text: "📋 My Leave History" },
          action_id: "my_history",
        },
        {
          type: "button",
          text: { type: "plain_text", text: "🎉 Upcoming Holidays" },
          action_id: "upcoming_holidays",
        },
      ],
    },
  ];
}

export function leaveHomeBlocks(): KnownBlock[] {
  return [
    {
      type: "header",
      text: { type: "plain_text", text: "🏖️ Leave Tracker" },
    },
    {
      type: "actions",
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "Apply Leave" },
          action_id: "apply_leave",
          style: "primary",
        },
        {
          type: "button",
          text: { type: "plain_text", text: "My Balance" },
          action_id: "my_balance",
        },
        {
          type: "button",
          text: { type: "plain_text", text: "My Leave History" },
          action_id: "my_history",
        },
        {
          type: "button",
          text: { type: "plain_text", text: "Upcoming Holidays" },
          action_id: "upcoming_holidays",
        },
      ],
    },
    {
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: "Casual 20 + Sick 10 = 30 days/year. Half day: First Half 10am–2pm or Second Half 2–6pm (deducts 0.5 from Casual/Sick/Unpaid).",
        },
      ],
    },
  ];
}

export function managerApprovalBlocks(input: {
  requestId: string;
  employeeName: string;
  leaveType: string;
  dateRange: string;
  days: number;
  reason: string;
  balanceRemaining: number;
}): KnownBlock[] {
  return [
    {
      type: "header",
      text: { type: "plain_text", text: "🔔 LEAVE APPROVAL REQUIRED" },
    },
    {
      type: "section",
      fields: [
        { type: "mrkdwn", text: `*Employee:*\n${input.employeeName}` },
        { type: "mrkdwn", text: `*Leave Type:*\n${input.leaveType}` },
        { type: "mrkdwn", text: `*Date:*\n${input.dateRange}` },
        { type: "mrkdwn", text: `*Days:*\n${input.days}` },
        { type: "mrkdwn", text: `*Reason:*\n${input.reason}` },
        { type: "mrkdwn", text: `*Current Balance:*\n${input.balanceRemaining} days` },
      ],
    },
    {
      type: "actions",
      block_id: `leave_approval_${input.requestId}`,
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "✅ Approve" },
          style: "primary",
          action_id: "approve_leave",
          value: input.requestId,
        },
        {
          type: "button",
          text: { type: "plain_text", text: "❌ Reject" },
          style: "danger",
          action_id: "reject_leave",
          value: input.requestId,
        },
      ],
    },
  ];
}

/** Legacy Comp Off credit approval (kept for old Slack messages). */
export function managerCompOffApprovalBlocks(input: {
  creditId: string;
  employeeName: string;
  workDate: string;
  days: number;
  reason: string;
}): KnownBlock[] {
  return [
    {
      type: "header",
      text: { type: "plain_text", text: "⏱️ COMP OFF CREDIT" },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: "Employee worked extra and is requesting Comp Off credit. Approving adds days to their Comp Off balance.",
      },
    },
    {
      type: "section",
      fields: [
        { type: "mrkdwn", text: `*Employee:*\n${input.employeeName}` },
        { type: "mrkdwn", text: `*Work date:*\n${input.workDate}` },
        { type: "mrkdwn", text: `*Credit:*\n${input.days} day(s)` },
        { type: "mrkdwn", text: `*Reason:*\n${input.reason}` },
      ],
    },
    {
      type: "actions",
      block_id: `comp_off_approval_${input.creditId}`,
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "✅ Approve credit" },
          style: "primary",
          action_id: "approve_comp_off",
          value: input.creditId,
        },
        {
          type: "button",
          text: { type: "plain_text", text: "❌ Reject" },
          style: "danger",
          action_id: "reject_comp_off",
          value: input.creditId,
        },
      ],
    },
  ];
}
