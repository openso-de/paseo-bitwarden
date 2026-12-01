// CI helper: no credential may end up in a tracked file.
// Deliberately prefix-based: known token formats and private key blocks have
// near-zero false positives, so the check can fail the build without arguing.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const PATTERNS = [
  { name: "private key block", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/u },
  { name: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{36,}/u },
  { name: "GitHub fine-grained token", re: /\bgithub_pat_[A-Za-z0-9_]{22,}/u },
  { name: "OpenAI key", re: /\bsk-[A-Za-z0-9_-]{32,}/u },
  { name: "AWS access key", re: /\bAKIA[0-9A-Z]{16}\b/u },
  { name: "Slack token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/u },
  { name: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/u },
  { name: "npm token", re: /\bnpm_[A-Za-z0-9]{36}\b/u },
];

const BINARY = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".pdf", ".zip", ".gz", ".tgz", ".tar",
  ".mp4", ".webm", ".woff", ".woff2", ".ttf", ".otf", ".so", ".dylib", ".dll", ".exe",
]);

const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter((file) => file.length > 0);

const findings = [];
let scanned = 0;

for (const file of tracked) {
  const extension = path.extname(file).toLowerCase();
  if (BINARY.has(extension)) continue;

  let text;
  try {
    const buffer = readFileSync(file);
    if (buffer.includes(0)) continue;
    text = buffer.toString("utf8");
  } catch {
    continue;
  }
  scanned += 1;

  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    for (const { name, re } of PATTERNS) {
      if (re.test(line)) findings.push(`${file}:${index + 1}: ${name}`);
    }
  }
}

if (findings.length > 0) {
  for (const finding of findings) console.error(`error secret in ${finding}`);
  console.error(`error ${findings.length} finding(s) in ${scanned} tracked files`);
  process.exit(1);
}
console.log(`no secrets in ${scanned} tracked text files`);
