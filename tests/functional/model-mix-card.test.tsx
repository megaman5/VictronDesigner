import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ModelMixCard } from "@/components/ModelMixCard";

afterEach(() => vi.unstubAllGlobals());

it("saves an edited mix and shows how each model did", async () => {
  const row = { task: "design", model: "gemini-4-helium", requests: 8, users: 1, passed: 6, needsReview: 1, failed: 0, neededBackup: 1, cancelled: 0, averageScore: 88, medianSeconds: 19, p95Seconds: 40, averageCostUsd: 0.055, unknownCost: 0 };
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    new Response(JSON.stringify(init?.method === "PUT" ? { modelMix: JSON.parse(String(init.body)) } : { models: [row] })));
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ModelMixCard initialMix={{ design: [{ model: "gemini-4-helium", percent: 20 }], wire: [] }} mainModels={{ design: "gemini-4-hydrogen", wire: "meta/muse-ember-1.1" }} />
    </QueryClientProvider>,
  );
  expect(screen.getByText("Main: gemini-4-hydrogen (80%)")).toBeInTheDocument();
  expect(await screen.findByText("75%")).toBeInTheDocument();
  expect(screen.getByText("too few to judge")).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Full designs trial share 1"), { target: { value: "30" } });
  fireEvent.click(screen.getByText("Save Model Mix"));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/settings/model-mix", expect.objectContaining({
    method: "PUT", body: JSON.stringify({ design: [{ model: "gemini-4-helium", percent: 30 }], wire: [] }),
  })));
});
