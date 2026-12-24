import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { ResetToDefaults } from "./ResetToDefaults";
import AdjustmentEditor from "./AdjustmentEditor";
import { createAdjustment } from "../lib/adjustments";
import type { Adjustment, AdjustmentKind } from "../types";

/**
 * The one "Reset to defaults" button every settings dialog shares, and the
 * adjustment editor as the worked example of a dialog that carries it.
 */

const button = () => screen.getByRole<HTMLButtonElement>("button", { name: "Reset to defaults" });

describe("ResetToDefaults", () => {
  it("has nothing to do, and says so, when everything is at its default", async () => {
    const onReset = vi.fn();
    render(<ResetToDefaults atDefaults onReset={onReset} />);
    expect(button()).toBeDisabled();
    expect(button().title).toMatch(/already at its default/i);
    await userEvent.click(button());
    expect(onReset).not.toHaveBeenCalled();
  });

  it("resets in one click once something has changed", async () => {
    const onReset = vi.fn();
    render(<ResetToDefaults atDefaults={false} onReset={onReset} hint="Back to the factory look" />);
    expect(button()).toBeEnabled();
    expect(button().title).toBe("Back to the factory look");
    await userEvent.click(button());
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});

const Editor = ({ kind, onChange }: { kind: AdjustmentKind; onChange?: (a: Adjustment) => void }) => {
  const [a, setA] = useState(() => createAdjustment(kind));
  return (
    <AdjustmentEditor
      adjustment={a}
      onChange={(next) => {
        setA(next);
        onChange?.(next);
      }}
      clip={false}
      onClipChange={() => {}}
    />
  );
};
const slider = (name: string) => screen.getByRole<HTMLInputElement>("slider", { name });

describe("Reset to defaults in the adjustment editor", () => {
  it("is off on a fresh adjustment, on after any change, and puts every control back at once", async () => {
    const onChange = vi.fn();
    render(<Editor kind="brightnessContrast" onChange={onChange} />);
    expect(button()).toBeDisabled();

    fireEvent.change(slider("Brightness"), { target: { value: "40" } });
    expect(button()).toBeEnabled();
    fireEvent.change(slider("Contrast"), { target: { value: "-20" } });
    await userEvent.click(screen.getByRole("switch", { name: "Use legacy" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ brightness: 40, contrast: -20, legacy: true }));

    await userEvent.click(button());
    expect(onChange).toHaveBeenLastCalledWith(createAdjustment("brightnessContrast"));
    expect(slider("Brightness").value).toBe("0");
    expect(slider("Contrast").value).toBe("0");
    expect(screen.getByRole("switch", { name: "Use legacy" })).not.toBeChecked();
    expect(button()).toBeDisabled();
  });

  it("goes off again when a control is put back by hand", () => {
    render(<Editor kind="brightnessContrast" />);
    fireEvent.change(slider("Brightness"), { target: { value: "40" } });
    expect(button()).toBeEnabled();
    fireEvent.change(slider("Brightness"), { target: { value: "0" } });
    expect(button()).toBeDisabled();
  });

  it.each(["levels", "curves", "exposure", "vibrance", "hueSaturation", "gradientFill", "freeformGradient"] as AdjustmentKind[])(
    "starts with nothing to reset on a fresh %s adjustment",
    (kind) => {
      render(<Editor kind={kind} />);
      expect(button()).toBeDisabled();
    }
  );
});
