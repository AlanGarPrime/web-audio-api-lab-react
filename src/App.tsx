import {
  ArrowRightLeft,
  AudioWaveform,
  BadgeCheck,
  FileJson2,
  Github,
  Mic,
  Play,
  SlidersHorizontal,
  Speaker,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { ThemeToggle, useTheme } from "@/components/ThemeToggle";
import { useAppStore, type TabId } from "@/store/useAppStore";
import { DevicesPanel } from "@/components/panels/DevicesPanel";
import { RecorderPanel } from "@/components/panels/RecorderPanel";
import { PlayerPanel } from "@/components/panels/PlayerPanel";
import { GraphPanel } from "@/components/panels/GraphPanel";
import { ConverterPanel } from "@/components/panels/ConverterPanel";
import { PresetsPanel } from "@/components/panels/PresetsPanel";
import { SupportPanel } from "@/components/panels/SupportPanel";

interface TabDef {
  id: TabId;
  label: string;
  icon: LucideIcon;
  panel: React.ComponentType;
}

const TABS: TabDef[] = [
  { id: "devices", label: "Devices", icon: Speaker, panel: DevicesPanel },
  { id: "record", label: "Record", icon: Mic, panel: RecorderPanel },
  { id: "play", label: "Play", icon: Play, panel: PlayerPanel },
  { id: "graph", label: "Graph & FX", icon: SlidersHorizontal, panel: GraphPanel },
  { id: "convert", label: "Convert", icon: ArrowRightLeft, panel: ConverterPanel },
  { id: "presets", label: "Presets", icon: FileJson2, panel: PresetsPanel },
  { id: "support", label: "Support", icon: BadgeCheck, panel: SupportPanel },
];

export default function App() {
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const theme = useTheme();

  return (
    <TooltipProvider>
      <div className="relative isolate flex min-h-svh flex-col bg-background text-foreground">
        {/* Decorative background — low-opacity blobs, fixed so they don't scroll. */}
        <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
          <div className="absolute -top-48 left-1/2 h-120 w-184 -translate-x-1/2 rounded-full bg-primary/10 blur-3xl" />
          <div className="absolute -right-40 -bottom-48 h-96 w-xl rounded-full bg-primary/5 blur-3xl" />
        </div>

        <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur supports-backdrop-filter:bg-background/60">
          <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-3 px-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <AudioWaveform className="size-5" />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm leading-tight font-semibold">Web Audio Lab</h1>
                <p className="hidden truncate text-xs text-muted-foreground sm:block">
                  Explore, record, convert — every knob of the browser audio stack
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <ThemeToggle />
              <Button variant="ghost" size="icon" asChild>
                <a
                  href="https://github.com/AlanGarPrime/web-audio-api-lab-react"
                  target="_blank"
                  rel="noreferrer"
                  aria-label="View source on GitHub"
                  title="View source on GitHub"
                >
                  <Github />
                </a>
              </Button>
            </div>
          </div>
        </header>

        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as TabId)}
          className="flex-1 gap-0"
        >
          <div className="border-b">
            <div className="mx-auto w-full max-w-6xl overflow-x-auto px-4 py-2">
              <TabsList className="w-full min-w-max">
                {TABS.map(({ id, label, icon: Icon }) => (
                  <TabsTrigger key={id} value={id} className="px-3">
                    <Icon />
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
          </div>

          {TABS.map(({ id, panel: Panel }) => (
            <TabsContent
              key={id}
              value={id}
              // Keep Play, Record and Graph mounted across tab switches so the captured
              // player element / in-progress MediaRecorder survive navigation.
              forceMount={id === "play" || id === "record" || id === "graph" ? true : undefined}
              className="mx-auto w-full max-w-6xl px-4 py-6 data-[state=inactive]:hidden"
            >
              <Panel />
            </TabsContent>
          ))}
        </Tabs>

        <footer className="border-t py-6">
          <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-1 px-4 text-center text-xs text-muted-foreground sm:flex-row sm:text-left">
            <p>Everything runs locally in your browser — no audio ever leaves this page.</p>
            <p>Built with React, Vite, shadcn/ui and the Web Audio API</p>
          </div>
        </footer>
      </div>

      <Toaster position="bottom-right" richColors theme={theme} />
    </TooltipProvider>
  );
}
