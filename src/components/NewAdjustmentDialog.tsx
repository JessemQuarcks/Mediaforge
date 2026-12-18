import type { Adjustment, AdjustmentElement } from "../types";
import { adjustmentDef } from "../lib/adjustments";
import type { Histogram } from "../lib/histogram";
import FloatingWindow from "./FloatingWindow";
import { AdjustmentEditor } from "./lazy";
import { Button } from "./controls";
import { tr } from "../i18n";

/**
 * The settings of a fill or adjustment layer that was just made, in a small
 * window beside the canvas: picking an adjustment is followed by setting it,
 * so its settings come up at once rather than waiting in the Properties
 * panel. The canvas stays visible and shows each change as it is made.
 * OK keeps the layer; Cancel (or Esc) takes it away again.
 */
const NewAdjustmentDialog = ({
  layer,
  onChange,
  onClipChange,
  onSampleBelow,
  onOk,
  onCancel,
}: {
  layer: AdjustmentElement;
  onChange: (adjustment: Adjustment) => void;
  onClipChange: (clip: boolean) => void;
  onSampleBelow?: () => Promise<Histogram | null>;
  onOk: () => void;
  onCancel: () => void;
}) => (
  <FloatingWindow
    title={adjustmentDef(layer.adjustment.kind).label}
    subtitle={layer.name}
    closeLabel={tr("newAdjustmentDialog.cancelAndRemoveTheLayer")}
    onOk={onOk}
    onCancel={onCancel}
    footer={
      <>
        <Button variant="ghost" onClick={onCancel}>
          {tr("common.cancel")}
        </Button>
        <Button variant="primary" onClick={onOk}>
          {tr("gradient.ok")}
        </Button>
      </>
    }
  >
    <AdjustmentEditor
      adjustment={layer.adjustment}
      onChange={onChange}
      clip={!!layer.clip}
      onClipChange={onClipChange}
      onSampleBelow={onSampleBelow}
      heading={false}
    />
  </FloatingWindow>
);

export default NewAdjustmentDialog;
