// Copies the files that hands-free mode loads at runtime (the Silero speech detector model,
// its audio worklet and the ONNX runtime) from node_modules to public/vad/. They are served
// from this site because the CSP allows no CDN, and copying keeps them in step with the
// installed package versions. Runs before `next dev` and `next build` (package.json).
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "public", "vad");

const files = [
  ["@ricky0123/vad-web/dist", "vad.worklet.bundle.min.js"],
  ["@ricky0123/vad-web/dist", "silero_vad_v6.onnx"],
  ["onnxruntime-web/dist", "ort-wasm-simd-threaded.mjs"],
  ["onnxruntime-web/dist", "ort-wasm-simd-threaded.wasm"],
];

mkdirSync(target, { recursive: true });
for (const [directory, file] of files) {
  copyFileSync(join(root, "node_modules", directory, file), join(target, file));
}
