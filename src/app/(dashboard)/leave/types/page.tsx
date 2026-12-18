"use client";

import { FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

type LeaveType = { id: string; code: string; name: string; isActive: boolean };

const STANDARD = ["CASUAL", "SICK", "UNPAID", "HALF_DAY"];

export default function LeaveTypesPage() {
  const [rows, setRows] = useState<LeaveType[]>([]);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [message, setMessage] = useState("");

  async function load() {
    setRows(await fetch("/api/leave-types").then((r) => r.json()));
  }
  useEffect(() => {
    load();
  }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setMessage("");
    const res = await fetch("/api/leave-types", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, name }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || "Create failed");
      return;
    }
    setCode("");
    setName("");
    setMessage("Leave type created");
    load();
  }

  async function toggle(id: string, isActive: boolean) {
    setMessage("");
    await fetch(`/api/leave-types/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !isActive }),
    });
    load();
  }

  async function saveName(id: string) {
    if (!editName.trim()) return;
    setMessage("");
    const res = await fetch(`/api/leave-types/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: editName.trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || "Update failed");
      return;
    }
    setEditingId(null);
    setMessage("Leave type updated");
    load();
  }

  async function remove(id: string, code: string) {
    if (STANDARD.includes(code)) {
      setMessage("Deactivate standard types instead of deleting them.");
      return;
    }
    if (!confirm(`Delete leave type ${code}? This fails if requests still reference it.`)) {
      return;
    }
    setMessage("");
    const res = await fetch(`/api/leave-types/${id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || "Delete failed");
      return;
    }
    setMessage("Leave type deleted");
    load();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Leave Types</h1>
        <p className="text-slate-500">
          Company standard: Casual (20), Sick (10), Unpaid, Half Day — deactivate all others
        </p>
      </div>
      {message && <p className="text-sm text-slate-600">{message}</p>}
      <Card>
        <CardHeader>
          <CardTitle>Add Leave Type</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={onCreate} className="flex flex-wrap gap-3">
            <div>
              <Label>Code</Label>
              <Input value={code} onChange={(e) => setCode(e.target.value)} required />
            </div>
            <div>
              <Label>Name</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="flex items-end">
              <Button type="submit">Create</Button>
            </div>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="pt-6">
          <table className="w-full text-left text-sm">
            <thead className="border-b text-slate-500">
              <tr>
                <th className="py-2">Code</th>
                <th>Name</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id} className="border-b">
                  <td className="py-2 font-mono">{t.code}</td>
                  <td>
                    {editingId === t.id ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          className="h-8 max-w-[200px]"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                        />
                        <Button size="sm" onClick={() => saveName(t.id)}>
                          Save
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setEditingId(null)}>
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      t.name
                    )}
                  </td>
                  <td>
                    <Badge variant={t.isActive ? "success" : "secondary"}>
                      {t.isActive ? "Active" : "Inactive"}
                    </Badge>
                    {STANDARD.includes(t.code) && (
                      <span className="ml-2 text-xs text-slate-400">standard</span>
                    )}
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-2 py-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditingId(t.id);
                          setEditName(t.name);
                        }}
                      >
                        Edit
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => toggle(t.id, t.isActive)}>
                        {t.isActive ? "Deactivate" : "Activate"}
                      </Button>
                      {!STANDARD.includes(t.code) && (
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => remove(t.id, t.code)}
                        >
                          Delete
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
