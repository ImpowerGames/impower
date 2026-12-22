import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const assets = join(dirname(fileURLToPath(import.meta.url)), "project", "assets");

const svg = (width, height, body, attributes = "") => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"${attributes}>\n${body.map((line) => `  ${line}`).join("\n")}\n</svg>\n`;
const group = (name, shapes) => `<g data-name="${name}">${shapes.join("")}</g>`;
const rect = (x, y, width, height, fill) => `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}"/>`;
const ellipse = (cx, cy, rx, ry, fill) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}"/>`;
const path = (d, fill) => `<path d="${d}" fill="${fill}"/>`;
const stroke = (d, colour) => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="10" stroke-linecap="round"/>`;

const portrait = ({ coat, hair, skin }) =>
  svg(600, 800, [
    path("M90 800C90 560 200 500 300 500C400 500 510 560 510 800Z", coat),
    rect(255, 420, 90, 110, skin),
    ellipse(300, 290, 130, 160, skin),
    path("M160 290C150 110 230 80 300 80C370 80 450 110 440 290C410 200 360 180 300 180C240 180 190 200 160 290Z", hair),
    ellipse(250, 290, 14, 20, "#241c18"),
    ellipse(350, 290, 14, 20, "#241c18"),
    group("face.calm default", [stroke("M260 380L340 380", "#8a3b32")]),
    group("face.smile", [stroke("M250 365C270 400 330 400 350 365", "#8a3b32")]),
  ]);

const street = svg(1600, 900, [
  rect(0, 0, 1600, 900, "#27324f"),
  ellipse(1320, 150, 60, 60, "#f1e6bf"),
  ...[0, 1, 2, 3, 4, 5].flatMap((i) => {
    const x = i * 270;
    const top = 260 + ((i * 97) % 150);
    return [rect(x, top, 250, 700 - top, "#1a2238"), ...[0, 1, 2].map((n) => rect(x + 35 + n * 65, top + 50, 35, 55, "#d9b65c"))];
  }),
  rect(0, 700, 1600, 200, "#3b4056"),
]);

const garden = svg(1600, 900, [
  rect(0, 0, 1600, 900, "#8fc3d6"),
  path("M0 480C300 380 620 470 860 430C1150 380 1380 440 1600 390L1600 900L0 900Z", "#5f9a5b"),
  path("M0 640C360 560 760 660 1100 610C1300 580 1460 610 1600 590L1600 900L0 900Z", "#417a45"),
  ...[0, 1, 2, 3, 4].flatMap((i) => [rect(170 + i * 310, 380, 24, 190, "#5b4030"), ellipse(182 + i * 310, 340, 90, 100, i % 2 ? "#2f6b3c" : "#397a43")]),
]);

const box = svg(
  800,
  200,
  [
    group("shape.dialogue default", [path("M0 20L790 0L800 185L10 200Z", "#a4581c"), path("M12 32L780 13L788 175L22 188Z", "#f7f0df")]),
    group("shape.action", [path("M12 0L800 22L784 200L0 180Z", "#a4581c"), path("M24 13L786 34L772 187L13 169Z", "#f7f0df")]),
  ],
  ' preserveAspectRatio="none"',
);

const pictures = {
  "iris.svg": portrait({ coat: "#7b3f61", hair: "#3a2418", skin: "#d9a47c" }),
  "toby.svg": portrait({ coat: "#2f5d62", hair: "#c98a3a", skin: "#f0c9a4" }),
  "street.svg": street,
  "garden.svg": garden,
  "ui_box.svg": box,
};

mkdirSync(assets, { recursive: true });
for (const [name, text] of Object.entries(pictures)) writeFileSync(join(assets, name), text);
