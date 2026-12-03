import { readFileSync } from "fs";
import { join } from "path";

describe("primary button hover (2026-12-03)", () => {
  const css = readFileSync(join(__dirname, "../frontend/src/shared/ui/ui.module.css"), "utf8");
  const tokens = readFileSync(join(__dirname, "../frontend/src/styles/global.css"), "utf8");

  test("a gradient button carries a solid colour beneath it, so hover cannot flash", () => {
    /*
     * Reported as "the purple buttons disappear for a moment when the mouse arrives", and that is
     * literally what happened. Measured in a browser against the old rules: THREE frames with no
     * gradient painted and `background-color: rgba(0, 0, 0, 0)` - a button with white text on it,
     * fully transparent.
     *
     * The cause was two shorthands and a transition list that did not match them. `background:
     * var(--nt-grad)` sets `background-image` and resets `background-color` to transparent;
     * `background: var(--nt-ind-d)` on :hover does the reverse. `.btn` transitions
     * `background-color` only, so the gradient vanished INSTANTLY while the colour was still 120ms
     * from arriving.
     *
     * The fix is to say the two properties separately and keep a solid colour underneath. These
     * assertions pin the shape rather than the colours: what must not come back is the SHORTHAND,
     * because that is what resets the other half.
     */
    const primary = /^\.btnPrimary \{[\s\S]*?\}/m.exec(css)?.[0] ?? "";
    expect(primary).not.toBe("");
    expect(primary).toContain("background-color: var(--nt-grad-mid);");
    expect(primary).toContain("background-image: var(--nt-grad);");
    // The shorthand is the bug. `background:` with a value, not `background-color:`.
    expect(primary).not.toMatch(/background:\s/);

    const hover = /^\.btnPrimary:hover:not\(:disabled\) \{[\s\S]*?\}/m.exec(css)?.[0] ?? "";
    expect(hover).not.toBe("");
    expect(hover).toContain("background-color: var(--nt-ind-d);");
    expect(hover).not.toMatch(/background:\s/);

    // And the solid colour exists, next to the gradient it is taken from.
    expect(tokens).toContain("--nt-grad-mid:");
    expect(tokens).toMatch(/--nt-grad:[\s\S]{0,900}--nt-grad-mid:/);
  });

  test("the transition list still matches what actually changes", () => {
    /*
     * The other half of the same mistake: transitioning a property the rules do not change, while
     * changing one that is not in the list. `.btn` animates background-color and border-color, and
     * after the fix those are exactly the two properties the primary button's hover touches.
     */
    const base = /^\.btn \{[\s\S]*?\}/m.exec(css)?.[0] ?? "";
    expect(base).toContain("transition: background-color 0.12s ease, border-color 0.12s ease;");
  });
});