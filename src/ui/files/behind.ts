/** Pictures are looked at this small to see whether they are see-through. */
export const SAMPLE = 32;

/** What a see-through picture has to lie on to stand out; null for one that covers its ground. */
export function behindOf(pixels: Uint8ClampedArray): 'light' | 'dark' | null {
  let [clear, weight, light] = [0, 0, 0];
  for (let i = 0; i < pixels.length; i += 4) {
    const [red = 0, green = 0, blue = 0, alpha = 0] = pixels.subarray(i, i + 4);
    if (alpha < 200) clear++;
    weight += alpha;
    light += alpha * (0.2126 * red + 0.7152 * green + 0.0722 * blue);
  }
  // A few soft edges, as on a window with round corners, are not a see-through picture.
  if (clear < pixels.length / 4 / 50) return null;
  return weight && light / weight > 150 ? 'dark' : 'light';
}
