// Riot's augment list doesn't say whether an augment is silver, gold or prismatic, but its
// picture is drawn in that color, so we read the tier from the picture.
export const TIERS = ["silver", "gold", "prismatic"];

// pixels: RGBA values, as from a canvas.
export function tierOfPixels(pixels) {
  let colored = 0;
  let yellow = 0;
  let purple = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b, alpha] = [pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]];
    const max = Math.max(r, g, b);
    const spread = max - Math.min(r, g, b);
    // Only the bright, tinted parts of the drawing; the dark background says nothing.
    if (alpha < 128 || max < 110 || spread < max * 0.08) continue;
    const hue = 60 * (max === r ? ((g - b) / spread + 6) % 6
      : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4);
    colored += 1;
    if (hue >= 30 && hue < 75) yellow += 1;
    else if (hue >= 240 && hue < 345) purple += 1;
  }
  if (!colored) return "silver";
  if (purple / colored > 0.12) return "prismatic";
  return yellow / colored > 0.4 ? "gold" : "silver";
}

const known = new Map();

// Resolves to a tier, or null if the picture couldn't be read.
export function tierOf(url) {
  if (!url) return Promise.resolve(null);
  if (!known.has(url)) {
    known.set(url, new Promise((resolve) => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.onload = () => {
        try {
          const canvas = Object.assign(document.createElement("canvas"), { width: 64, height: 64 });
          const context = canvas.getContext("2d", { willReadFrequently: true });
          context.drawImage(image, 0, 0, 64, 64);
          resolve(tierOfPixels(context.getImageData(0, 0, 64, 64).data));
        } catch {
          resolve(null);
        }
      };
      image.onerror = () => { known.delete(url); resolve(null); };
      // A separate address, so a copy cached without cross-origin permission isn't reused.
      image.src = `${url}?tier`;
    }));
  }
  return known.get(url);
}
