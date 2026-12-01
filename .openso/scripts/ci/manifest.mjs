// CI helper: the manifest and the package must agree with the files on disk.
// A listing fails when an icon or a screenshot is declared but missing, empty,
// of the wrong type, or not included in the published package.
import { readFileSync, statSync, existsSync, openSync, readSync, closeSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const manifest = JSON.parse(readFileSync(path.join(root, "paseo-plugin.json"), "utf8"));
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const files = pkg.files ?? [];

const problems = [];
const check = (ok, message) => {
  if (!ok) problems.push(message);
};
const isFile = (relative) => existsSync(path.join(root, relative)) && statSync(path.join(root, relative)).isFile();
const isDir = (relative) => existsSync(path.join(root, relative)) && statSync(path.join(root, relative)).isDirectory();
const head = (relative, bytes = 16) => {
  const buffer = Buffer.alloc(bytes);
  const fd = openSync(path.join(root, relative), "r");
  try {
    const read = readSync(fd, buffer, 0, bytes, 0);
    return buffer.subarray(0, read);
  } finally {
    closeSync(fd);
  }
};
const coveredByFiles = (relative) =>
  files.some((entry) => entry === relative || (entry.endsWith("/") && relative.startsWith(entry)));

// The registry accepts these media types; anything else is rejected there anyway.
const MEDIA_TYPES = ["png", "jpg", "jpeg", "webp", "gif", "mp4", "webm"];
const ascii = (buffer, start, end) => buffer.subarray(start, end).toString("latin1");
const looksLike = (buffer, extension) => {
  switch (extension) {
    case "png":
      return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case "jpg":
    case "jpeg":
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case "gif":
      return ascii(buffer, 0, 4) === "GIF8";
    case "webp":
      return ascii(buffer, 0, 4) === "RIFF" && ascii(buffer, 8, 12) === "WEBP";
    case "mp4":
      return ascii(buffer, 4, 8) === "ftyp";
    case "webm":
      return buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;
    default:
      return false;
  }
};

check(typeof manifest.id === "string" && manifest.id.length > 0, "manifest: id is missing");
check(
  manifest.id === pkg.name || String(pkg.name).endsWith(`/${manifest.id}`),
  "package.json: name does not match the plugin id",
);
check(typeof manifest.requirements?.paseo === "string", "manifest: requirements.paseo is missing");
check(typeof pkg.license === "string" && pkg.license.length > 0, "package.json: license is missing");

for (const command of manifest.build ?? []) {
  check(Array.isArray(command) && command.length > 0, "manifest: every build entry is a list of arguments");
}

const checkImage = (relative, label) => {
  if (!isFile(relative)) {
    problems.push(`${label}: ${relative} does not exist`);
    return;
  }
  const size = statSync(path.join(root, relative)).size;
  if (size === 0) {
    problems.push(`${label}: ${relative} is empty`);
    return;
  }
  const extension = path.extname(relative).slice(1).toLowerCase();
  if (!MEDIA_TYPES.includes(extension)) {
    problems.push(`${label}: ${relative} has type "${extension}", allowed are ${MEDIA_TYPES.join(", ")}`);
    return;
  }
  if (!looksLike(head(relative), extension)) {
    problems.push(`${label}: ${relative} does not look like a ${extension} file`);
  }
};

if (manifest.icon !== undefined) {
  const extension = path.extname(manifest.icon).slice(1).toLowerCase();
  check(extension === "png", `manifest: icon ${manifest.icon} must be a PNG`);
  checkImage(manifest.icon, "manifest");
  check(coveredByFiles(manifest.icon), `package.json: files does not include ${manifest.icon}`);
}

for (const entry of manifest.media ?? []) {
  if (/^https?:\/\//u.test(entry)) continue;
  checkImage(entry, "manifest");
  check(coveredByFiles(entry), `package.json: files does not include ${entry}`);
}

// A directory that exists in the plugin has to be in the package.
for (const dir of ["assets/", "client/", "server/", "shared/"]) {
  if (isDir(dir)) check(files.includes(dir), `package.json: files must include ${dir}`);
}
for (const required of ["paseo-plugin.json", "OVERVIEW.md"]) {
  check(files.includes(required), `package.json: files must include ${required}`);
}
for (const entry of ["index.client.tsx", "index.client.ts"]) {
  if (isFile(entry)) check(files.includes(entry), `package.json: files must include ${entry}`);
}
if (isFile("index.server.ts")) check(files.includes("index.server.ts"), "package.json: files must include index.server.ts");

if (problems.length > 0) {
  for (const problem of problems) console.error(`error ${problem}`);
  process.exit(1);
}
console.log(
  `manifest ok: ${manifest.id}, icon ${manifest.icon ? "ok" : "none"}, ${(manifest.media ?? []).length} media entries`,
);
