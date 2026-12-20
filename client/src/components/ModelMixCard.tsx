import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";

type Task = "design" | "wire";
export type ModelMix = Record<Task, { model: string; percent: number }[]>;

interface TrialSummary {
  task: Task;
  model: string;
  requests: number;
  users: number;
  passed: number;
  needsReview: number;
  failed: number;
  neededBackup: number;
  cancelled: number;
  averageScore: number | null;
  medianSeconds: number | null;
  p95Seconds: number | null;
  averageCostUsd: number | null;
  unknownCost: number;
}

const TASKS: { id: Task; label: string }[] = [
  { id: "design", label: "Full designs" },
  { id: "wire", label: "AI Wire" },
];
const COMPARISON_URL = "/api/admin/ai/model-comparison?days=30";
/** Below this, one lucky or unlucky request still moves the numbers a lot. */
const ENOUGH_REQUESTS = 20;

const show = (value: number | null, format: (value: number) => string) => value === null ? "–" : format(value);

interface ModelMixCardProps {
  initialMix: ModelMix;
  mainModels: Record<Task, string>;
}

export function ModelMixCard({ initialMix, mainModels }: ModelMixCardProps) {
  const { toast } = useToast();
  const [mix, setMix] = useState<ModelMix>(initialMix);
  const [saving, setSaving] = useState(false);
  const comparison = useQuery<{ models: TrialSummary[] }>({
    queryKey: [COMPARISON_URL],
    queryFn: async () => {
      const response = await fetch(COMPARISON_URL);
      if (!response.ok) throw new Error("Could not load the comparison");
      return response.json();
    },
  });

  const change = (task: Task, index: number, patch: Partial<ModelMix[Task][number]>) =>
    setMix(current => ({ ...current, [task]: current[task].map((entry, i) => i === index ? { ...entry, ...patch } : entry) }));

  const save = async () => {
    setSaving(true);
    try {
      const response = await fetch("/api/admin/settings/model-mix", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mix),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to save the model mix");
      setMix(data.modelMix);
      toast({ title: "Saved", description: "New AI requests now use this mix." });
    } catch (error: any) {
      toast({ title: "Not saved", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Model Mix</CardTitle>
        <CardDescription>Give trial models a share of real requests to see which is best, fastest and cheapest. The main model keeps the rest. If a trial model fails, the backup model steps in.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {TASKS.map(({ id, label }) => (
          <div key={id} className="space-y-2">
            <h3 className="text-sm font-medium">{label}</h3>
            <p className="text-sm text-muted-foreground">
              Main: {mainModels[id]} ({100 - mix[id].reduce((sum, entry) => sum + (entry.percent || 0), 0)}%)
            </p>
            {mix[id].map((entry, index) => (
              <div key={index} className="flex items-center gap-2">
                <Input aria-label={`${label} trial model ${index + 1}`} value={entry.model} placeholder="vendor/model" onChange={event => change(id, index, { model: event.target.value })} />
                <Input aria-label={`${label} trial share ${index + 1}`} type="number" min={1} max={80} className="w-20" value={entry.percent || ""} onChange={event => change(id, index, { percent: Number(event.target.value) })} />
                <span className="text-sm">%</span>
                <Button variant="ghost" size="icon" aria-label={`Remove ${entry.model || "trial model"}`} onClick={() => setMix(current => ({ ...current, [id]: current[id].filter((_, i) => i !== index) }))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <Button variant="outline" size="sm" className="gap-2" onClick={() => setMix(current => ({ ...current, [id]: [...current[id], { model: "", percent: 10 }] }))}>
              <Plus className="h-4 w-4" /> Add trial model
            </Button>
          </div>
        ))}
        <Button onClick={save} disabled={saving} className="gap-2">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save Model Mix
        </Button>

        <div className="space-y-2">
          <h3 className="text-sm font-medium">Results on real requests (last 30 days)</h3>
          {comparison.isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
          {comparison.isError && <p className="text-sm text-destructive">Could not load the comparison.</p>}
          {comparison.data && !comparison.data.models.length && <p className="text-sm text-muted-foreground">No requests yet. Results appear once a mix is saved and people use AI.</p>}
          {TASKS.map(({ id, label }) => {
            const rows = comparison.data?.models.filter(row => row.task === id) ?? [];
            return rows.length > 0 && (
              <Table key={id}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{label}</TableHead>
                    <TableHead>Requests</TableHead>
                    <TableHead>Passed checks</TableHead>
                    <TableHead>Failed / backup</TableHead>
                    <TableHead>Score</TableHead>
                    <TableHead>Typical / slow</TableHead>
                    <TableHead>Avg cost</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map(row => (
                    <TableRow key={row.model}>
                      <TableCell className="font-mono text-xs">{row.model}</TableCell>
                      <TableCell>
                        {row.requests} <span className="text-muted-foreground">({row.users} {row.users === 1 ? "person" : "people"})</span>
                        {row.requests < ENOUGH_REQUESTS && <div className="text-xs text-muted-foreground">too few to judge</div>}
                      </TableCell>
                      <TableCell>{row.requests ? `${Math.round(row.passed / row.requests * 100)}%` : "–"}</TableCell>
                      <TableCell>{row.failed} / {row.neededBackup}</TableCell>
                      <TableCell>{show(row.averageScore, value => value.toFixed(0))}</TableCell>
                      <TableCell>{show(row.medianSeconds, value => `${value.toFixed(0)}s`)} / {show(row.p95Seconds, value => `${value.toFixed(0)}s`)}</TableCell>
                      <TableCell>
                        {show(row.averageCostUsd, value => `$${value.toFixed(4)}`)}
                        {row.unknownCost > 0 && <div className="text-xs text-muted-foreground">{row.unknownCost} unknown</div>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
