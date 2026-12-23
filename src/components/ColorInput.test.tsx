import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { ColorInput } from "./controls";
import { Modal } from "./Dialogs";

/**
 * The colour field: forgiving about how a colour is written, and never
 * setting a half-typed or garbage one. (What it reads is lib/color/colorText.)
 */

const Field = ({ start = "#3b82f6", onChange }: { start?: string; onChange?: (v: string) => void }) => {
  const [value, setValue] = useState(start);
  return (
    <ColorInput
      label="Fill"
      value={value}
      onChange={(v) => {
        setValue(v);
        onChange?.(v);
      }}
    />
  );
};
const text = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Fill" });
const swatch = () => screen.getByLabelText<HTMLInputElement>("Fill swatch");
const alert = () => screen.queryByRole("alert");
const setup = (start?: string) => {
  const onChange = vi.fn();
  render(<Field start={start} onChange={onChange} />);
  return onChange;
};

describe("typing a colour", () => {
  it("sets nothing while it's being typed, then the colour on Enter, written plainly", async () => {
    const onChange = setup();
    await userEvent.clear(text());
    await userEvent.type(text(), "1D4ED8");
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("#1d4ed8");
    expect(text()).toHaveValue("#1d4ed8");
  });

  it("never hands on a half-typed colour on the way to a whole one", async () => {
    const onChange = setup();
    await userEvent.clear(text());
    for (const ch of "#ff0000") {
      await userEvent.type(text(), ch);
      expect(onChange).not.toHaveBeenCalled();
    }
  });

  it.each([
    ["fff", "#ffffff"],
    ["  #AbC  ", "#aabbcc"],
    ["rgb(29, 78, 216)", "#1d4ed8"],
    ["29 78 216", "#1d4ed8"],
    ["rgba(255, 0, 0, 1)", "#ff0000"],
  ])("takes %j as %s", async (typed, hex) => {
    const onChange = setup();
    fireEvent.change(text(), { target: { value: typed } });
    fireEvent.keyDown(text(), { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(hex);
  });

  it("sets the colour when the field is left, too", async () => {
    const onChange = setup();
    await userEvent.clear(text());
    await userEvent.type(text(), "#00ff00");
    await userEvent.tab();
    expect(onChange).toHaveBeenCalledWith("#00ff00");
  });

  it("previews the colour in the swatch and the tooltip as soon as the text makes one", async () => {
    setup();
    await userEvent.clear(text());
    await userEvent.type(text(), "#00f");
    expect(swatch()).toHaveValue("#0000ff");
    expect(text()).toHaveAttribute("title", "Enter sets #0000FF");
    await userEvent.type(text(), "0");
    // "#00f0" is no colour: the swatch stays on the colour the field has.
    expect(swatch()).toHaveValue("#3b82f6");
  });

  it("sets nothing when the colour typed is the one it already has", async () => {
    const onChange = setup("#ffffff");
    fireEvent.change(text(), { target: { value: "FFF" } });
    fireEvent.keyDown(text(), { key: "Enter" });
    expect(onChange).not.toHaveBeenCalled();
    expect(text()).toHaveValue("#ffffff");
  });
});

describe("what isn't a colour", () => {
  it("is turned away on Enter: nothing set, the reason shown, the text kept to be put right", async () => {
    const onChange = setup();
    await userEvent.clear(text());
    await userEvent.type(text(), "#ff00{Enter}");
    expect(onChange).not.toHaveBeenCalled();
    expect(alert()).toHaveTextContent("“#ff00” isn't a colour, so the colour was left as it was.");
    expect(text()).toHaveValue("#ff00");
    expect(text()).toHaveAttribute("aria-invalid", "true");
    // Putting it right clears the complaint and sets it.
    await userEvent.type(text(), "00{Enter}");
    expect(alert()).toBeNull();
    expect(onChange).toHaveBeenCalledWith("#ff0000");
  });

  it("is turned away on leaving: the field goes back to its colour, and says why", async () => {
    const onChange = setup();
    await userEvent.clear(text());
    await userEvent.type(text(), "banana");
    await userEvent.tab();
    expect(onChange).not.toHaveBeenCalled();
    expect(text()).toHaveValue("#3b82f6");
    expect(alert()).toHaveTextContent("“banana” isn't a colour");
    expect(text()).not.toHaveAttribute("aria-invalid");
  });

  it.each([
    ["rgb(300, 0, 0)", "RGB numbers go from 0 to 255"],
    ["rgba(0, 0, 0, 0.5)", "partly see-through"],
    ["#00000080", "partly see-through"],
  ])("explains why %j won't do", async (typed, why) => {
    const onChange = setup();
    fireEvent.change(text(), { target: { value: typed } });
    fireEvent.keyDown(text(), { key: "Enter" });
    expect(onChange).not.toHaveBeenCalled();
    expect(alert()).toHaveTextContent(why);
  });

  it("shortens a long paste in the message", async () => {
    setup();
    fireEvent.change(text(), { target: { value: "this is a whole paragraph that is certainly not a colour" } });
    fireEvent.keyDown(text(), { key: "Enter" });
    expect(alert()).toHaveTextContent("“this is a whole paragra…” isn't a colour");
  });

  it("emptied, simply keeps the colour, without complaint", async () => {
    const onChange = setup();
    await userEvent.clear(text());
    await userEvent.tab();
    expect(onChange).not.toHaveBeenCalled();
    expect(text()).toHaveValue("#3b82f6");
    expect(alert()).toBeNull();
  });

  it("leaves a value that isn't a hex colour alone when the field is only visited", async () => {
    const onChange = setup("none");
    await userEvent.click(text());
    await userEvent.tab();
    expect(onChange).not.toHaveBeenCalled();
    expect(text()).toHaveValue("none");
    expect(swatch()).toHaveValue("#000000");
  });
});

describe("Esc", () => {
  it("puts the text back to the colour", async () => {
    const onChange = setup();
    await userEvent.clear(text());
    await userEvent.type(text(), "#123{Escape}");
    expect(text()).toHaveValue("#3b82f6");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("inside a dialog, undoes the typing first and doesn't close it", async () => {
    const onClose = vi.fn();
    render(
      <Modal title="Fill" onClose={onClose}>
        <Field />
      </Modal>
    );
    await userEvent.clear(text());
    await userEvent.type(text(), "#123");
    await userEvent.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(text()).toHaveValue("#3b82f6");
    // With nothing typed to undo, Esc closes the dialog as usual.
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });
});

describe("pasting", () => {
  it("sets a whole colour at once", async () => {
    const onChange = setup();
    await userEvent.click(text());
    await userEvent.keyboard("{Control>}a{/Control}");
    await userEvent.paste("rgb(29, 78, 216)");
    expect(onChange).toHaveBeenCalledWith("#1d4ed8");
    expect(text()).toHaveValue("#1d4ed8");
  });

  it("sets a hex code pasted without its #", async () => {
    const onChange = setup();
    await userEvent.click(text());
    await userEvent.keyboard("{Control>}a{/Control}");
    await userEvent.paste("  FF8800\n");
    expect(onChange).toHaveBeenCalledWith("#ff8800");
  });

  it("treats a paste that doesn't make a colour as typing, to be set (or turned away) on Enter", async () => {
    const onChange = setup();
    await userEvent.click(text());
    await userEvent.keyboard("{Control>}a{/Control}");
    await userEvent.paste("#ff");
    expect(onChange).not.toHaveBeenCalled();
    expect(text()).toHaveValue("#ff");
    await userEvent.paste("0000");
    expect(onChange).toHaveBeenCalledWith("#ff0000");
  });
});

describe("the swatch", () => {
  it("sets the colour it's given", () => {
    const onChange = setup();
    fireEvent.change(swatch(), { target: { value: "#aabbcc" } });
    expect(onChange).toHaveBeenCalledWith("#aabbcc");
  });
});
