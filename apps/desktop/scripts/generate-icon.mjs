import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createCanvas } from "@napi-rs/canvas";

const outputUrl = new URL("../resources/icon.png", import.meta.url);
const outputPath = fileURLToPath(outputUrl);
const canvas = createCanvas(512, 512);
const context = canvas.getContext("2d");

function roundedRectangle(x, y, width, height, radius) {
    const right = x + width;
    const bottom = y + height;
    context.beginPath();
    context.moveTo(x + radius, y);
    context.lineTo(right - radius, y);
    context.quadraticCurveTo(right, y, right, y + radius);
    context.lineTo(right, bottom - radius);
    context.quadraticCurveTo(right, bottom, right - radius, bottom);
    context.lineTo(x + radius, bottom);
    context.quadraticCurveTo(x, bottom, x, bottom - radius);
    context.lineTo(x, y + radius);
    context.quadraticCurveTo(x, y, x + radius, y);
    context.closePath();
}

context.clearRect(0, 0, 512, 512);

const background = context.createLinearGradient(56, 48, 456, 464);
background.addColorStop(0, "#172554");
background.addColorStop(0.55, "#0F172A");
background.addColorStop(1, "#042F2E");
roundedRectangle(40, 40, 432, 432, 104);
context.fillStyle = background;
context.fill();

roundedRectangle(55, 55, 402, 402, 90);
context.strokeStyle = "rgba(94, 234, 212, 0.42)";
context.lineWidth = 6;
context.stroke();

context.beginPath();
context.moveTo(151, 92);
context.lineTo(307, 92);
context.lineTo(365, 150);
context.lineTo(365, 294);
context.quadraticCurveTo(365, 310, 349, 310);
context.lineTo(151, 310);
context.quadraticCurveTo(135, 310, 135, 294);
context.lineTo(135, 108);
context.quadraticCurveTo(135, 92, 151, 92);
context.closePath();
context.fillStyle = "#F8FAFC";
context.fill();

context.beginPath();
context.moveTo(307, 92);
context.lineTo(307, 142);
context.quadraticCurveTo(307, 150, 315, 150);
context.lineTo(365, 150);
context.closePath();
context.fillStyle = "#CBD5E1";
context.fill();

context.lineCap = "round";
context.strokeStyle = "#2DD4BF";
context.lineWidth = 14;
for (const [start, end, y] of [
    [174, 326, 184],
    [174, 302, 224],
    [174, 272, 264]
]) {
    context.beginPath();
    context.moveTo(start, y);
    context.lineTo(end, y);
    context.stroke();
}

context.strokeStyle = "#60A5FA";
context.lineWidth = 24;
context.beginPath();
context.moveTo(256, 287);
context.lineTo(256, 383);
context.stroke();
context.beginPath();
context.moveTo(216, 350);
context.lineTo(256, 392);
context.lineTo(296, 350);
context.stroke();

context.strokeStyle = "#F8FAFC";
context.lineWidth = 18;
context.beginPath();
context.moveTo(151, 365);
context.lineTo(151, 407);
context.quadraticCurveTo(151, 425, 169, 425);
context.lineTo(343, 425);
context.quadraticCurveTo(361, 425, 361, 407);
context.lineTo(361, 365);
context.stroke();

await mkdir(fileURLToPath(new URL("../resources/", import.meta.url)), {
    recursive: true
});
await writeFile(outputPath, canvas.toBuffer("image/png"));
