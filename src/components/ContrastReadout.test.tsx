import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { ColorInput } from "./controls";

const Field = ({ start }: { start: string }) => {
  const [value, setValue] = useState(start);
  return <ColorInput label="Text colour" value={value} onChange={setValue} />;
};

const readout = () => within(screen.getByRole("group", { name: "Text contrast" }));

describe("the contrast readout under a colour field", () => {
  it("shows the ratio on white and on black, each with Pass or Fail for normal text", () => {
    render(<Field start="#777777" />);
    expect(readout().getByRole("img", { name: "On white: 4.47 to 1, fails for normal text" })).toBeInTheDocument();
    expect(readout().getByRole("img", { name: "On black: 4.68 to 1, passes for normal text" })).toBeInTheDocument();
    // On screen: the numbers and plain words, not colour alone.
    expect(readout().getByText("4.47:1")).toBeInTheDocument();
    expect(readout().getByText("✗ Fail")).toBeInTheDocument();
    expect(readout().getByText("✓ Pass")).toBeInTheDocument();
  });

  it("follows the colour as it changes, typed or picked", async () => {
    render(<Field start="#777777" />);
    const hex = screen.getByLabelText("Text colour");
    await userEvent.clear(hex);
    await userEvent.type(hex, "#767676{Enter}");
    expect(readout().getByRole("img", { name: /^On white: 4.54 to 1, passes/ })).toBeInTheDocument();
    await userEvent.clear(hex);
    await userEvent.type(hex, "rgb(0, 0, 0){Enter}");
    expect(readout().getByRole("img", { name: /^On white: 21 to 1, passes/ })).toBeInTheDocument();
    expect(readout().getByRole("img", { name: /^On black: 1 to 1, fails/ })).toBeInTheDocument();
  });

  it("keeps the colour's readout while what is typed isn't a colour yet, and previews one as soon as it is", async () => {
    render(<Field start="#777777" />);
    const hex = screen.getByLabelText("Text colour");
    await userEvent.clear(hex);
    await userEvent.type(hex, "#76");
    // Not a colour yet: still the colour the field has.
    expect(readout().getByRole("img", { name: /^On white: 4.47 to 1, fails/ })).toBeInTheDocument();
    await userEvent.type(hex, "7676");
    // A colour, not set yet: the readout shows what Enter would set.
    expect(readout().getByRole("img", { name: /^On white: 4.54 to 1, passes/ })).toBeInTheDocument();
  });

  it("draws a sample in the colour on each background", () => {
    render(<Field start="#3b82f6" />);
    const white = document.querySelector('[data-contrast="white"] [aria-hidden="true"]') as HTMLElement;
    expect(white).toHaveStyle({ backgroundColor: "#ffffff", color: "#3b82f6" });
    expect(document.querySelector('[data-contrast="black"]')).toHaveAttribute("data-pass", "true");
    expect(document.querySelector('[data-contrast="white"]')).toHaveAttribute("data-pass", "false");
  });
});
