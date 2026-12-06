// The web installer's SysEx (installer/index.html) against e16_upload.py.
//
//   node test/installer/installer_test.mjs path/to/launcher.bin
//
// Builds the upload messages for the .bin in JS and with
// `e16_upload.py syx`, and checks they match byte for byte. Also checks that
// a file that isn't launcher firmware is refused. Prints "ALL PASSED" last;
// exits 1 on any failure.

import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import vm from "node:vm";
import os from "node:os";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const uploader = path.join(root, "external/E16-SDK/tools/e16_upload.py");
let fails = 0, checks = 0;
function check(cond, msg) {
  checks++;
  if (!cond) { fails++; console.error("FAIL: " + msg); }
}

const bin = process.argv[2];
if (!bin) { console.error("usage: node test/installer/installer_test.mjs path/to/launcher.bin"); process.exit(1); }

const html = readFileSync(path.join(root, "installer/index.html"), "utf8");
const m = html.match(/^<script id="e16-upload">\n([\s\S]*?)^<\/script>/m);
if (!m) { console.error('FAIL: no <script id="e16-upload"> block'); process.exit(1); }
const ctx = { module: {} };
vm.runInNewContext(m[1], ctx);
const U = ctx.module.exports;

// The same bytes as e16_upload.py syx.
const image = new Uint8Array(readFileSync(bin));
const js = Buffer.concat(U.buildMessages(image));
const syx = path.join(mkdtempSync(path.join(os.tmpdir(), "installer-")), "launcher.syx");
execFileSync("python3", [uploader, "syx", bin, "-o", syx]);
const py = readFileSync(syx);
check(js.length === py.length, `length ${js.length} vs python ${py.length}`);
check(js.equals(py), "messages differ from e16_upload.py syx");

// A last page shorter than 2 KB is padded the same way.
const cut = image.subarray(0, image.length - 1000);
const cutBin = syx.replace(".syx", "-cut.bin");
writeFileSync(cutBin, cut);
execFileSync("python3", [uploader, "syx", cutBin, "-o", syx]);
check(Buffer.concat(U.buildMessages(cut)).equals(readFileSync(syx)), "short last page differs from python");

// Not launcher firmware: refused.
const refuses = (bytes) => { try { U.buildMessages(bytes); return false; } catch { return true; } };
check(refuses(new Uint8Array(4)), "accepted a 4-byte file");
check(refuses(new Uint8Array(4096)), "accepted zeros");
const app = new Uint8Array(image); app[4] = 0x01; app[5] = 0x00; app[6] = 0x00; app[7] = 0x08; // reset handler at 0x08000000
check(refuses(app), "accepted a reset handler below the app area");

// The restart-into-update-mode message tools/reflash.sh sends.
check(Buffer.from(U.REBOOT_TO_BOOTLOADER).equals(Buffer.from([0xF0, 0x7D, 0x45, 0x05, 0xF7])), "reboot message");

if (fails) { console.error(`${fails} of ${checks} checks FAILED`); process.exit(1); }
console.log(`ALL PASSED (${checks} checks, ${U.buildMessages(image).length - 1} pages)`);
