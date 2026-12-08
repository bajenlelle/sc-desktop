import { describe, expect, it } from "vitest";
import { jerseyColour } from "../jersey-colour";

/** A square photo: white everywhere, the torso region filled with `shirt`, optionally speckled with `speckle`. */
function photo(size: number, shirt: [number, number, number], speckle?: [number, number, number]): Uint8ClampedArray {
  const px = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = Math.floor(size * 0.5); y < size; y++) {
    for (let x = Math.floor(size * 0.25); x < Math.ceil(size * 0.75); x++) {
      const i = (y * size + x) * 4;
      const c = speckle && (x + y) % 3 === 0 ? speckle : shirt;
      px[i] = c[0];
      px[i + 1] = c[1];
      px[i + 2] = c[2];
    }
  }
  return px;
}

describe("jerseyColour", () => {
  it("reads a blue shirt as blue, with white text", () => {
    const c = jerseyColour(photo(100, [40, 100, 210]), 100, 100);
    expect(c).not.toBeNull();
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(c!.hex.slice(i, i + 2), 16));
    expect(b).toBeGreaterThan(r);
    expect(b).toBeGreaterThan(g);
    expect(c!.ink).toBe("#ffffff");
  });

  it("keeps the dominant hue when lettering is mixed in", () => {
    const c = jerseyColour(photo(100, [200, 30, 30], [255, 255, 255]), 100, 100);
    const [r, , b] = [1, 3, 5].map((i) => parseInt(c!.hex.slice(i, i + 2), 16));
    expect(r).toBeGreaterThan(b);
  });

  it("holds a pale yellow to a deep enough tone", () => {
    const c = jerseyColour(photo(100, [250, 230, 90]), 100, 100);
    expect(c).not.toBeNull();
    expect(["#ffffff", "#111111"]).toContain(c!.ink);
  });

  it("gives nothing for a white, black or grey shirt, or a tiny image", () => {
    expect(jerseyColour(photo(100, [250, 250, 250]), 100, 100)).toBeNull();
    expect(jerseyColour(photo(100, [15, 15, 15]), 100, 100)).toBeNull();
    expect(jerseyColour(photo(100, [128, 128, 128]), 100, 100)).toBeNull();
    expect(jerseyColour(new Uint8ClampedArray(16), 2, 2)).toBeNull();
  });
});
