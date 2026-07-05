/**
 * Small shared building blocks so every panel's controls look identical:
 * a labelled slider with live value, switch/select rows, read-only info rows
 * and a Card wrapper with a uniform header.
 */
import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

export interface SectionCardProps {
  title: ReactNode;
  description?: ReactNode;
  /** Rendered at the right edge of the header (e.g. an enable switch or badge). */
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}

export function SectionCard({
  title,
  description,
  action,
  children,
  className,
  contentClassName,
}: SectionCardProps) {
  return (
    <Card className={className}>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="text-base">{title}</CardTitle>
            {description ? <CardDescription>{description}</CardDescription> : null}
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </div>
      </CardHeader>
      <CardContent className={cn("grid gap-4", contentClassName)}>{children}</CardContent>
    </Card>
  );
}

export interface ParamSliderProps {
  label: ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  /** Formats the displayed value; defaults to the raw number. */
  format?: (value: number) => string;
  unit?: string;
  disabled?: boolean;
  hint?: ReactNode;
  className?: string;
}

export function ParamSlider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  format,
  unit,
  disabled,
  hint,
  className,
}: ParamSliderProps) {
  const display = format ? format(value) : String(Math.round(value * 1000) / 1000);
  return (
    <div className={cn("grid gap-1.5", className)}>
      <div className="flex items-baseline justify-between gap-2">
        <Label className={cn("text-xs font-medium", disabled && "opacity-50")}>{label}</Label>
        <span className={cn("font-mono text-xs tabular-nums text-muted-foreground", disabled && "opacity-50")}>
          {display}
          {unit ? ` ${unit}` : ""}
        </span>
      </div>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onValueChange={([v]) => onChange(v)}
      />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export interface SwitchRowProps {
  label: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  hint?: ReactNode;
  disabled?: boolean;
  className?: string;
}

export function SwitchRow({ label, checked, onCheckedChange, hint, disabled, className }: SwitchRowProps) {
  return (
    <div className={cn("flex items-center justify-between gap-3", className)}>
      <div className="space-y-0.5">
        <Label className={cn("text-sm", disabled && "opacity-50")}>{label}</Label>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <Switch checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} />
    </div>
  );
}

export interface SelectOption {
  value: string;
  label: ReactNode;
  disabled?: boolean;
}

export interface SelectRowProps {
  label: ReactNode;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  hint?: ReactNode;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}

export function SelectRow({
  label,
  value,
  options,
  onChange,
  hint,
  disabled,
  placeholder,
  className,
}: SelectRowProps) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Label className={cn("text-xs font-medium", disabled && "opacity-50")}>{label}</Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger className="w-full">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export interface InfoRowProps {
  label: ReactNode;
  value: ReactNode;
  className?: string;
}

/** Read-only key/value line for live readouts (track settings, context state…). */
export function InfoRow({ label, value, className }: InfoRowProps) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3 text-sm", className)}>
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-mono text-xs tabular-nums">{value}</span>
    </div>
  );
}
