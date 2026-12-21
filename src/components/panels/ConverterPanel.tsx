/**
 * Converter panel — the explicit decode → resample → encode pipeline:
 *   1 Source (library recording or uploaded file)
 *   2 Decode (browser codecs → Float32 PCM at a fixed rate)
 *   3 Target format (edits preset.conversion — part of the exportable preset)
 *   4 Encode & download (WAV via DataView, MP3 via lamejs)
 */
import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";
import {
  CircleAlert,
  Download,
  FileAudio,
  Info,
  ListPlus,
  LoaderCircle,
  Upload,
} from "lucide-react";
import { toast } from "sonner";

import { useAppStore } from "@/store/useAppStore";
import type { ConversionSettings, WavBitDepth } from "@/types/preset";
import { SAMPLE_RATE_CHOICES, mp3BitratesFor } from "@/types/preset";
import { decodeAudioBlob, resampleBuffer, DECODE_SAMPLE_RATE } from "@/lib/audio/decode";
import type { DecodedAudio } from "@/lib/audio/decode";
import { encodeWav } from "@/lib/audio/wav";
import { encodeMp3, MP3_SAMPLE_RATES, nearestMp3SampleRate } from "@/lib/audio/mp3";
import { applySinkId } from "@/lib/audio/sink";
import { downloadBlob } from "@/lib/files/download";
import { formatBytes, formatDuration, formatHz, slugifyFilename } from "@/lib/format";
import { InfoRow, SectionCard, SelectRow } from "@/components/controls";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const UPLOAD_VALUE = "__uploaded-file__";

interface SourceInfo {
  name: string;
  blob: Blob;
  mimeType: string;
  sizeBytes: number;
}

interface ConversionResult {
  blob: Blob;
  url: string;
  filename: string;
  mimeType: string;
  originalBytes: number;
  durationMs: number;
}

function mpegVersionFor(rate: number): string {
  if (rate >= 32000) return "MPEG-1";
  if (rate >= 16000) return "MPEG-2";
  return "MPEG-2.5";
}

function nearestIn(values: number[], target: number): number {
  return values.reduce((best, v) => (Math.abs(v - target) < Math.abs(best - target) ? v : best));
}

function stripExtension(name: string): string {
  return name.replace(/\.[a-z0-9]{1,5}$/i, "");
}

/** "My take" + 16000/mono/wav → "my-take_16khz_mono.wav" */
function buildFilename(sourceName: string, c: ConversionSettings): string {
  const k = c.sampleRate / 1000;
  const parts = [
    slugifyFilename(stripExtension(sourceName)),
    `${Number.isInteger(k) ? k : k.toString()}khz`,
    c.channels === 1 ? "mono" : "stereo",
  ];
  if (c.format === "mp3") parts.push(`${c.mp3BitrateKbps}kbps`);
  return `${parts.join("_")}.${c.format}`;
}

function StepTitle({ step, children }: { step: number; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 font-mono text-[11px] font-semibold text-primary">
        {step}
      </span>
      {children}
    </span>
  );
}

export function ConverterPanel() {
  const recordings = useAppStore((s) => s.recordings);
  const converterSourceId = useAppStore((s) => s.converterSourceId);
  const setConverterSourceId = useAppStore((s) => s.setConverterSourceId);
  const conversion = useAppStore((s) => s.preset.conversion);
  const updateConversion = useAppStore((s) => s.updateConversion);
  const outputDeviceId = useAppStore((s) => s.outputDeviceId);
  const addRecording = useAppStore((s) => s.addRecording);

  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [decoded, setDecoded] = useState<DecodedAudio | null>(null);
  const [decodeError, setDecodeError] = useState<string | null>(null);
  const [decoding, setDecoding] = useState(false);
  const decodeGeneration = useRef(0);

  const [converting, setConverting] = useState(false);
  const [convertError, setConvertError] = useState<string | null>(null);
  const [result, setResult] = useState<ConversionResult | null>(null);
  const resultRef = useRef<ConversionResult | null>(null);

  const [sinkWarning, setSinkWarning] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const decodeSupported = typeof OfflineAudioContext !== "undefined";

  // --- source resolution: a library recording (wins) or an uploaded file ---
  const selectedRecording = converterSourceId
    ? recordings.find((r) => r.id === converterSourceId) ?? null
    : null;
  const source: SourceInfo | null = selectedRecording
    ? {
        name: selectedRecording.name,
        blob: selectedRecording.blob,
        mimeType: selectedRecording.mimeType,
        sizeBytes: selectedRecording.sizeBytes,
      }
    : uploadedFile
      ? {
          name: uploadedFile.name,
          blob: uploadedFile,
          mimeType: uploadedFile.type || "unknown",
          sizeBytes: uploadedFile.size,
        }
      : null;
  const sourceBlob = source?.blob ?? null;

  /** Replace the conversion result, revoking the previous object URL. */
  const replaceResult = (next: ConversionResult | null) => {
    const prev = resultRef.current;
    if (prev && prev.url !== next?.url) URL.revokeObjectURL(prev.url);
    resultRef.current = next;
    setResult(next);
  };

  // Revoke the last result URL on unmount, and invalidate in-flight conversions.
  useEffect(() => {
    return () => {
      decodeGeneration.current += 1;
      if (resultRef.current) {
        URL.revokeObjectURL(resultRef.current.url);
        resultRef.current = null;
      }
    };
  }, []);

  // --- step 2: decode automatically whenever the source blob changes ---
  useEffect(() => {
    const generation = ++decodeGeneration.current;
    setDecoded(null);
    setDecodeError(null);
    setConvertError(null);
    replaceResult(null);
    if (!sourceBlob || !decodeSupported) {
      setDecoding(false);
      return;
    }
    setDecoding(true);
    decodeAudioBlob(sourceBlob).then(
      (d) => {
        if (decodeGeneration.current !== generation) return; // stale
        setDecoded(d);
        setDecoding(false);
      },
      (err: unknown) => {
        if (decodeGeneration.current !== generation) return; // stale
        setDecodeError(err instanceof Error ? err.message : String(err));
        setDecoding(false);
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceBlob, decodeSupported]);

  // Route the result player to the selected output device.
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !result) return;
    let cancelled = false;
    applySinkId(el, outputDeviceId).then((err) => {
      if (!cancelled) setSinkWarning(err);
    });
    return () => {
      cancelled = true;
    };
  }, [outputDeviceId, result]);

  // --- handlers ---

  const handleSourceSelect = (value: string) => {
    if (value === UPLOAD_VALUE) {
      setConverterSourceId(null); // fall back to the uploaded file
    } else {
      setConverterSourceId(value);
    }
  };

  const handleFileChosen = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-picking the same file
    if (!file) return;
    setUploadedFile(file);
    setConverterSourceId(null);
  };

  const handleFormatChange = (next: string) => {
    if (next !== "wav" && next !== "mp3") return; // radix emits "" on re-click
    if (next === "wav") {
      updateConversion({ format: "wav" });
      return;
    }
    const patch: Partial<ConversionSettings> = { format: "mp3" };
    let rate = conversion.sampleRate;
    if (!MP3_SAMPLE_RATES.includes(rate)) {
      rate = nearestMp3SampleRate(rate);
      patch.sampleRate = rate;
      toast.info(`Sample rate adjusted to ${formatHz(rate)}`, {
        description: "MP3 only allows MPEG-legal sample rates.",
      });
    }
    const bitrates = mp3BitratesFor(rate);
    if (!bitrates.includes(conversion.mp3BitrateKbps)) {
      patch.mp3BitrateKbps = nearestIn(bitrates, conversion.mp3BitrateKbps);
    }
    updateConversion(patch);
  };

  const handleSampleRateChange = (value: string) => {
    const rate = Number(value);
    const patch: Partial<ConversionSettings> = { sampleRate: rate };
    if (conversion.format === "mp3") {
      const bitrates = mp3BitratesFor(rate);
      if (!bitrates.includes(conversion.mp3BitrateKbps)) {
        const clamped = nearestIn(bitrates, conversion.mp3BitrateKbps);
        patch.mp3BitrateKbps = clamped;
        toast.info(`Bitrate adjusted to ${clamped} kbps`, {
          description: `${mpegVersionFor(rate)} at ${formatHz(rate)} allows ${bitrates[0]}–${bitrates[bitrates.length - 1]} kbps.`,
        });
      }
    }
    updateConversion(patch);
  };

  const handleConvert = async () => {
    if (!decoded || !source || converting) return;
    const settings = { ...conversion }; // snapshot at click time
    const sourceName = source.name;
    const originalBytes = source.sizeBytes;
    const generation = decodeGeneration.current; // stale if the source changes or we unmount
    setConverting(true);
    setConvertError(null);
    try {
      const resampled = await resampleBuffer(decoded.buffer, settings.sampleRate, settings.channels);
      // lamejs / WAV encoding is synchronous CPU work — let the spinner paint first.
      await new Promise((resolve) => setTimeout(resolve, 30));
      const blob =
        settings.format === "wav"
          ? encodeWav(resampled, settings.wavBitDepth)
          : encodeMp3(resampled, settings.mp3BitrateKbps);
      if (decodeGeneration.current !== generation) return; // stale — source changed or unmounted
      replaceResult({
        blob,
        url: URL.createObjectURL(blob),
        filename: buildFilename(sourceName, settings),
        mimeType: blob.type,
        originalBytes,
        durationMs: Math.round(decoded.durationSeconds * 1000),
      });
    } catch (err) {
      if (decodeGeneration.current !== generation) return; // stale — source changed or unmounted
      const message = err instanceof Error ? err.message : String(err);
      setConvertError(message);
      toast.error("Conversion failed", { description: message });
    } finally {
      setConverting(false);
    }
  };

  const handleAddToLibrary = () => {
    if (!result) return;
    addRecording({
      name: result.filename,
      blob: result.blob,
      mimeType: result.mimeType,
      sizeBytes: result.blob.size,
      durationMs: result.durationMs,
      origin: "conversion",
    });
    toast.success("Added to library", { description: result.filename });
  };

  // --- derived UI data ---

  const sourceOptions = [
    ...recordings.map((r) => ({
      value: r.id,
      label: `${r.name} · ${formatBytes(r.sizeBytes)}`,
    })),
    ...(uploadedFile ? [{ value: UPLOAD_VALUE, label: `Uploaded: ${uploadedFile.name}` }] : []),
  ];
  const sourceSelectValue = converterSourceId ?? (uploadedFile ? UPLOAD_VALUE : "");

  const sampleRateOptions = SAMPLE_RATE_CHOICES.filter(
    (r) => conversion.format === "wav" || MP3_SAMPLE_RATES.includes(r),
  ).map((r) => ({ value: String(r), label: formatHz(r) }));

  const bitrateOptions = mp3BitratesFor(conversion.sampleRate).map((b) => ({
    value: String(b),
    label: `${b} kbps`,
  }));

  const estimatedBytes = decoded
    ? conversion.format === "wav"
      ? 44 +
        conversion.sampleRate * conversion.channels * (conversion.wavBitDepth / 8) * decoded.durationSeconds
      : ((conversion.mp3BitrateKbps * 1000) / 8) * decoded.durationSeconds
    : null;

  const sizeChange =
    result && result.originalBytes > 0
      ? (1 - result.blob.size / result.originalBytes) * 100
      : null;

  const targetSummary = `${formatHz(conversion.sampleRate)} · ${conversion.channels === 1 ? "mono" : "stereo"} · ${conversion.format.toUpperCase()}`;

  return (
    <div className="grid gap-4">
      <SectionCard
        title="Why convert in the browser?"
        description="The pipeline behind this tab, spelled out."
      >
        <p className="text-sm text-muted-foreground">
          MediaRecorder only emits compressed containers — WebM/Opus in Chrome and Firefox,
          MP4/AAC in Safari — but speech APIs like Azure Speech or Whisper expect 16 kHz mono
          16-bit PCM WAV. This tab decodes anything the browser can play and re-encodes it to
          WAV or MP3 entirely client-side: no upload, no ffmpeg.
        </p>
      </SectionCard>

      {!decodeSupported ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>OfflineAudioContext is not available</AlertTitle>
          <AlertDescription>
            This browser cannot decode or resample audio offline, so the converter is disabled.
            Check the Support tab for details.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        {/* ---- Step 1: Source ---- */}
        <SectionCard
          title={<StepTitle step={1}>Source</StepTitle>}
          description="A recording from the library or any audio file."
          action={
            source ? (
              <Badge variant="secondary">Ready</Badge>
            ) : (
              <Badge variant="outline">Pick a source</Badge>
            )
          }
        >
          <SelectRow
            label="Recording from library"
            value={sourceSelectValue}
            options={sourceOptions}
            onChange={handleSourceSelect}
            placeholder={
              recordings.length === 0
                ? "No recordings yet — record one in the Recorder tab"
                : "Choose a recording…"
            }
            disabled={sourceOptions.length === 0}
            hint={'"To converter" on the Recorder tab preselects a recording here.'}
          />
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => fileInputRef.current?.click()}>
              <Upload data-icon="inline-start" />
              Upload audio file…
            </Button>
            <span className="text-xs text-muted-foreground">webm, ogg, m4a, mp3, wav, flac…</span>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,video/webm,.webm,.ogg,.oga,.m4a,.mp3,.wav,.flac,.aac,.mp4"
            className="hidden"
            onChange={handleFileChosen}
          />
          {source ? (
            <>
              <Separator />
              <div className="grid gap-1">
                <InfoRow label="Name" value={source.name} />
                <InfoRow label="Container" value={source.mimeType} />
                <InfoRow label="Size" value={formatBytes(source.sizeBytes)} />
              </div>
            </>
          ) : null}
        </SectionCard>

        {/* ---- Step 2: Decode ---- */}
        <SectionCard
          title={<StepTitle step={2}>Decode</StepTitle>}
          description="decodeAudioData turns the compressed container into raw PCM."
          action={
            decoding ? (
              <Badge variant="outline">Decoding…</Badge>
            ) : decodeError ? (
              <Badge variant="destructive">Failed</Badge>
            ) : decoded ? (
              <Badge variant="secondary">Decoded</Badge>
            ) : (
              <Badge variant="outline">Waiting</Badge>
            )
          }
        >
          {!source ? (
            <p className="text-sm text-muted-foreground">
              Select a source above — decoding starts automatically.
            </p>
          ) : decoding ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              Decoding {formatBytes(source.sizeBytes)}…
            </div>
          ) : decodeError ? (
            <Alert variant="destructive">
              <CircleAlert />
              <AlertTitle>Decode failed</AlertTitle>
              <AlertDescription>
                {decodeError} Codec support differs per browser — see the Support tab for what
                this browser can decode.
              </AlertDescription>
            </Alert>
          ) : decoded ? (
            <>
              <div className="grid gap-1">
                <InfoRow label="Duration" value={formatDuration(decoded.durationSeconds * 1000)} />
                <InfoRow
                  label="Channels"
                  value={`${decoded.numberOfChannels} (${
                    decoded.numberOfChannels === 1
                      ? "mono"
                      : decoded.numberOfChannels === 2
                        ? "stereo"
                        : "multichannel"
                  })`}
                />
                <InfoRow label="Decoded sample rate" value={formatHz(decoded.sampleRate)} />
              </div>
              <Alert>
                <Info />
                <AlertTitle>Decoded at a fixed rate</AlertTitle>
                <AlertDescription>
                  Browsers decode to the rate of the decoding context ({formatHz(DECODE_SAMPLE_RATE)}{" "}
                  here) — the container's original sample rate is not exposed by the Web Audio API.
                </AlertDescription>
              </Alert>
            </>
          ) : null}
        </SectionCard>

        {/* ---- Step 3: Target format ---- */}
        <SectionCard
          title={<StepTitle step={3}>Target format</StepTitle>}
          description="Stored in preset.conversion — exported with the preset."
          action={<Badge variant="outline">{targetSummary}</Badge>}
        >
          <div className="grid gap-1.5">
            <Label className="text-xs font-medium">Format</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              value={conversion.format}
              onValueChange={handleFormatChange}
            >
              <ToggleGroupItem value="wav">WAV (PCM)</ToggleGroupItem>
              <ToggleGroupItem value="mp3">MP3 (lamejs)</ToggleGroupItem>
            </ToggleGroup>
          </div>

          <SelectRow
            label="Sample rate"
            value={String(conversion.sampleRate)}
            options={sampleRateOptions}
            onChange={handleSampleRateChange}
            hint={
              conversion.format === "mp3"
                ? `MPEG-legal rates only — ${formatHz(conversion.sampleRate)} implies ${mpegVersionFor(conversion.sampleRate)} Layer III.`
                : "Resampled offline via OfflineAudioContext."
            }
          />

          <div className="grid gap-1.5">
            <Label className="text-xs font-medium">Channels</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              value={String(conversion.channels)}
              onValueChange={(v) => {
                if (v === "1" || v === "2") updateConversion({ channels: Number(v) as 1 | 2 });
              }}
            >
              <ToggleGroupItem value="1">Mono</ToggleGroupItem>
              <ToggleGroupItem value="2">Stereo</ToggleGroupItem>
            </ToggleGroup>
          </div>

          {conversion.format === "wav" ? (
            <SelectRow
              label="Bit depth"
              value={String(conversion.wavBitDepth)}
              options={[
                { value: "16", label: "16-bit PCM" },
                { value: "24", label: "24-bit PCM" },
                { value: "32", label: "32-bit float" },
              ]}
              onChange={(v) => updateConversion({ wavBitDepth: Number(v) as WavBitDepth })}
              hint="16-bit integer PCM is what most speech APIs expect."
            />
          ) : (
            <SelectRow
              label="Bitrate"
              value={String(conversion.mp3BitrateKbps)}
              options={bitrateOptions}
              onChange={(v) => updateConversion({ mp3BitrateKbps: Number(v) })}
              hint={`Valid bitrates depend on the MPEG version (${mpegVersionFor(conversion.sampleRate)} at ${formatHz(conversion.sampleRate)}).`}
            />
          )}

          {estimatedBytes != null ? (
            <>
              <Separator />
              <InfoRow label="Estimated output size" value={`≈ ${formatBytes(Math.round(estimatedBytes))}`} />
            </>
          ) : (
            <p className="text-xs text-muted-foreground">
              Output size estimate appears once a source is decoded.
            </p>
          )}
        </SectionCard>

        {/* ---- Step 4: Encode & download ---- */}
        <SectionCard
          title={<StepTitle step={4}>Encode &amp; download</StepTitle>}
          description="Resample offline, then encode entirely on this machine."
          action={
            result ? (
              <Badge variant="secondary">Done</Badge>
            ) : decoded ? (
              <Badge variant="outline">Ready</Badge>
            ) : (
              <Badge variant="outline">Waiting</Badge>
            )
          }
        >
          <Button onClick={handleConvert} disabled={!decoded || converting || !decodeSupported}>
            {converting ? (
              <LoaderCircle data-icon="inline-start" className="animate-spin" />
            ) : (
              <FileAudio data-icon="inline-start" />
            )}
            {converting ? "Converting…" : `Convert to ${conversion.format.toUpperCase()}`}
          </Button>

          {convertError ? (
            <Alert variant="destructive">
              <CircleAlert />
              <AlertTitle>Conversion failed</AlertTitle>
              <AlertDescription>{convertError}</AlertDescription>
            </Alert>
          ) : null}

          {result ? (
            <div className="grid gap-3">
              <Separator />
              <audio ref={audioRef} controls src={result.url} className="w-full" />
              {sinkWarning ? (
                <p className="text-xs text-muted-foreground">{sinkWarning}</p>
              ) : null}
              <div className="grid gap-1">
                <InfoRow label="Filename" value={result.filename} />
                <InfoRow label="Original size" value={formatBytes(result.originalBytes)} />
                <InfoRow label="Converted size" value={formatBytes(result.blob.size)} />
                <InfoRow
                  label="Size change"
                  value={
                    sizeChange == null
                      ? "—"
                      : sizeChange >= 0
                        ? `−${sizeChange.toFixed(1)}% smaller`
                        : `+${(-sizeChange).toFixed(1)}% larger`
                  }
                />
                <InfoRow label="Duration" value={formatDuration(result.durationMs)} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => downloadBlob(result.blob, result.filename)}>
                  <Download data-icon="inline-start" />
                  Download
                </Button>
                <Button variant="outline" onClick={handleAddToLibrary}>
                  <ListPlus data-icon="inline-start" />
                  Add to library
                </Button>
              </div>
            </div>
          ) : null}
        </SectionCard>
      </div>
    </div>
  );
}
