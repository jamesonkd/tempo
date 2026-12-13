// Draws an emblem for a trait that has no emblem item, in the style of the emblems you can't craft:
// the pale stone medallion with the symbol cut into it in black. The medallion is taken from those
// emblems' own pictures, with their symbols painted out, so it follows whatever a set looks like.

const SIZE = 128;

const canvas = () => {
  const node = document.createElement("canvas");
  node.width = node.height = SIZE;
  return [node, node.getContext("2d", { willReadFrequently: true })];
};

// A separate address from the one <img> tags use, so a copy cached without permission to read
// its pixels isn't handed back.
const load = (url) => new Promise((done, failed) => {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.onload = () => done(image);
  image.onerror = failed;
  image.src = `${url}?pixels`;
});

async function medallion(donors) {
  const pictures = (await Promise.all(donors.map(load))).map((image) => {
    const [, pen] = canvas();
    pen.drawImage(image, 0, 0, SIZE, SIZE);
    return pen.getImageData(0, 0, SIZE, SIZE).data;
  });
  const [node, pen] = canvas();
  const stone = pen.createImageData(SIZE, SIZE);
  const known = new Uint8Array(SIZE * SIZE);
  // Where the pictures differ it is their symbols: skip the black cuts and bright edges, and
  // take the middle one of what is left.
  for (let k = 0; k < known.length; k++) {
    const shades = pictures.map((data) => [data[4 * k], data[4 * k + 1], data[4 * k + 2]])
      .map((rgb) => [rgb, (rgb[0] + rgb[1] + rgb[2]) / 3])
      .filter(([, light]) => light > 46 && light < 218)
      .sort((a, b) => a[1] - b[1]);
    if (!shades.length) continue;
    stone.data.set([...shades[shades.length >> 1][0], 255], 4 * k);
    known[k] = 1;
  }
  // Fill what every symbol covered from its surroundings.
  for (let pass = 0; pass < SIZE && known.includes(0); pass++) {
    const before = known.slice();
    for (let k = 0; k < known.length; k++) {
      if (before[k]) continue;
      const near = [k - 1, k + 1, k - SIZE, k + SIZE].filter((j) => before[j]);
      if (!near.length) continue;
      for (let c = 0; c < 4; c++) {
        stone.data[4 * k + c] = near.reduce((sum, j) => sum + stone.data[4 * j + c], 0) / near.length;
      }
      known[k] = 1;
    }
  }
  pen.putImageData(stone, 0, 0);
  // Smooth the middle, where traces of the old symbols remain.
  const [soft, softPen] = canvas();
  softPen.filter = "blur(5px)";
  softPen.drawImage(node, 0, 0);
  const [patch, patchPen] = canvas();
  const fade = patchPen.createRadialGradient(SIZE / 2, SIZE / 2, SIZE * .28, SIZE / 2, SIZE / 2, SIZE * .43);
  fade.addColorStop(0, "#000");
  fade.addColorStop(1, "rgba(0, 0, 0, 0)");
  patchPen.fillStyle = fade;
  patchPen.fillRect(0, 0, SIZE, SIZE);
  patchPen.globalCompositeOperation = "source-in";
  patchPen.drawImage(soft, 0, 0);
  pen.drawImage(patch, 0, 0);
  return node;
}

// The symbol's shape, filled with one top-to-bottom shade.
function shaped(symbol, top, bottom) {
  const [node, pen] = canvas();
  const width = SIZE * .72, at = (SIZE - width) / 2;
  pen.drawImage(symbol, at, at, width, width);
  pen.globalCompositeOperation = "source-in";
  const shade = pen.createLinearGradient(0, at, 0, at + width);
  shade.addColorStop(0, top);
  shade.addColorStop(1, bottom);
  pen.fillStyle = shade;
  pen.fillRect(0, 0, SIZE, SIZE);
  return node;
}

const stones = new Map();  // the donors' addresses -> their medallion

const drawn = new Map();  // symbol and donors -> the emblem, so each is drawn once

// A data address for the emblem, or null where the pictures can't be read.
export function drawEmblem(symbolUrl, donors) {
  const key = `${symbolUrl} ${donors.join()}`;
  if (!drawn.has(key)) drawn.set(key, draw(symbolUrl, donors));
  return drawn.get(key);
}

async function draw(symbolUrl, donors) {
  try {
    const key = donors.join();
    if (!stones.has(key)) stones.set(key, medallion(donors));
    const [stone, symbol] = await Promise.all([stones.get(key), load(symbolUrl)]);
    const [node, pen] = canvas();
    pen.drawImage(stone, 0, 0);
    // A shadow, then the raised pale edge all the way round, then the black cut inside it.
    pen.globalAlpha = .45;
    pen.drawImage(shaped(symbol, "#000", "#000"), 1, 7);
    pen.globalAlpha = 1;
    const edge = shaped(symbol, "#fbfcf6", "#a9ae9c");
    for (let turn = 0; turn < 16; turn++) {
      const angle = (turn / 16) * Math.PI * 2;
      pen.drawImage(edge, Math.cos(angle) * 4, Math.sin(angle) * 4);
    }
    pen.drawImage(shaped(symbol, "#050505", "#2b3026"), 0, 0);
    return node.toDataURL();
  } catch {
    return null;
  }
}
