/**
 * What the compare view's "Compare with" list offers for a document, and
 * what each choice is called on the canvas.
 */
import type { LabelDesign } from "../../types";
import { isAdjustmentLayer } from "../adjustments";
import type { HistoryItem } from "../history";
import { formatTime } from "../../i18n/format";
import { tr } from "../../i18n";
import type { ComparePin, CompareSource } from "./compare";
import { sourceKey } from "./compare";

export interface CompareOption {
  /** `sourceKey` of the source it stands for. */
  value: string;
  label: string;
}

export interface CompareOptionGroup {
  label: string;
  options: CompareOption[];
}

export interface OptionsInput {
  design: LabelDesign;
  /** The other open documents. */
  others: { id: string; name: string }[];
  /** The selected layers, groups expanded to their members. */
  selected: string[];
  pins: ComparePin[];
  history: { items: HistoryItem[]; cursor: number };
}

const stepLabel = (item: HistoryItem, index: number) => (index === 0 ? tr("compare.startOfHistoryLabel", { label: item.label }) : tr("compare.stepIndexLabel", { index, label: item.label }));

/** Everything the label can be compared against right now, in groups. */
export const compareOptions = ({ design, others, selected, pins, history }: OptionsInput): CompareOptionGroup[] => {
  const key = (s: CompareSource) => sourceKey(s);
  const chosen = new Set(selected);
  const groups: CompareOptionGroup[] = [
    {
      label: tr("compare.groupDocument"),
      options: [
        { value: key({ kind: "original" }), label: tr("compare.asOpened") },
        ...pins.map((p) => ({ value: key({ kind: "pin", id: p.id }), label: tr("compare.pinnedAtTime", { time: formatTime(p.at, { seconds: true }) }) })),
      ],
    },
    {
      label: tr("compare.groupLayers"),
      options: [
        { value: key({ kind: "withoutSelected" }), label: tr("compare.withoutTheSelectedLayers") },
        { value: key({ kind: "plainSelected" }), label: tr("compare.selectedLayersUnedited") },
        { value: key({ kind: "ungraded" }), label: tr("compare.wholeLabelUngraded") },
      ],
    },
    {
      label: tr("compare.groupHistory"),
      // Newest first: the step wanted is usually a recent one.
      options: history.items
        .map((item, i) => ({
          value: key({ kind: "history", id: item.id }),
          label: tr("compare.stepNowAtTime", { step: stepLabel(item, i), now: i === history.cursor, time: formatTime(item.at, { seconds: true }) }),
        }))
        .reverse(),
    },
  ];
  // Any layer that paints, top first: usually a hidden original is what is wanted, so those say so.
  const layers = [...design.elements].reverse().filter((e) => !isAdjustmentLayer(e) && !chosen.has(e.id));
  if (layers.length) {
    groups.push({
      label: tr("compare.groupAnotherLayer"),
      options: layers.map((e) => ({ value: key({ kind: "layer", id: e.id }), label: e.visible ? e.name : tr("compare.nameHidden", { name: e.name }) })),
    });
  }
  if (others.length) {
    groups.push({ label: tr("compare.groupOtherDocuments"), options: others.map((d) => ({ value: key({ kind: "design", id: d.id }), label: d.name })) });
  }
  return groups;
};

/** What a source is called beside the word "Before" on the canvas. */
export const sourceLabel = (source: CompareSource, { design, others, selected, pins, history }: OptionsInput): string => {
  const names = selected.map((id) => design.elements.find((e) => e.id === id)?.name).filter((n): n is string => !!n);
  const which = names.length === 1 ? tr("compare.quotedName", { name: names[0] }) : tr("compare.countLayers", { count: names.length });
  switch (source.kind) {
    case "original":
      return tr("compare.asOpened");
    case "pin": {
      const p = pins.find((x) => x.id === source.id);
      return p ? tr("compare.pinnedAtTime", { time: formatTime(p.at, { seconds: true }) }) : tr("compare.pinnedState");
    }
    case "withoutSelected":
      return names.length ? tr("compare.withoutWhich", { which }) : tr("compare.withoutTheSelectedLayers");
    case "plainSelected":
      return names.length ? tr("compare.whichUnedited", { which }) : tr("compare.selectedLayersUnedited");
    case "ungraded":
      return tr("compare.noAdjustmentsOrEffects");
    case "layer":
      return tr("compare.layerName", { name: design.elements.find((e) => e.id === source.id)?.name ?? "" });
    case "design":
      return tr("compare.documentName", { name: others.find((d) => d.id === source.id)?.name ?? "" });
    case "history": {
      const i = history.items.findIndex((x) => x.id === source.id);
      return i < 0 ? tr("compare.aHistoryStep") : stepLabel(history.items[i], i);
    }
  }
};
