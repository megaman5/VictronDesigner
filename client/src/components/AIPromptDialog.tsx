import { useState } from "react";
import { ImagePlus, Sparkles, X } from "lucide-react";
import { AIGenerationProgress, type AIGenerationProgressState } from "@/components/AIGenerationProgress";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { extractDesignRequirements, type DesignRequirements } from "@shared/design-requirements";

interface AIPromptDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Cancels a running generation. Closing the dialog only hides it. */
  onStop?: () => void;
  onGenerate?: (prompt: string, requirements?: DesignRequirements, referenceImage?: string) => void;
  systemVoltage?: number;
  existingComponents?: Array<{ id: string; name: string; type: string }>;
  isGenerating?: boolean;
  iterationProgress?: AIGenerationProgressState | null;
  isIterating?: boolean; // True when modifying existing design
  existingComponentsCount?: number; // Number of components in current design
}

// Pictures are shrunk before upload: a phone photo can be 5-10 MB, and the
// model reads labels and wiring just as well at this size.
const MAX_PICTURE_SIDE = 1600;

async function shrinkPicture(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, MAX_PICTURE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff"; // transparent PNGs would turn black as JPEG
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.9);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function AIPromptDialog({ open, onOpenChange, onStop, onGenerate, systemVoltage = 12, existingComponents = [], isGenerating = false, iterationProgress, isIterating = false, existingComponentsCount = 0 }: AIPromptDialogProps) {
  const [prompt, setPrompt] = useState("");
  const [picture, setPicture] = useState<string | null>(null);
  const [pictureError, setPictureError] = useState<string | null>(null);
  const addPicture = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) { setPictureError("That file is not a picture."); return; }
    try {
      setPicture(await shrinkPicture(file));
      setPictureError(null);
    } catch {
      setPictureError("Could not read that picture. Try a PNG or JPEG.");
    }
  };
  // A picture only makes sense for a new design; when iterating it is ignored.
  const sentPicture = isIterating ? undefined : picture ?? undefined;
  const [solarWatts, setSolarWatts] = useState('');
  const [batteryAh, setBatteryAh] = useState('');
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [conductors, setConductors] = useState('1');
  const [polarity, setPolarity] = useState('positive');
  const handleGenerate = () => {
    if (!prompt.trim() && !sentPicture) return;
    if (solarWatts || batteryAh || (fromId && toId)) {
      const requirements = extractDesignRequirements(prompt, systemVoltage);
      if (Number(solarWatts) > 0) requirements.aggregates = [...(requirements.aggregates ?? []).filter(a => a.type !== 'solar-panel'), { id: 'aggregate.solar-power', type: 'solar-panel', property: 'watts', minimum: Number(solarWatts) }];
      if (Number(batteryAh) > 0) requirements.aggregates = [...(requirements.aggregates ?? []).filter(a => a.type !== 'battery'), { id: 'aggregate.battery-capacity', type: 'battery', property: 'capacity', minimum: Number(batteryAh) }];
      if (fromId && toId && fromId !== toId) requirements.connections.push({ id: 'connection.reviewed', fromComponentId: fromId, toComponentId: toId, polarity, minimumWires: Math.min(20, Math.max(1, Number(conductors) || 1)), origin: 'explicit' });
      onGenerate?.(prompt, requirements, sentPicture);
      return;
    }
    if (sentPicture) onGenerate?.(prompt, undefined, sentPicture);
    else onGenerate?.(prompt);
  };

  const examplePrompts = isIterating ? [
    "Add a SmartShunt for battery monitoring",
    "Replace the MPPT controller with a larger 100/50 model",
    "Add AC and DC load circuits with proper fusing",
  ] : [
    "Design a 3kW solar system for an RV with 400Ah battery bank",
    "Create an off-grid home system with 5kW inverter and MPPT controller",
    "Setup a marine power system for a 40ft boat with shore power",
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            {isIterating ? "AI Design Iteration" : "AI System Designer"}
          </DialogTitle>
          <DialogDescription>
            {isIterating
              ? `Modify your existing design (${existingComponentsCount} components). Describe what you'd like to add, remove, or change.`
              : "Describe your power system requirements and let AI design the schematic for you"
            }
          </DialogDescription>
        </DialogHeader>

        {isGenerating ? (
          <>
            <AIGenerationProgress
              progress={iterationProgress ?? { iteration: 1, maxIterations: 6, phase: 'waiting', startedAt: Date.now() }}
              onStop={onStop ?? (() => onOpenChange(false))}
            />
            <p className="text-xs text-muted-foreground">You can close this window. The AI keeps working and the design appears on your canvas when it's done.</p>
          </>
        ) : (
          <div className="space-y-4 pt-4">
            <div className="space-y-2">
              <Label htmlFor="prompt">Describe your system</Label>
              <Textarea
                id="prompt"
                placeholder="Example: Design a 5kW solar system for an RV with 12V battery bank, MPPT controller, and shore power connection..."
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onPaste={(e) => {
                  const file = Array.from(e.clipboardData.files).find(f => f.type.startsWith("image/"));
                  if (file && !isIterating) { e.preventDefault(); void addPicture(file); }
                }}
                className="min-h-32 resize-none"
                data-testid="input-ai-prompt"
              />
              <p className="text-sm text-muted-foreground">Include the equipment, quantities, power needs, and connections you want in your design.</p>
            </div>

            {!isIterating && (
              <div className="space-y-2">
                <Label>Start from a picture (optional)</Label>
                {picture ? (
                  <div className="relative inline-block">
                    <img src={picture} alt="Picture to build from" className="max-h-48 rounded border" data-testid="img-ai-picture" />
                    <Button size="icon" variant="secondary" className="absolute right-1 top-1 h-7 w-7" onClick={() => setPicture(null)} aria-label="Remove picture" data-testid="button-remove-ai-picture">
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ) : (
                  <label className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed p-3 text-sm text-muted-foreground hover-elevate">
                    <ImagePlus className="h-4 w-4" />
                    Upload or paste a wiring diagram, sketch or photo. The AI rebuilds it as a design.
                    <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" data-testid="input-ai-picture" onChange={(e) => { void addPicture(e.target.files?.[0]); e.target.value = ""; }} />
                  </label>
                )}
                {pictureError && <p className="text-sm text-destructive">{pictureError}</p>}
              </div>
            )}

            <details className="rounded border p-3 text-sm">
              <summary className="cursor-pointer font-medium">Capacity and connection requirements (optional)</summary>
              <p className="my-2 text-muted-foreground">These are checked separately from the score. Other instructions in your prompt remain visible for review.</p>
              <div className="grid grid-cols-2 gap-3">
                <Label>Minimum solar watts<Input type="number" min="0" value={solarWatts} onChange={e => setSolarWatts(e.target.value)} aria-label="Minimum solar watts" /></Label>
                <Label>Battery bank Ah at system voltage<Input type="number" min="0" value={batteryAh} onChange={e => setBatteryAh(e.target.value)} aria-label="Battery bank Ah at system voltage" /></Label>
              </div>
              {existingComponents.length > 1 && <div className="mt-3 space-y-2">
                <Label>Required direct connection</Label>
                <div className="flex flex-wrap gap-2">
                  <select aria-label="Required connection source" className="border rounded bg-background p-2" value={fromId} onChange={e => setFromId(e.target.value)}><option value="">From equipment</option>{existingComponents.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                  <select aria-label="Required connection destination" className="border rounded bg-background p-2" value={toId} onChange={e => setToId(e.target.value)}><option value="">To equipment</option>{existingComponents.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                  <select aria-label="Required connection polarity" className="border rounded bg-background p-2" value={polarity} onChange={e => setPolarity(e.target.value)}>{['positive', 'negative', 'hot', 'neutral', 'ground'].map(p => <option key={p}>{p}</option>)}</select>
                  <Label>Conductor count<Input aria-label="Required conductor count" type="number" min="1" max="20" value={conductors} onChange={e => setConductors(e.target.value)} /></Label>
                </div>
              </div>}
            </details>

            <div className="space-y-2">
              <Label className="text-sm text-muted-foreground">Example Prompts</Label>
              <div className="space-y-2">
                {examplePrompts.map((example, i) => (
                  <button
                    key={i}
                    onClick={() => setPrompt(example)}
                    className="w-full text-left text-sm p-2 rounded-md border bg-background hover-elevate active-elevate-2 transition-colors"
                    data-testid={`example-prompt-${i}`}
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-4">
              <Button
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={isGenerating}
                data-testid="button-cancel-ai"
              >
                Cancel
              </Button>
              <Button
                onClick={handleGenerate}
                disabled={(!prompt.trim() && !sentPicture) || isGenerating}
                data-testid="button-generate-ai"
                className="gap-2"
              >
                <Sparkles className="h-4 w-4" />
                {isIterating ? "Iterate Design" : "Generate System"}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
