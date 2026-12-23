import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NumberInput } from "./controls";

/**
 * The guarantees NumberInput has always made — a size is never zero or
 * less, a count never fractional or out of range, nothing that isn't a
 * number ever reaches the design — under its rules since: typing is
 * filtered, committed on Enter or blur, and clamped (see
 * NumberInput.test.tsx for the keys and the notes it shows).
 */

const type = async (label: RegExp, text: string) => {
  const input = screen.getByLabelText(label) as HTMLInputElement;
  await userEvent.clear(input);
  await userEvent.type(input, text);
  return input;
};

describe("sizes", () => {
  it("never commits zero: Enter sets the smallest size there is", async () => {
    const onChange = vi.fn();
    render(<NumberInput label="Width" value={120} onChange={onChange} suffix="mm" />);
    await type(/Width/, "0");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("The least is 0.1: Enter sets that.");
    await userEvent.keyboard("{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(0.1);
  });

  it("doesn't take a minus at all", async () => {
    const onChange = vi.fn();
    render(<NumberInput label="Width" value={120} onChange={onChange} />);
    const input = await type(/Width/, "-15");
    expect(input).toHaveValue("15");
    await userEvent.tab();
    expect(onChange).toHaveBeenLastCalledWith(15);
  });

  it("puts the value back when the field is left empty", async () => {
    const onChange = vi.fn();
    render(<NumberInput label="Width" value={120} onChange={onChange} />);
    const input = screen.getByLabelText(/Width/) as HTMLInputElement;
    await userEvent.clear(input);
    await userEvent.tab();
    expect(input.value).toBe("120");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("accepts a positive size, and a fraction", async () => {
    const onChange = vi.fn();
    render(<NumberInput label="Width" value={120} onChange={onChange} />);
    await type(/Width/, "150{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(150);
    await type(/Width/, "0.5{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(0.5);
  });

  it("allows zero for offsets, where allowMin is set", async () => {
    const onChange = vi.fn();
    render(<NumberInput label="X" value={10} onChange={onChange} min={0} allowMin />);
    await type(/X/, "0{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(0);
  });
});

describe("counts", () => {
  const Count = ({ onChange, start = 10 }: { onChange: (v: number) => void; start?: number }) => {
    const [value, setValue] = useState(start);
    return (
      <NumberInput
        label="Count"
        value={value}
        min={1}
        max={5000}
        integer
        allowMin
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    );
  };

  it("sets one for a count below one", async () => {
    const onChange = vi.fn();
    render(<Count onChange={onChange} />);
    await type(/Count/, "0{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(1);
  });

  it("never commits a fraction: the point can't be typed", async () => {
    const onChange = vi.fn();
    render(<Count onChange={onChange} />);
    const input = await type(/Count/, "2.5");
    expect(input).toHaveValue("25");
    await userEvent.keyboard("{Enter}");
    for (const [committed] of onChange.mock.calls) expect(Number.isInteger(committed)).toBe(true);
  });

  it("commits nothing on the way to a number, and clamps the number to the maximum", async () => {
    // The old trap: typing "9000" committed 9, 90 and 900 on the way. Now nothing goes in until the field is left.
    const onChange = vi.fn();
    render(<Count onChange={onChange} />);
    const input = await type(/Count/, "9000");
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.tab();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(5000);
    expect(input.value).toBe("5000");
  });
});

describe("scrubbing", () => {
  it("never scrubs a size down to zero or below", () => {
    const onChange = vi.fn();
    render(<NumberInput label="Width" value={5} onChange={onChange} step={0.1} />);
    const handle = screen.getByText("Width");
    fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 0, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 0, pointerId: 1 });
    expect(onChange).toHaveBeenCalled();
    for (const [committed] of onChange.mock.calls) expect(committed).toBeGreaterThan(0);
  });

  it("never scrubs a count below its minimum or above its maximum", () => {
    const onChange = vi.fn();
    render(<NumberInput label="Count" value={50} onChange={onChange} min={1} max={5000} step={1} integer allowMin />);
    const handle = screen.getByText("Count");
    fireEvent.pointerDown(handle, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: -9000, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 90000, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 90000, pointerId: 1 });
    for (const [committed] of onChange.mock.calls) {
      expect(committed).toBeGreaterThanOrEqual(1);
      expect(committed).toBeLessThanOrEqual(5000);
      expect(Number.isInteger(committed)).toBe(true);
    }
  });

  it("does not scrub when scrubbing is disabled", () => {
    const onChange = vi.fn();
    render(<NumberInput label="Width" value={5} onChange={onChange} noScrub />);
    const handle = screen.getByText("Width");
    fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 700, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 700, pointerId: 1 });
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("text that is not a number", () => {
  it("is never taken", async () => {
    const onChange = vi.fn();
    render(<NumberInput label="Width" value={120} onChange={onChange} />);
    const input = await type(/Width/, "abc");
    expect(input).toHaveValue("");
    await userEvent.tab();
    expect(input).toHaveValue("120");
    expect(onChange).not.toHaveBeenCalled();
  });
});
