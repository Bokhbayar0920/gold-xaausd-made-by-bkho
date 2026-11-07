// Renders the app icons from one SVG: the brand's gold "79 Au" periodic-table tile.
//
//   npm run icons
//
// Writes:
//   public/icons/icon-192.png, icon-512.png                    manifest, purpose "any"
//   public/icons/icon-maskable-192.png, icon-maskable-512.png  manifest, purpose "maskable" (Android)
//   app/apple-icon.png (180x180)                                iOS home screen (Next links it)
//   app/icon.svg                                                browser tab favicon (Next links it)
//
// To use your own artwork instead, replace these files with the same names and sizes.
// sharp ships with Next.js, so there's nothing extra to install.
import { mkdir, writeFile } from "node:fs/promises";
import sharp from "sharp";

const CANVAS = "#0c1016";
const GOLD = "#d9b45a";

/**
 * The tile on the canvas color. `scale` is the tile's width as a share of the icon:
 * maskable icons keep it inside the central 80% circle that Android never crops.
 */
function svg({ scale, rounded }) {
  const size = 512;
  const tile = size * scale;
  const x = (size - tile) / 2;
  const radius = rounded ? 112 : 0; // "any" icons draw their own rounded square
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${radius}" fill="${CANVAS}"/>
  <rect x="${x}" y="${x}" width="${tile}" height="${tile}" rx="${tile * 0.14}"
        fill="${GOLD}" fill-opacity="0.12" stroke="${GOLD}" stroke-opacity="0.75" stroke-width="${tile * 0.035}"/>
  <text x="${size / 2}" y="${x + tile * 0.3}" text-anchor="middle" fill="${GOLD}" fill-opacity="0.85"
        font-family="Arial, Helvetica, sans-serif" font-size="${tile * 0.17}">79</text>
  <text x="${size / 2}" y="${x + tile * 0.78}" text-anchor="middle" fill="${GOLD}"
        font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${tile * 0.46}">Au</text>
</svg>`;
}

const png = (markup, size) => sharp(Buffer.from(markup)).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

await mkdir("public/icons", { recursive: true });
const any = svg({ scale: 0.62, rounded: true });
const maskable = svg({ scale: 0.5, rounded: false });
// iOS rounds the corners itself and shows transparency as black, so: square and opaque.
const apple = svg({ scale: 0.62, rounded: false });

const outputs = [
  ["public/icons/icon-192.png", await png(any, 192)],
  ["public/icons/icon-512.png", await png(any, 512)],
  ["public/icons/icon-maskable-192.png", await png(maskable, 192)],
  ["public/icons/icon-maskable-512.png", await png(maskable, 512)],
  ["app/apple-icon.png", await png(apple, 180)],
  ["app/icon.svg", Buffer.from(any)],
];
for (const [path, data] of outputs) {
  await writeFile(path, data);
  console.log(`${path}  ${data.length} bytes`);
}
