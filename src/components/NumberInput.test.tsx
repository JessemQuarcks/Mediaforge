import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { InlineNumber, NumberField, NumberInput } from "./controls";
import { Modal } from "./Dialogs";

/** A field wired to state, as the editor wires them: every commit is recorded. */
const Harness = ({ start = 10, onCommit, ...rules }: { start?: number; onCommit: (v: number) => void; min?: number; max?: number; step?: number; integer?: boolean; allowMin?: boolean }) => {
  const [value, setValue] = useState(start);
  return (
    <>
      <NumberInput
        label="Width"
        value={value}
        onChange={(v) => {
          onCommit(v);
          setValue(v);
        }}
        max={500}
        step={1}
        {...rules}
      />
      <button type="button">elsewhere</button>
    </>
  );
};

const field = () => screen.getByRole("spinbutton", { name: /^Width/ }) as HTMLInputElement;
const setup = (props: Partial<Parameters<typeof Harness>[0]> = {}) => {
  const onCommit = vi.fn();
  render(<Harness onCommit={onCommit} {...props} />);
  return onCommit;
};

describe("typing into a number field", () => {
  it("ignores keys that couldn't make a number", async () => {
    const commit = setup();
    await userEvent.clear(field());
    await userEvent.type(field(), "1a2b.5e-3");
    // The letters, the "e" and a minus the range has no room for: all ignored.
    expect(field()).toHaveValue("12.53");
    expect(commit).not.toHaveBeenCalled();
  });

  it("commits nothing until Enter, then commits once", async () => {
    const commit = setup();
    await userEvent.clear(field());
    await userEvent.type(field(), "250");
    expect(commit).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenLastCalledWith(250);
    // Focus stays, ready for more.
    expect(field()).toHaveFocus();
  });

  it("commits when the field loses focus", async () => {
    const commit = setup();
    await userEvent.clear(field());
    await userEvent.type(field(), "42");
    await userEvent.click(screen.getByRole("button", { name: "elsewhere" }));
    expect(commit).toHaveBeenCalledWith(42);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("clamps to the range, and says so before and after Enter", async () => {
    const commit = setup();
    await userEvent.clear(field());
    await userEvent.type(field(), "9000");
    expect(screen.getByRole("status")).toHaveTextContent("The most is 500: Enter sets that.");
    await userEvent.keyboard("{Enter}");
    expect(commit).toHaveBeenLastCalledWith(500);
    expect(field()).toHaveValue("500");
    expect(screen.getByRole("status")).toHaveTextContent("Set to 500, the most it can be.");
  });

  it("never commits zero or less to a size, which must be more than nothing", async () => {
    const commit = setup({ step: 0.1 });
    await userEvent.clear(field());
    await userEvent.type(field(), "0");
    await userEvent.keyboard("{Enter}");
    expect(commit).toHaveBeenLastCalledWith(0.1);
  });

  it("puts the value back when the field is left holding no number", async () => {
    const commit = setup();
    await userEvent.clear(field());
    expect(field()).toHaveValue("");
    await userEvent.tab();
    expect(commit).not.toHaveBeenCalled();
    expect(field()).toHaveValue("10");
  });

  it("drops what was typed on Escape", async () => {
    const commit = setup();
    await userEvent.clear(field());
    await userEvent.type(field(), "77{Escape}");
    expect(field()).toHaveValue("10");
    await userEvent.tab();
    expect(commit).not.toHaveBeenCalled();
  });

  it("rounds a whole-number field", async () => {
    const commit = setup({ integer: true });
    await userEvent.clear(field());
    // The point can't even be typed.
    await userEvent.type(field(), "12.7{Enter}");
    expect(commit).toHaveBeenLastCalledWith(127);
  });

  it("takes the number out of what is pasted", async () => {
    const commit = setup();
    await userEvent.clear(field());
    await userEvent.paste("Width: 64.5 mm");
    expect(field()).toHaveValue("64.5");
    await userEvent.keyboard("{Enter}");
    expect(commit).toHaveBeenLastCalledWith(64.5);
    // Nothing numeric: nothing changes.
    await userEvent.paste("hello");
    expect(field()).toHaveValue("64.5");
  });

  it("follows the value when it changes elsewhere, but not over what is being typed", () => {
    const { rerender } = render(<NumberInput label="Width" value={10} onChange={() => undefined} max={500} />);
    rerender(<NumberInput label="Width" value={20} onChange={() => undefined} max={500} />);
    expect(field()).toHaveValue("20");
    fireEvent.change(field(), { target: { value: "33" } });
    rerender(<NumberInput label="Width" value={25} onChange={() => undefined} max={500} />);
    expect(field()).toHaveValue("33");
  });
});

describe("stepping with the keys", () => {
  it("steps with the arrows, ten times as far with Shift, committing each step", async () => {
    const commit = setup();
    field().focus();
    await userEvent.keyboard("{ArrowUp}");
    expect(commit).toHaveBeenLastCalledWith(11);
    await userEvent.keyboard("{Shift>}{ArrowUp}{/Shift}");
    expect(commit).toHaveBeenLastCalledWith(21);
    await userEvent.keyboard("{ArrowDown}{PageDown}");
    expect(commit).toHaveBeenLastCalledWith(10);
    expect(field()).toHaveValue("10");
  });

  it("steps a tenth of the step with Alt", async () => {
    const commit = setup({ step: 1, start: 5 });
    field().focus();
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(commit).toHaveBeenLastCalledWith(5.1);
  });

  it("steps from what is typed, and stops at the ends", async () => {
    const commit = setup();
    await userEvent.clear(field());
    await userEvent.type(field(), "499{ArrowUp}");
    expect(commit).toHaveBeenLastCalledWith(500);
    await userEvent.keyboard("{Shift>}{ArrowUp}{/Shift}");
    // Already at the most: nothing new to commit.
    expect(commit).toHaveBeenCalledTimes(1);
  });
});

describe("inside a dialog", () => {
  it("keeps Escape for itself while it holds typing, and lets it close the dialog otherwise", async () => {
    const close = vi.fn();
    render(
      <Modal title="Size" onClose={close}>
        <NumberInput label="Width" value={10} onChange={() => undefined} max={500} />
      </Modal>
    );
    await userEvent.clear(field());
    await userEvent.type(field(), "5{Escape}");
    expect(close).not.toHaveBeenCalled();
    expect(field()).toHaveValue("10");
    await userEvent.keyboard("{Escape}");
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe("the compact fields", () => {
  it("follow the same rules", async () => {
    const commit = vi.fn();
    render(
      <>
        <InlineNumber label="Tolerance" value={32} min={0} max={255} integer onChange={commit} />
        <NumberField aria-label="Copies" value={1} min={1} max={99} integer onChange={commit} />
      </>
    );
    const tolerance = screen.getByRole("spinbutton", { name: "Tolerance" });
    await userEvent.clear(tolerance);
    await userEvent.type(tolerance, "3x00{Enter}");
    expect(commit).toHaveBeenLastCalledWith(255);
    // Said in the tooltip, and to a screen reader.
    expect(tolerance).toHaveAttribute("title", "Set to 255, the most it can be.");

    const copies = screen.getByRole("spinbutton", { name: "Copies" });
    commit.mockClear();
    await userEvent.clear(copies);
    await userEvent.type(copies, "0");
    await userEvent.tab();
    // Clamped to the one it already was: shown again, and nothing new to commit.
    expect(copies).toHaveValue("1");
    expect(commit).not.toHaveBeenCalled();
  });
});
