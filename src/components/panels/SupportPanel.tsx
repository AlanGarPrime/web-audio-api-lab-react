/**
 * Support panel — a live capability report for the current browser:
 * MediaRecorder container/codec support, Web Audio & Media API probes,
 * getUserMedia constraint support and environment details, exportable
 * as a markdown report.
 */
import { useCallback, useMemo, useState } from "react";
import { Check, ClipboardCopy, Download, TriangleAlert, Waves, X } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { InfoRow, SectionCard } from "@/components/controls";
import {
  guessDefaultMimeType,
  probeFeatures,
  probeRecorderMimeTypes,
} from "@/lib/audio/support";
import type { FeatureEntry, MimeSupportEntry } from "@/lib/audio/support";
import { downloadText } from "@/lib/files/download";
import { formatHz, timestampForFilename } from "@/lib/format";
import { cn } from "@/lib/utils";

/** navigator fields that are not (or not yet) in the TS DOM lib. */
interface NavigatorExtras {
  userAgentData?: { platform?: string };
  deviceMemory?: number;
}

interface EnvInfo {
  userAgent: string;
  platform: string;
  hardwareConcurrency: number | undefined;
  deviceMemory: number | undefined;
  secureContext: boolean;
  language: string;
}

function readEnvironment(): EnvInfo {
  const nav = navigator as Navigator & NavigatorExtras;
  return {
    userAgent: nav.userAgent,
    platform: nav.userAgentData?.platform ?? nav.platform,
    hardwareConcurrency: nav.hardwareConcurrency,
    deviceMemory: nav.deviceMemory,
    secureContext: typeof window !== "undefined" && window.isSecureContext,
    language: nav.language,
  };
}

function SupportBadge({ supported }: { supported: boolean }) {
  return (
    <Badge
      variant={supported ? "default" : "outline"}
      className={cn(!supported && "text-muted-foreground")}
    >
      {supported ? <Check aria-hidden /> : <X aria-hidden />}
      {supported ? "Yes" : "No"}
    </Badge>
  );
}

function FeatureRow({ entry, stripPrefix }: { entry: FeatureEntry; stripPrefix?: string }) {
  const label = stripPrefix ? entry.label.replace(stripPrefix, "") : entry.label;
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border/50 pb-2 last:border-b-0 last:pb-0">
      <div className="min-w-0 space-y-0.5">
        <p className="text-sm leading-tight wrap-break-word">{label}</p>
        {entry.detail ? <p className="text-xs text-muted-foreground">{entry.detail}</p> : null}
      </div>
      <SupportBadge supported={entry.supported} />
    </div>
  );
}

function markdownTableRow(cells: string[]): string {
  return `| ${cells.map((c) => c.replace(/\|/g, "\\|")).join(" | ")} |`;
}

function buildMarkdownReport(args: {
  env: EnvInfo;
  mimes: MimeSupportEntry[];
  defaultMime: string | null;
  apis: FeatureEntry[];
  constraints: FeatureEntry[];
  defaultSampleRate: number | null;
}): string {
  const { env, mimes, defaultMime, apis, constraints, defaultSampleRate } = args;
  const mark = (s: boolean) => (s ? "✓" : "✗");
  const lines: string[] = [
    "# Web Audio Lab — browser capability report",
    "",
    `Generated: ${new Date().toISOString()}`,
    "",
    "## Environment",
    "",
    `- User agent: ${env.userAgent}`,
    `- Platform: ${env.platform}`,
    `- Logical CPU cores: ${env.hardwareConcurrency ?? "unknown"}`,
  ];
  if (env.deviceMemory != null) lines.push(`- Device memory: ~${env.deviceMemory} GB`);
  lines.push(
    `- Secure context: ${mark(env.secureContext)}`,
    `- Language: ${env.language}`,
    `- Default AudioContext sample rate: ${
      defaultSampleRate != null ? formatHz(defaultSampleRate) : "not detected"
    }`,
    "",
    "## Recording formats (MediaRecorder.isTypeSupported)",
    "",
    markdownTableRow(["Format", "MIME type", "Supported"]),
    markdownTableRow(["---", "---", "---"]),
  );
  for (const m of mimes) {
    lines.push(
      markdownTableRow([
        m.label,
        `\`${m.mimeType}\``,
        `${mark(m.supported)}${m.mimeType === defaultMime ? " (browser default)" : ""}`,
      ]),
    );
  }
  lines.push(
    "",
    "## Web Audio & Media APIs",
    "",
    markdownTableRow(["Feature", "Supported", "Notes"]),
    markdownTableRow(["---", "---", "---"]),
  );
  for (const f of apis) {
    lines.push(markdownTableRow([f.label, mark(f.supported), f.detail ?? ""]));
  }
  lines.push(
    "",
    "## getUserMedia constraints",
    "",
    markdownTableRow(["Constraint", "Supported", "Notes"]),
    markdownTableRow(["---", "---", "---"]),
  );
  for (const c of constraints) {
    lines.push(markdownTableRow([c.label, mark(c.supported), c.detail ?? ""]));
  }
  lines.push("");
  return lines.join("\n");
}

export function SupportPanel() {
  // All probes are synchronous & cheap; run them once per mount.
  const mimes = useMemo(() => probeRecorderMimeTypes(), []);
  const defaultMime = useMemo(() => guessDefaultMimeType(), []);
  const features = useMemo(() => probeFeatures(), []);
  const env = useMemo(() => readEnvironment(), []);

  const apis = useMemo(() => features.filter((f) => !f.id.startsWith("constraint-")), [features]);
  const constraints = useMemo(
    () => features.filter((f) => f.id.startsWith("constraint-")),
    [features],
  );

  const supportedCount = mimes.filter((m) => m.supported).length;
  const hasMediaRecorder = typeof MediaRecorder !== "undefined";

  const [defaultSampleRate, setDefaultSampleRate] = useState<number | null>(null);
  const [detectError, setDetectError] = useState<string | null>(null);

  const detectSampleRate = useCallback(() => {
    try {
      const Ctor =
        window.AudioContext ??
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) throw new Error("AudioContext is not supported in this browser");
      const ctx = new Ctor();
      const rate = ctx.sampleRate;
      void ctx.close().catch(() => undefined);
      setDefaultSampleRate(rate);
      setDetectError(null);
    } catch (err) {
      setDetectError(err instanceof Error ? err.message : String(err));
      setDefaultSampleRate(null);
    }
  }, []);

  const report = useCallback(
    () =>
      buildMarkdownReport({ env, mimes, defaultMime, apis, constraints, defaultSampleRate }),
    [env, mimes, defaultMime, apis, constraints, defaultSampleRate],
  );

  const copyReport = useCallback(async () => {
    const md = report();
    if (!navigator.clipboard?.writeText) {
      toast.error("Clipboard API is unavailable — use “Download .md” instead.");
      return;
    }
    try {
      await navigator.clipboard.writeText(md);
      toast.success("Capability report copied to clipboard");
    } catch {
      toast.error("Could not write to the clipboard — use “Download .md” instead.");
    }
  }, [report]);

  const downloadReport = useCallback(() => {
    downloadText(report(), `web-audio-support_${timestampForFilename()}.md`, "text/markdown");
    toast.success("Report downloaded");
  }, [report]);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Everything below is probed live in this browser — results differ per browser, version and
          OS.
        </p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={copyReport}>
            <ClipboardCopy aria-hidden /> Copy report
          </Button>
          <Button variant="outline" size="sm" onClick={downloadReport}>
            <Download aria-hidden /> Download .md
          </Button>
        </div>
      </div>

      <SectionCard
        title="Recording formats"
        description={
          <>
            What <code className="font-mono text-xs">MediaRecorder.isTypeSupported()</code> reports
            for common audio containers and codecs.
          </>
        }
      >
        {hasMediaRecorder ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Container / codec</TableHead>
                <TableHead>MIME type</TableHead>
                <TableHead className="text-right">Supported</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {mimes.map((m) => {
                const isDefault = m.mimeType === defaultMime;
                return (
                  <TableRow key={m.mimeType} className={cn(isDefault && "bg-primary/5")}>
                    <TableCell className="whitespace-normal">
                      <span className="inline-flex flex-wrap items-center gap-2">
                        {m.label}
                        {isDefault ? <Badge variant="secondary">browser default</Badge> : null}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {m.mimeType}
                    </TableCell>
                    <TableCell className="text-right">
                      <SupportBadge supported={m.supported} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
            <TableCaption>
              {supportedCount} of {mimes.length} formats supported by MediaRecorder in this
              browser.
            </TableCaption>
          </Table>
        ) : (
          <Alert variant="destructive">
            <TriangleAlert aria-hidden />
            <AlertTitle>MediaRecorder is not available</AlertTitle>
            <AlertDescription>
              This browser does not expose the MediaRecorder API, so no recording formats can be
              probed and the Recorder tab will not work.
            </AlertDescription>
          </Alert>
        )}
      </SectionCard>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="grid gap-4">
          <SectionCard
            title="Web Audio & Media APIs"
            description="Core building blocks this playground relies on."
            contentClassName="gap-2"
          >
            {apis.map((f) => (
              <FeatureRow key={f.id} entry={f} />
            ))}
          </SectionCard>
        </div>

        <div className="grid gap-4">
          <SectionCard
            title="getUserMedia constraints"
            description="Constraints this browser understands. Unsupported constraints are silently ignored by browsers — compare requested vs actual values in the Recorder tab's Live track card."
            contentClassName="gap-2"
          >
            {constraints.map((f) => (
              <FeatureRow key={f.id} entry={f} stripPrefix="Constraint: " />
            ))}
          </SectionCard>

          <SectionCard
            title="Environment"
            description="Details of the current browser and host."
            contentClassName="gap-2"
          >
            <div className="grid gap-1 text-sm">
              <span className="text-muted-foreground">User agent</span>
              <span className="font-mono text-xs break-all">{env.userAgent}</span>
            </div>
            <InfoRow label="Platform" value={env.platform || "—"} />
            <InfoRow
              label="Logical CPU cores"
              value={env.hardwareConcurrency != null ? String(env.hardwareConcurrency) : "—"}
            />
            {env.deviceMemory != null ? (
              <InfoRow label="Device memory" value={`~${env.deviceMemory} GB`} />
            ) : null}
            <InfoRow label="Secure context" value={env.secureContext ? "yes" : "no"} />
            <InfoRow label="Language" value={env.language} />
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">Default AudioContext sample rate</span>
              {defaultSampleRate != null ? (
                <span className="text-right font-mono text-xs tabular-nums">
                  {formatHz(defaultSampleRate)}
                </span>
              ) : (
                <Button variant="outline" size="xs" onClick={detectSampleRate}>
                  <Waves aria-hidden /> Detect
                </Button>
              )}
            </div>
            {detectError ? (
              <p className="text-xs text-destructive">Detection failed: {detectError}</p>
            ) : defaultSampleRate != null ? (
              <p className="text-xs text-muted-foreground">
                Reflects the sample rate of the current OS output device.
              </p>
            ) : null}
          </SectionCard>
        </div>
      </div>
    </div>
  );
}
