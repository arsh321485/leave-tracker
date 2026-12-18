"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type Balance = {
  id: string;
  year: number;
  allocated: number;
  used: number;
  pending: number;
  carryForward: number;
  remaining: number;
  employee: { id?: string; name: string; department?: { name: string } | null };
  employeeId?: string;
  leaveType: { name: string; code?: string };
};

type EmployeeOption = { id: string; name: string };

type Draft = {
  allocated: number;
  used: number;
  pending: number;
  carryForward: number;
};

export default function BalancesPage() {
  const [rows, setRows] = useState<Balance[]>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [employeeId, setEmployeeId] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  async function loadEmployees() {
    const data = await fetch("/api/employees?status=ACTIVE").then((r) => r.json());
    if (Array.isArray(data)) {
      setEmployees(data.map((e: { id: string; name: string }) => ({ id: e.id, name: e.name })));
    }
  }

  async function load() {
    const q = employeeId ? `?employeeId=${encodeURIComponent(employeeId)}` : "";
    const data = await fetch(`/api/leave-balances${q}`).then((r) => r.json());
    const list = Array.isArray(data) ? data : [];
    setRows(list);
    const next: Record<string, Draft> = {};
    for (const b of list) {
      next[b.id] = {
        allocated: b.allocated,
        used: b.used,
        pending: b.pending,
        carryForward: b.carryForward,
      };
    }
    setDrafts(next);
  }

  useEffect(() => {
    loadEmployees();
  }, []);

  useEffect(() => {
    load();
  }, [employeeId]);

  const employeeOptions = useMemo(() => {
    if (employees.length) return employees;
    const seen = new Map<string, string>();
    for (const b of rows) {
      const id = b.employeeId || b.employee.id;
      if (id && !seen.has(id)) seen.set(id, b.employee.name);
    }
    return [...seen.entries()].map(([id, name]) => ({ id, name }));
  }, [employees, rows]);

  const nested = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        name: string;
        department?: string;
        balances: Balance[];
        totalRemaining: number;
        totalAllocated: number;
      }
    >();

    for (const b of rows) {
      const id = b.employeeId || b.employee.id || "unknown";
      if (!map.has(id)) {
        map.set(id, {
          id,
          name: b.employee.name,
          department: b.employee.department?.name,
          balances: [],
          totalRemaining: 0,
          totalAllocated: 0,
        });
      }
      const group = map.get(id)!;
      group.balances.push(b);
      group.totalRemaining += b.remaining;
      group.totalAllocated += b.allocated;
    }

    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [rows]);

  useEffect(() => {
    if (!nested.length) return;
    setExpanded((prev) => {
      const next = { ...prev };
      for (const g of nested) {
        if (next[g.id] === undefined) next[g.id] = nested.length <= 8;
      }
      return next;
    });
  }, [nested]);

  async function applyRemainingYearBalances() {
    if (
      !confirm(
        "Clear ALL leave requests and reset balances for every employee?\n\n" +
          "New balances (this year):\n" +
          "• Casual Leave: 20\n" +
          "• Sick Leave: 10\n" +
          "• Unpaid / Half Day: no yearly quota\n\n" +
          "Employees are NOT deleted."
      )
    ) {
      return;
    }
    if (!confirm("Are you sure? All current leave requests will be permanently deleted.")) {
      return;
    }

    setBusy(true);
    setMessage("");
    const res = await fetch("/api/admin/reset-leave-data", { method: "POST" });
    const data = await res.json();
    setBusy(false);
    setMessage(res.ok ? data.message : data.error || "Failed");
    if (res.ok) load();
  }

  function patchDraft(id: string, patch: Partial<Draft>) {
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }

  async function saveBalance(id: string) {
    const draft = drafts[id];
    if (!draft) return;
    setSavingId(id);
    setMessage("");
    const res = await fetch(`/api/leave-balances/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(draft),
    });
    const data = await res.json();
    setSavingId(null);
    if (!res.ok) {
      setMessage(data.error || "Failed to update balance");
      return;
    }
    setMessage("Balance updated");
    load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Leave Balances</h1>
          <p className="text-slate-500">
            Nested by employee · Remaining = Allocated + Carry Forward − Used − Pending
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="h-10 min-w-[200px] rounded-md border border-slate-200 px-3 text-sm"
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
          >
            <option value="">All employees</option>
            {employeeOptions.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const allOpen = nested.every((g) => expanded[g.id]);
              const next: Record<string, boolean> = {};
              for (const g of nested) next[g.id] = !allOpen;
              setExpanded(next);
            }}
          >
            Expand / collapse all
          </Button>
          <Button variant="destructive" disabled={busy} onClick={applyRemainingYearBalances}>
            {busy ? "Working…" : "Reset all balances (Casual 20 / Sick 10)"}
          </Button>
        </div>
      </div>

      {message && <p className="text-sm text-slate-600">{message}</p>}

      <div className="space-y-3">
        {nested.map((group) => {
          const open = expanded[group.id] ?? false;
          return (
            <Card key={group.id}>
              <CardHeader className="py-3">
                <button
                  type="button"
                  className="flex w-full items-center justify-between text-left"
                  onClick={() => setExpanded((p) => ({ ...p, [group.id]: !open }))}
                >
                  <div>
                    <CardTitle className="text-base">{group.name}</CardTitle>
                    <p className="text-xs text-slate-500">
                      {group.department || "No department"} · {group.balances.length} leave
                      type(s)
                    </p>
                  </div>
                  <div className="text-right text-sm">
                    <div className="font-semibold text-slate-800">
                      {group.totalRemaining} remaining
                    </div>
                    <div className="text-xs text-slate-500">
                      of {group.totalAllocated} allocated · {open ? "▲" : "▼"}
                    </div>
                  </div>
                </button>
              </CardHeader>
              {open && (
                <CardContent className="overflow-x-auto border-t border-slate-100 pt-3">
                  <table className="w-full min-w-[720px] text-left text-sm">
                    <thead className="border-b text-slate-500">
                      <tr>
                        <th className="py-2 pr-2">Leave Type</th>
                        <th className="pr-2">Year</th>
                        <th className="pr-2">Allocated</th>
                        <th className="pr-2">Carry</th>
                        <th className="pr-2">Used</th>
                        <th className="pr-2">Pending</th>
                        <th className="pr-2">Remaining</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.balances.map((b) => {
                        const d = drafts[b.id] || {
                          allocated: b.allocated,
                          used: b.used,
                          pending: b.pending,
                          carryForward: b.carryForward,
                        };
                        const remaining =
                          d.allocated + d.carryForward - d.used - d.pending;
                        return (
                          <tr key={b.id} className="border-b border-slate-100">
                            <td className="py-2 pr-2 font-medium">{b.leaveType.name}</td>
                            <td className="pr-2">{b.year}</td>
                            <td className="pr-2">
                              <Input
                                className="h-8 w-20"
                                type="number"
                                min={0}
                                step={0.5}
                                value={d.allocated}
                                onChange={(e) =>
                                  patchDraft(b.id, { allocated: Number(e.target.value) })
                                }
                              />
                            </td>
                            <td className="pr-2">
                              <Input
                                className="h-8 w-20"
                                type="number"
                                min={0}
                                step={0.5}
                                value={d.carryForward}
                                onChange={(e) =>
                                  patchDraft(b.id, { carryForward: Number(e.target.value) })
                                }
                              />
                            </td>
                            <td className="pr-2">
                              <Input
                                className="h-8 w-20"
                                type="number"
                                min={0}
                                step={0.5}
                                value={d.used}
                                onChange={(e) =>
                                  patchDraft(b.id, { used: Number(e.target.value) })
                                }
                              />
                            </td>
                            <td className="pr-2">
                              <Input
                                className="h-8 w-20"
                                type="number"
                                min={0}
                                step={0.5}
                                value={d.pending}
                                onChange={(e) =>
                                  patchDraft(b.id, { pending: Number(e.target.value) })
                                }
                              />
                            </td>
                            <td className="pr-2 font-semibold">{remaining}</td>
                            <td>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={savingId === b.id}
                                onClick={() => saveBalance(b.id)}
                              >
                                {savingId === b.id ? "Saving…" : "Save"}
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </CardContent>
              )}
            </Card>
          );
        })}
        {!nested.length && (
          <Card>
            <CardContent className="py-8 text-center text-slate-500">
              No balances found{employeeId ? " for this employee" : ""}.
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
