import { useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { DataBinding, DataBindingProperty, DataRule, DataRuleOp, LabelDesign, LabelElement } from "../types";
import { Button, ColorInput, IconButton, Select, TextInput } from "./controls";
import {
  HIDE,
  MAX_BINDINGS,
  MAX_BINDING_IMAGES,
  MAX_RULES,
  RULE_OPS,
  SHOW,
  bindableProperties,
  bindingOutcome,
  cellColor,
  imageKey,
  layerColor,
  opTakesValue,
  overrideKey,
  resultIsUsable,
  unusableRecords,
  without,
} from "../lib/dataRules";
import { readPicture } from "../lib/pictureFiles";
import { newId } from "../lib/units";
import { tr } from "../i18n";

const NONE = -1;
/** The colour a new colour rule starts on: a warning red, there to be changed. */
const RULE_COLOR = "#c62828";

const propertyLabel = (property: DataBindingProperty): string =>
  property === "visible" ? tr("dataBindings.visibility") : property === "color" ? tr("dataBindings.colour") : tr("dataBindings.picture");

const opLabel = (op: DataRuleOp): string => {
  switch (op) {
    case "yes":
      return tr("dataBindings.isYes");
    case "no":
      return tr("dataBindings.isNo");
    case "is":
      return tr("dataBindings.isExactly");
    case "isNot":
      return tr("dataBindings.isNot");
    case "contains":
      return tr("dataBindings.contains");
    case "gt":
      return tr("dataBindings.isMoreThan");
    case "gte":
      return tr("dataBindings.isAtLeast");
    case "lt":
      return tr("dataBindings.isLessThan");
    case "lte":
      return tr("dataBindings.isAtMost");
    case "empty":
      return tr("dataBindings.isEmpty");
    default:
      return tr("dataBindings.isNotEmpty");
  }
};

const titleOf = (layer: LabelElement, property: DataBindingProperty) =>
  tr("dataBindings.nameProperty", { name: layer.name, property: propertyLabel(property) });

const columnKey = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** A binding as it starts: reading the column named like the layer, or a first rule to fill in. */
const newBinding = (layer: LabelElement, property: DataBindingProperty, columns: string[]): DataBinding => {
  const named = columns.findIndex((c) => columnKey(c) !== "" && columnKey(c) === columnKey(layer.name));
  const base = { id: newId(), layerId: layer.id, property };
  if (property === "image") return { ...base, column: Math.max(named, 0), rules: [], images: [] };
  if (named >= 0) return { ...base, column: named, rules: [] };
  return property === "visible"
    ? { ...base, rules: [{ id: newId(), column: 0, op: "yes", value: "", result: SHOW }], otherwise: HIDE }
    : { ...base, rules: [{ id: newId(), column: 0, op: "gt", value: "", result: RULE_COLOR }] };
};

const smallHeading = "text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]";
const note = "text-[11px] leading-snug text-[var(--text-faint)]";

/* ------------------------------------------------------------------ what a rule gives */

/** The control that sets what a rule (or an override) gives the layer. */
const ResultField = ({
  binding,
  label,
  value,
  onChange,
}: {
  binding: DataBinding;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) => {
  if (binding.property === "visible") {
    return (
      <Select
        label={label}
        value={value === HIDE ? HIDE : SHOW}
        options={[
          { label: tr("dataBindings.showTheLayer"), value: SHOW },
          { label: tr("dataBindings.hideTheLayer"), value: HIDE },
        ]}
        onChange={onChange}
      />
    );
  }
  if (binding.property === "color") return <ColorInput label={label} value={value} onChange={onChange} />;
  const images = binding.images ?? [];
  const known = images.some((i) => i.name === value);
  return (
    <Select
      label={label}
      value={known ? value : ""}
      options={[
        ...(known ? [] : [{ label: images.length ? tr("dataBindings.chooseAPicture") : tr("dataBindings.addPicturesFirst"), value: "" }]),
        ...images.map((i) => ({ label: i.name, value: i.name })),
      ]}
      onChange={onChange}
    />
  );
};

/* ------------------------------------------------------------------ one binding */

const BindingCard = ({
  binding,
  layer,
  columns,
  rows,
  onChange,
  onRemove,
}: {
  binding: DataBinding;
  layer: LabelElement;
  columns: string[];
  rows: string[][];
  onChange: (update: (binding: DataBinding) => DataBinding) => void;
  onRemove: () => void;
}) => {
  const title = titleOf(layer, binding.property);
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const unusable = useMemo(() => unusableRecords(binding, rows), [binding, rows]);
  const columnOptions = columns.map((name, i) => ({ label: name, value: i }));
  const images = binding.images ?? [];

  const setRule = (id: string, patch: Partial<DataRule>) =>
    onChange((b) => ({ ...b, rules: b.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
  const addRule = () =>
    onChange((b) => ({
      ...b,
      rules: [
        ...b.rules,
        {
          id: newId(),
          column: Math.max(b.rules[b.rules.length - 1]?.column ?? b.column ?? 0, 0),
          op: b.property === "visible" ? "yes" : b.property === "color" ? "gt" : "is",
          value: "",
          result: b.property === "visible" ? SHOW : b.property === "color" ? RULE_COLOR : (b.images?.[0]?.name ?? ""),
        },
      ],
    }));

  const addPictures = async (files: File[]) => {
    setError(null);
    for (const file of files) {
      try {
        const { src } = await readPicture(file);
        onChange((b) => {
          const others = (b.images ?? []).filter((i) => imageKey(i.name) !== imageKey(file.name));
          return others.length >= MAX_BINDING_IMAGES ? b : { ...b, images: [...others, { name: file.name, src }] };
        });
      } catch (e) {
        setError(e instanceof Error ? e.message : tr("dataBindings.thatPictureCouldNotBeRead"));
      }
    }
  };

  const directHint =
    binding.property === "visible"
      ? tr("dataBindings.anEmptyCellNoFalseOr")
      : binding.property === "color"
        ? tr("dataBindings.aColourNameOrAHex")
        : tr("dataBindings.theFileNameOfOneOf");

  return (
    <div
      role="group"
      aria-label={title}
      className="flex flex-col gap-2.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-2"
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="min-w-0 truncate text-[11px] font-semibold text-[var(--text)]">{title}</h4>
        <IconButton title={tr("dataBindings.removeTitle", { title })} danger onClick={onRemove}>
          ✕
        </IconButton>
      </div>

      <Select
        label={tr("dataBindings.readStraightFrom")}
        value={binding.column !== undefined && binding.column < columns.length ? binding.column : NONE}
        options={[{ label: tr("dataBindings.noColumnOnlyTheRules"), value: NONE }, ...columnOptions]}
        hint={binding.column !== undefined ? directHint : undefined}
        onChange={(column) =>
          onChange((b) => (column >= 0 ? { ...b, column } : without(b, "column")))
        }
      />

      {binding.rules.map((rule, i) => (
        <div
          key={rule.id}
          role="group"
          aria-label={tr("dataBindings.ruleN", { n: i + 1 })}
          className="flex flex-col gap-2 border-t border-[var(--border)] pt-2"
        >
          <div className="flex items-center justify-between">
            <span className={smallHeading}>{tr("dataBindings.ruleN", { n: i + 1 })}</span>
            <IconButton
              title={tr("dataBindings.removeRuleN", { n: i + 1 })}
              danger
              onClick={() => onChange((b) => ({ ...b, rules: b.rules.filter((r) => r.id !== rule.id) }))}
            >
              ✕
            </IconButton>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Select
              label={tr("dataBindings.when")}
              value={Math.min(rule.column, columns.length - 1)}
              options={columnOptions}
              onChange={(column) => setRule(rule.id, { column })}
            />
            <Select
              label={tr("dataBindings.condition")}
              value={rule.op}
              options={RULE_OPS.map((op) => ({ label: opLabel(op), value: op }))}
              onChange={(op) => setRule(rule.id, { op })}
            />
            {opTakesValue(rule.op) && (
              <TextInput label={tr("dataBindings.thisValue")} value={rule.value} onChange={(value) => setRule(rule.id, { value })} />
            )}
            <ResultField
              binding={binding}
              label={tr("dataBindings.then")}
              value={rule.result}
              onChange={(result) => setRule(rule.id, { result })}
            />
          </div>
        </div>
      ))}

      {binding.rules.length > 0 && binding.property === "visible" && (
        <Select
          label={tr("dataBindings.otherwise")}
          value={binding.otherwise === SHOW || binding.otherwise === HIDE ? binding.otherwise : ""}
          options={[
            { label: binding.column !== undefined ? tr("dataBindings.asTheColumnSays") : tr("dataBindings.asInTheDesign"), value: "" },
            { label: tr("dataBindings.showTheLayer"), value: SHOW },
            { label: tr("dataBindings.hideTheLayer"), value: HIDE },
          ]}
          onChange={(otherwise) =>
            onChange((b) => (otherwise ? { ...b, otherwise } : without(b, "otherwise")))
          }
        />
      )}
      {binding.rules.length > 1 && <p className={note}>{tr("dataBindings.theFirstRuleThatHoldsWins")}</p>}

      {binding.property === "image" && (
        <div className="flex flex-col gap-1.5 border-t border-[var(--border)] pt-2">
          <span className={smallHeading}>{tr("dataBindings.pictures")}</span>
          {images.length === 0 ? (
            <p className={note}>{tr("dataBindings.addThePicturesTheRecordsChoose")}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {images.map((image) => (
                <li key={image.name} className="flex items-center gap-2 text-[11px] text-[var(--text-dim)]">
                  <img src={image.src} alt="" className="h-6 w-6 shrink-0 rounded-[3px] border border-[var(--border)] object-cover" />
                  <div className="min-w-0 flex-1 truncate">{image.name}</div>
                  <IconButton
                    title={tr("dataBindings.removeTitle", { title: image.name })}
                    danger
                    onClick={() => onChange((b) => ({ ...b, images: (b.images ?? []).filter((i) => i.name !== image.name) }))}
                  >
                    ✕
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
          <input
            ref={fileInput}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
            aria-label={tr("dataBindings.picturesForName", { name: layer.name })}
            className="hidden"
            onChange={(e) => {
              void addPictures(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <div>
            <Button onClick={() => fileInput.current?.click()} disabled={images.length >= MAX_BINDING_IMAGES}>
              {tr("dataBindings.addPictures")}
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-[11px] font-medium leading-snug text-[var(--danger)]">
          {error}
        </p>
      )}
      {unusable > 0 && (
        <p className="text-[11px] leading-snug text-[var(--text-dim)]" data-testid="binding-unusable">
          {binding.property === "image"
            ? tr("dataBindings.countRecordsAskForAPicture", { count: unusable })
            : tr("dataBindings.countRecordsAskForAColour", { count: unusable })}
        </p>
      )}
      <div>
        <Button onClick={addRule} disabled={binding.rules.length >= MAX_RULES || columns.length === 0}>
          {tr("dataBindings.addARule")}
        </Button>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ all of them */

/**
 * The layers that follow the data: for each, what of it the records decide
 * (shown or hidden, its colour, its picture), the column that says so
 * outright, and the rules that say so by condition.
 */
export const BindingsEditor = ({
  design,
  columns,
  rows,
  bindings,
  onChange,
}: {
  design: LabelDesign;
  columns: string[];
  rows: string[][];
  bindings: DataBinding[];
  onChange: Dispatch<SetStateAction<DataBinding[]>>;
}) => {
  const taken = new Set(bindings.map((b) => overrideKey(b.layerId, b.property)));
  /** Every layer × what of it can follow the data, less what already does. Topmost layer first, as the Layers panel has them. */
  const choices = [...design.elements]
    .reverse()
    .flatMap((layer) => bindableProperties(layer).map((property) => ({ layer, property })))
    .filter((c) => !taken.has(overrideKey(c.layer.id, c.property)));

  return (
    <div className="flex flex-col gap-3">
      <h3 className={smallHeading}>{tr("dataBindings.layersThatFollowTheData")}</h3>
      <p className={note}>{tr("dataBindings.showOrHideALayerChange")}</p>
      {bindings.map((binding) => {
        const layer = design.elements.find((e) => e.id === binding.layerId);
        if (!layer) return null;
        return (
          <BindingCard
            key={binding.id}
            binding={binding}
            layer={layer}
            columns={columns}
            rows={rows}
            onChange={(update) => onChange((prev) => prev.map((b) => (b.id === binding.id ? update(b) : b)))}
            onRemove={() => onChange((prev) => prev.filter((b) => b.id !== binding.id))}
          />
        );
      })}
      {choices.length > 0 && bindings.length < MAX_BINDINGS && (
        <Select
          label={tr("dataBindings.bindALayerToTheData")}
          value=""
          options={[
            { label: tr("dataBindings.chooseWhatFollowsTheData"), value: "" },
            ...choices.map((c) => ({ label: titleOf(c.layer, c.property), value: overrideKey(c.layer.id, c.property) })),
          ]}
          onChange={(key) => {
            const choice = choices.find((c) => overrideKey(c.layer.id, c.property) === key);
            if (choice) onChange((prev) => [...prev, newBinding(choice.layer, choice.property, columns)]);
          }}
        />
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ one record */

/** What the data gives a layer, in words: for "Follow the data (…)". */
const outcomeWords = (binding: DataBinding, result: string | null): string => {
  if (result === null || !resultIsUsable(binding, result)) return tr("dataBindings.asDesigned");
  if (binding.property === "visible") return result === SHOW ? tr("dataBindings.shown") : tr("dataBindings.hidden");
  return binding.property === "color" ? (cellColor(result) ?? result) : result;
};

/**
 * The record on show, and what is put right for it alone: the cells it came
 * with, the text of each filled layer, and each bound layer's outcome — all
 * of which can be overridden here while every other record keeps following
 * the data.
 */
export const RecordPanel = ({
  design,
  columns,
  row,
  index,
  count,
  mapping,
  bindings,
  overrides,
  onOverride,
  onReset,
  onStep,
}: {
  design: LabelDesign;
  columns: string[];
  row: string[];
  index: number;
  count: number;
  mapping: Record<string, number>;
  bindings: DataBinding[];
  /** What is overridden for this record. */
  overrides: Record<string, string>;
  /** Sets one override, or with `undefined` puts that layer back on the data. */
  onOverride: (key: string, value: string | undefined) => void;
  onReset: () => void;
  onStep: (by: number) => void;
}) => {
  const textLayers = design.elements.filter(
    (e) => (e.type === "text" || e.type === "number") && (mapping[e.id] ?? NONE) >= 0 && mapping[e.id] < columns.length
  );
  const bound = bindings.flatMap((binding) => {
    const layer = design.elements.find((e) => e.id === binding.layerId);
    return layer ? [{ binding, layer }] : [];
  });
  const overridden = Object.keys(overrides).length > 0;

  return (
    <div
      role="group"
      aria-label={tr("dataBindings.thisRecord")}
      className="flex flex-col gap-2.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5"
    >
      <div className="flex items-center gap-2">
        <IconButton title={tr("dataBindings.backOneRecord")} disabled={index <= 0} onClick={() => onStep(-1)}>
          ‹
        </IconButton>
        <div className="min-w-[7rem] text-center text-[11px] font-medium text-[var(--text)]" aria-live="polite" data-testid="record-position">
          {tr("dataBindings.recordIndexOfCount", { index: index + 1, count })}
        </div>
        <IconButton title={tr("dataBindings.forwardOneRecord")} disabled={index >= count - 1} onClick={() => onStep(1)}>
          ›
        </IconButton>
        {overridden && (
          <div className="ml-auto">
            <Button onClick={onReset}>{tr("dataBindings.followTheDataAgain")}</Button>
          </div>
        )}
      </div>

      <dl className="flex max-h-16 flex-wrap gap-x-3 gap-y-0.5 overflow-y-auto text-[11px] leading-snug" data-testid="record-cells">
        {columns.map((name, i) => (
          <div key={i} className="flex min-w-0 gap-1">
            <dt className="shrink-0 text-[var(--text-faint)]">{name}:</dt>
            <dd className="max-w-[14rem] truncate text-[var(--text)]">{row[i] || "—"}</dd>
          </div>
        ))}
      </dl>

      {textLayers.length + bound.length > 0 && (
        <>
          <div className="grid grid-cols-3 gap-x-3 gap-y-2">
            {textLayers.map((layer) => {
              const cell = row[mapping[layer.id]] ?? "";
              const key = overrideKey(layer.id, "text");
              return (
                <TextInput
                  key={key}
                  label={tr("dataBindings.nameText", { name: layer.name })}
                  value={overrides[key] ?? cell}
                  onChange={(text) => onOverride(key, text === cell ? undefined : text)}
                />
              );
            })}
            {bound.map(({ binding, layer }) => {
              const key = overrideKey(layer.id, binding.property);
              const outcome = bindingOutcome(binding, row).result;
              const follow = { label: tr("dataBindings.followTheDataWhat", { what: outcomeWords(binding, outcome) }), value: "" };
              const value = overrides[key];
              const label = tr("dataBindings.titleHere", { title: titleOf(layer, binding.property) });
              if (binding.property === "visible") {
                return (
                  <Select
                    key={key}
                    label={label}
                    value={value === SHOW || value === HIDE ? value : ""}
                    options={[follow, { label: tr("dataBindings.showTheLayer"), value: SHOW }, { label: tr("dataBindings.hideTheLayer"), value: HIDE }]}
                    onChange={(next) => onOverride(key, next || undefined)}
                  />
                );
              }
              if (binding.property === "image") {
                const images = binding.images ?? [];
                return (
                  <Select
                    key={key}
                    label={label}
                    value={value !== undefined && images.some((i) => i.name === value) ? value : ""}
                    options={[follow, ...images.map((i) => ({ label: i.name, value: i.name }))]}
                    onChange={(next) => onOverride(key, next || undefined)}
                  />
                );
              }
              return (
                <div key={key} className="flex flex-col gap-2">
                  <Select
                    label={label}
                    value={value === undefined ? "" : "own"}
                    options={[follow, { label: tr("dataBindings.aColourOfItsOwn"), value: "own" }]}
                    onChange={(next) =>
                      onOverride(key, next ? ((outcome && cellColor(outcome)) ?? cellColor(layerColor(layer) ?? "") ?? "#000000") : undefined)
                    }
                  />
                  {value !== undefined && (
                    <ColorInput label={tr("dataBindings.colourForThisRecord")} value={value} onChange={(color) => onOverride(key, color)} />
                  )}
                </div>
              );
            })}
          </div>
          <p className={note}>{tr("dataBindings.whatYouChangeHereIsFor")}</p>
        </>
      )}
    </div>
  );
};
