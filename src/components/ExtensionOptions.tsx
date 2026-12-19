import { useEffect, useMemo, useRef, useState } from "react";
import type { Control, OptionValue, OptionValues } from "../lib/extensions/api";
import { fitValues, isValueControl } from "../lib/extensions/api";
import { describeOptions } from "../lib/extensions/manager";
import { useExtensions } from "../lib/extensions/useExtensions";
import { ColorInput, InlineColor, InlineNumber, InlineSelect, NumberInput, Select, Slider, TextInput, Toggle } from "./controls";
import { tr } from "../i18n";

/**
 * A filter's or a tool's options, as its extension describes them — drawn
 * with the editor's own controls. The extension says "a slider from 0 to
 * 100 called Strength"; it never draws anything itself, so what is on
 * screen is the editor's, themed and keyboard-ready like the rest of it,
 * and nothing an extension sends can reach the page.
 *
 * Where the controls depend on the values (the extension gave a function,
 * not a list), the extension is asked again when a value changes; until it
 * answers, the last controls stay up.
 */
export const ExtensionOptions = ({
  kind,
  extension,
  id,
  values,
  onChange,
  layout = "stack",
}: {
  kind: "filter" | "tool" | "command";
  extension: string;
  id: string;
  values: OptionValues;
  onChange: (values: OptionValues) => void;
  /** Stacked, for a dialog — or in a row, for the options bar. */
  layout?: "stack" | "inline";
}) => {
  const states = useExtensions();
  const state = states.find((s) => s.id === extension);
  const info = (kind === "filter" ? state?.manifest.filters : kind === "tool" ? state?.manifest.tools : state?.manifest.commands)?.find((p) => p.id === id);
  const ready = state?.status === "ready" && !!info;
  const [asked, setAsked] = useState<{ key: string; controls: Control[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const key = `${kind}:${extension}:${id}`;
  const controls = useMemo(() => (asked?.key === key ? asked.controls : (info?.options ?? [])), [asked, key, info]);
  const dynamic = !!info?.dynamic;

  // The values the extension's function was last asked about: asked again only when they change.
  const valuesKey = JSON.stringify(values);
  const latest = useRef(values);
  latest.current = values;
  useEffect(() => {
    if (!ready || !dynamic) return;
    const stop = new AbortController();
    describeOptions(kind, extension, id, latest.current, stop.signal).then(
      (next) => {
        if (stop.signal.aborted) return;
        setProblem(null);
        setAsked({ key, controls: next });
      },
      (error: unknown) => {
        if (!stop.signal.aborted) setProblem(error instanceof Error ? error.message : String(error));
      }
    );
    return () => stop.abort();
  }, [ready, dynamic, kind, extension, id, key, valuesKey]);

  // The values are kept in step with the controls: a control that has just appeared brings its default,
  // a value that no longer fits is put right — so what is saved is what the extension will be given.
  const fitted = useMemo(() => fitValues(controls, values), [controls, values]);
  const fittedKey = JSON.stringify(fitted);
  const report = useRef(onChange);
  report.current = onChange;
  useEffect(() => {
    if (ready && fittedKey !== valuesKey) report.current(JSON.parse(fittedKey) as OptionValues);
  }, [ready, fittedKey, valuesKey]);

  if (!ready) {
    return <p className="text-[11px] leading-snug text-[var(--text-dim)]">{tr("extensionOptions.theExtensionIsNotRunning")}</p>;
  }

  const set = (controlId: string, value: OptionValue) => onChange({ ...fitted, [controlId]: value });
  const inline = layout === "inline";
  const shown = controls.filter((c) => c.type === "note" || !c.hidden);

  const body = shown.map((control, index) => {
    if (control.type === "note") {
      return inline ? null : (
        <p key={`note-${index}`} className="text-[11px] leading-snug text-[var(--text-faint)]">
          {control.text}
        </p>
      );
    }
    if (!isValueControl(control)) return null;
    const value = fitted[control.id];
    const wrap = (node: React.ReactNode) => (
      <fieldset key={control.id} disabled={control.disabled} className={`m-0 min-w-0 border-0 p-0 ${control.disabled ? "opacity-50" : ""}`}>
        {node}
      </fieldset>
    );
    switch (control.type) {
      case "slider":
        return wrap(
          inline ? (
            <InlineNumber label={control.label} value={value as number} min={control.min} max={control.max} step={control.step} suffix={control.unit} onChange={(v) => set(control.id, v)} />
          ) : (
            <Slider label={control.label} value={value as number} min={control.min} max={control.max} step={control.step} suffix={control.unit} resetTo={control.default} onChange={(v) => set(control.id, v)} />
          )
        );
      case "number":
        return wrap(
          inline ? (
            <InlineNumber label={control.label} value={value as number} min={control.min} max={control.max} step={control.step} suffix={control.unit} onChange={(v) => set(control.id, v)} />
          ) : (
            <NumberInput label={control.label} value={value as number} min={control.min} max={control.max} step={control.step} suffix={control.unit} allowMin noScrub onChange={(v) => set(control.id, v)} />
          )
        );
      case "toggle":
        return wrap(<Toggle label={control.label} checked={value as boolean} onChange={(v) => set(control.id, v)} />);
      case "select": {
        const options = control.choices.map((c) => ({ label: c.label, value: c.value }));
        return wrap(
          inline ? (
            <InlineSelect label={control.label} value={value as string} options={options} onChange={(v) => set(control.id, v)} />
          ) : (
            <Select label={control.label} value={value as string} options={options} onChange={(v) => set(control.id, v)} />
          )
        );
      }
      case "color":
        return wrap(
          inline ? (
            <InlineColor label={control.label} value={value as string} onChange={(v) => set(control.id, v)} />
          ) : (
            <ColorInput label={control.label} value={value as string} onChange={(v) => set(control.id, v)} />
          )
        );
      case "text":
        return wrap(<TextInput label={control.label} value={value as string} onChange={(v) => set(control.id, v.slice(0, control.maxLength))} />);
    }
  });

  return (
    <div className={inline ? "flex items-center gap-3" : "flex flex-col gap-3"} data-extension-options={key}>
      {body}
      {shown.length === 0 && !inline && <p className="text-[11px] text-[var(--text-dim)]">{tr("extensionOptions.thisHasNoOptions")}</p>}
      {problem && (
        <p role="alert" className="text-[11px] font-medium leading-snug text-[var(--danger)]">
          {problem}
        </p>
      )}
    </div>
  );
};

export default ExtensionOptions;
