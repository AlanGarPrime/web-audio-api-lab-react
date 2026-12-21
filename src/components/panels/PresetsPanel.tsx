/**
 * Presets panel — the preset is the product. Edit name/notes, export the
 * current preset as JSON (copy/download), import a preset from a file or
 * pasted text, apply curated built-ins, and see how the JSON maps to plain
 * browser APIs in other projects.
 */
import { useMemo, useState } from "react";
import type { ChangeEvent } from "react";
import {
  Check,
  ChevronDown,
  CircleAlert,
  Copy,
  Download,
  RotateCcw,
  TriangleAlert,
  Upload,
} from "lucide-react";
import { toast } from "sonner";

import type { AudioPreset } from "@/types/preset";
import { BUILTIN_PRESETS } from "@/types/preset";
import { useAppStore } from "@/store/useAppStore";
import { parsePresetJson, serializePreset } from "@/lib/preset-io";
import { downloadText } from "@/lib/files/download";
import { formatHz, slugifyFilename } from "@/lib/format";
import { cn } from "@/lib/utils";

import { SectionCard } from "@/components/controls";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";

const USAGE_SNIPPET = `// Load an exported preset and feed it straight into browser APIs.
const preset = await (await fetch("my.preset.json")).json();

const stream = await navigator.mediaDevices.getUserMedia({
  audio: {
    echoCancellation: preset.capture.echoCancellation,
    noiseSuppression: preset.capture.noiseSuppression,
    autoGainControl: preset.capture.autoGainControl,
    channelCount: preset.capture.channelCount,
    ...(preset.capture.sampleRate ? { sampleRate: { ideal: preset.capture.sampleRate } } : {}),
  },
});

const rec = new MediaRecorder(stream, {
  mimeType: preset.recorder.mimeType === "auto" ? undefined : preset.recorder.mimeType,
  audioBitsPerSecond: preset.recorder.audioBitsPerSecond ?? undefined,
});
rec.start(preset.recorder.timesliceMs ?? undefined);`;

/** Derive 2-4 short fact badges from a preset (used for the built-in cards). */
function presetFacts(p: AudioPreset): string[] {
  const facts: string[] = [];

  const cap = p.capture;
  facts.push(
    `${cap.channelCount === 1 ? "Mono" : "Stereo"} capture${cap.sampleRate ? ` ${formatHz(cap.sampleRate)}` : ""}`,
  );

  const dspOn = [
    cap.echoCancellation ? "EC" : null,
    cap.noiseSuppression ? "NS" : null,
    cap.autoGainControl ? "AGC" : null,
  ].filter((n): n is string => n !== null);
  facts.push(
    dspOn.length === 3 ? "EC/NS/AGC on" : dspOn.length === 0 ? "EC/NS/AGC off" : `${dspOn.join("/")} on`,
  );

  const rec = p.recorder;
  if (rec.mimeType !== "auto" || rec.audioBitsPerSecond != null || rec.timesliceMs != null) {
    const codec =
      rec.mimeType === "auto"
        ? "Recorder"
        : rec.mimeType.includes("opus")
          ? "Opus"
          : (rec.mimeType.split("/")[1] ?? rec.mimeType).split(";")[0].toUpperCase();
    const bitrate = rec.audioBitsPerSecond != null ? ` ${Math.round(rec.audioBitsPerSecond / 1000)} kbps` : "";
    const chunks = rec.timesliceMs != null ? " chunks" : "";
    facts.push(`${codec}${bitrate}${chunks}`);
  }

  const conv = p.conversion;
  facts.push(
    conv.format === "wav"
      ? `→ WAV ${conv.wavBitDepth}-bit ${formatHz(conv.sampleRate)} ${conv.channels === 1 ? "mono" : "stereo"}`
      : `→ MP3 ${conv.mp3BitrateKbps} kbps ${formatHz(conv.sampleRate)}`,
  );

  const fx = [
    p.graph.gain.enabled ? "Gain" : null,
    p.graph.biquad.enabled ? "Filter" : null,
    p.graph.compressor.enabled ? "Compressor" : null,
    p.graph.distortion.enabled ? "Distortion" : null,
    p.graph.delay.enabled ? "Delay" : null,
    p.graph.panner.enabled ? "Pan" : null,
  ].filter((n): n is string => n !== null);
  if (fx.length > 0) facts.push(`FX: ${fx.join(" + ")}`);

  return facts.slice(0, 4);
}

export function PresetsPanel() {
  const preset = useAppStore((s) => s.preset);
  const setPresetName = useAppStore((s) => s.setPresetName);
  const loadPreset = useAppStore((s) => s.loadPreset);
  const resetPreset = useAppStore((s) => s.resetPreset);

  const [resetOpen, setResetOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [usageOpen, setUsageOpen] = useState(false);

  const json = useMemo(() => serializePreset(preset), [preset]);

  const handleCopy = async () => {
    const clipboard = navigator.clipboard;
    if (!clipboard || typeof clipboard.writeText !== "function") {
      toast.error("Clipboard API is unavailable here (needs a secure context) — select the JSON and copy it manually.");
      return;
    }
    try {
      await clipboard.writeText(json);
      toast.success("Preset JSON copied to clipboard.");
    } catch (err) {
      toast.error(`Copy failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleDownload = () => {
    const filename = `${slugifyFilename(preset.name)}.preset.json`;
    downloadText(json, filename);
    toast.success(`Downloading ${filename}`);
  };

  const runImport = (text: string) => {
    const result = parsePresetJson(text);
    if (!result.ok || !result.preset) {
      setImportError(result.error ?? "Could not parse the preset.");
      setImportWarnings([]);
      return;
    }
    loadPreset(result.preset);
    setImportError(null);
    setImportWarnings(result.warnings);
    toast.success(`Preset "${result.preset.name}" loaded — the effect graph was applied live.`);
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow picking the same file again
    if (!file) return;
    try {
      runImport(await file.text());
    } catch (err) {
      setImportError(`Could not read the file: ${err instanceof Error ? err.message : String(err)}`);
      setImportWarnings([]);
    }
  };

  const handleApplyBuiltin = (name: string, source: AudioPreset) => {
    // structuredClone so the built-in definition stays pristine when edited later.
    loadPreset(structuredClone(source));
    toast.success(`Applied "${name}" — the effect graph was updated live.`);
  };

  return (
    <div className="grid gap-4">
      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <div className="grid gap-4">
          {/* --- Preset identity --- */}
          <SectionCard
            title="Preset"
            description="Name and notes are exported with the JSON, so future-you knows what this configuration was for."
            action={
              <Dialog open={resetOpen} onOpenChange={setResetOpen}>
                <DialogTrigger asChild>
                  <Button variant="outline" size="sm">
                    <RotateCcw data-icon="inline-start" />
                    Reset to defaults
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Reset preset to defaults?</DialogTitle>
                    <DialogDescription>
                      Every capture, recorder, context, effect-graph and conversion setting will be replaced with
                      the defaults, and the live audio graph updates immediately. This cannot be undone — download
                      the current JSON first if you want to keep it.
                    </DialogDescription>
                  </DialogHeader>
                  <DialogFooter>
                    <DialogClose asChild>
                      <Button variant="outline">Cancel</Button>
                    </DialogClose>
                    <Button
                      variant="destructive"
                      onClick={() => {
                        resetPreset();
                        setResetOpen(false);
                        toast.success("Preset reset to defaults.");
                      }}
                    >
                      Reset preset
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            }
          >
            <div className="grid gap-1.5">
              <Label htmlFor="preset-name" className="text-xs font-medium">
                Name
              </Label>
              <Input
                id="preset-name"
                value={preset.name}
                placeholder="My capture preset"
                onChange={(e) => setPresetName(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="preset-notes" className="text-xs font-medium">
                Notes
              </Label>
              <Textarea
                id="preset-notes"
                value={preset.notes ?? ""}
                placeholder="What is this preset tuned for? (optional)"
                className="min-h-20"
                onChange={(e) => {
                  const notes = e.target.value;
                  loadPreset({ ...preset, notes: notes === "" ? undefined : notes });
                }}
              />
            </div>
          </SectionCard>

          {/* --- Import --- */}
          <SectionCard
            title="Import"
            description="Load a preset from a .json file or pasted text. Import is forgiving: missing sections fall back to defaults, and the effect graph is applied live on load."
          >
            <div className="grid gap-1.5">
              <Label htmlFor="preset-file" className="text-xs font-medium">
                From file
              </Label>
              <Input
                id="preset-file"
                type="file"
                accept=".json,application/json"
                onChange={handleFileChange}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="preset-paste" className="text-xs font-medium">
                Or paste JSON
              </Label>
              <Textarea
                id="preset-paste"
                value={pasteText}
                placeholder='{ "name": "…", "capture": { … } }'
                className="max-h-40 min-h-24 font-mono text-xs"
                spellCheck={false}
                onChange={(e) => setPasteText(e.target.value)}
              />
              <div>
                <Button size="sm" disabled={!pasteText.trim()} onClick={() => runImport(pasteText)}>
                  <Upload data-icon="inline-start" />
                  Import
                </Button>
              </div>
            </div>

            {importError ? (
              <Alert variant="destructive">
                <CircleAlert />
                <AlertTitle>Import failed</AlertTitle>
                <AlertDescription>{importError}</AlertDescription>
              </Alert>
            ) : null}

            {importWarnings.length > 0 ? (
              <Alert>
                <TriangleAlert />
                <AlertTitle>Imported with {importWarnings.length} warning{importWarnings.length === 1 ? "" : "s"}</AlertTitle>
                <AlertDescription>
                  <ul className="list-disc space-y-0.5 pl-4">
                    {importWarnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            ) : null}
          </SectionCard>
        </div>

        {/* --- Live JSON --- */}
        <SectionCard
          title="Current preset JSON"
          description="Updates live as you tweak any knob in the app. This exact file is what other projects consume."
          action={
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={handleCopy}>
                <Copy data-icon="inline-start" />
                Copy
              </Button>
              <Button variant="outline" size="sm" onClick={handleDownload}>
                <Download data-icon="inline-start" />
                Download
              </Button>
            </div>
          }
        >
          <ScrollArea className="max-h-96 rounded-lg border bg-muted/30">
            <pre className="px-3 py-2 font-mono text-xs leading-relaxed">{json}</pre>
            <ScrollBar orientation="horizontal" />
          </ScrollArea>
          <p className="text-xs text-muted-foreground">
            Saved as <span className="font-mono">{slugifyFilename(preset.name)}.preset.json</span> — the{" "}
            <span className="font-mono">createdAt</span> timestamp is stamped on export.
          </p>
        </SectionCard>
      </div>

      {/* --- Built-ins --- */}
      <SectionCard
        title="Built-in presets"
        description="Curated starting points for real-world pipelines. Applying one replaces the whole current preset."
        contentClassName="sm:grid-cols-2"
      >
        {BUILTIN_PRESETS.map((b) => (
          <div key={b.id} className="flex flex-col gap-2 rounded-lg border p-4">
            <div className="text-sm font-medium">{b.preset.name}</div>
            <p className="text-xs text-muted-foreground">{b.description}</p>
            <div className="flex flex-wrap gap-1.5">
              {presetFacts(b.preset).map((fact) => (
                <Badge key={fact} variant="secondary" className="font-mono text-[11px]">
                  {fact}
                </Badge>
              ))}
            </div>
            <div className="mt-auto pt-1">
              <Button variant="outline" size="sm" onClick={() => handleApplyBuiltin(b.preset.name, b.preset)}>
                <Check data-icon="inline-start" />
                Apply
              </Button>
            </div>
          </div>
        ))}
      </SectionCard>

      {/* --- Usage --- */}
      <Card>
        <Collapsible open={usageOpen} onOpenChange={setUsageOpen}>
          <CardHeader>
            <CollapsibleTrigger asChild>
              <button type="button" className="flex w-full items-start justify-between gap-3 text-left outline-none">
                <div className="grid gap-1">
                  <CardTitle className="text-base">Use it in your project</CardTitle>
                  <CardDescription>
                    The exported JSON maps 1:1 to browser APIs — no library needed.
                  </CardDescription>
                </div>
                <ChevronDown
                  className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform", usageOpen && "rotate-180")}
                />
              </button>
            </CollapsibleTrigger>
          </CardHeader>
          <CollapsibleContent>
            <CardContent className="grid gap-3 pt-2">
              <p className="text-sm text-muted-foreground">
                <span className="font-mono text-xs">capture</span> becomes{" "}
                <span className="font-mono text-xs">getUserMedia</span> constraints,{" "}
                <span className="font-mono text-xs">recorder</span> configures{" "}
                <span className="font-mono text-xs">MediaRecorder</span>, and{" "}
                <span className="font-mono text-xs">graph</span>/<span className="font-mono text-xs">conversion</span>{" "}
                describe the Web Audio effect chain and the offline WAV/MP3 export. A minimal consumer:
              </p>
              <div className="overflow-x-auto rounded-lg border bg-muted/30">
                <pre className="px-3 py-2 font-mono text-xs leading-relaxed">{USAGE_SNIPPET}</pre>
              </div>
            </CardContent>
          </CollapsibleContent>
        </Collapsible>
      </Card>
    </div>
  );
}
