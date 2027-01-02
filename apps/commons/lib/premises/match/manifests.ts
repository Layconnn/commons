// Reads what a repository's manifests, workflows and container files name.
// Each format is read by its structure, so a commented-out line, a script inside
// a workflow or a word in a description is never a use. Pure: text in, uses out.
//
// These are small readers for the parts we need, not full parsers. What they do
// not understand, they skip.

export type Ecosystem = "npm" | "cargo" | "gem" | "hex" | "pypi" | "nuget" | "composer" | "docker" | "runtime";

export type Use = {
  ecosystem: Ecosystem;
  name: string;
  /** The version or range as written, or null. For an image, its tag. */
  range: string | null;
  line: number;
  evidence: string;
  /** One of several versions in a test matrix. */
  matrix: boolean;
};

const LINE_MAX = 2_000;
const LINES_MAX = 20_000;
const USES_MAX = 2_000;

const linesOf = (text: string) => text.split(/\r?\n/, LINES_MAX).map((line) => (line.length > LINE_MAX ? "" : line));
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export function readUses(path: string, text: string): Use[] {
  const reader = readerFor(path);
  return reader ? reader(text).slice(0, USES_MAX) : [];
}

export const isManifest = (path: string) => !/(?:^|\/)(?:node_modules|vendor|third_party)\//.test(path) && readerFor(path) !== null;

function readerFor(path: string): ((text: string) => Use[]) | null {
  const name = baseName(path);
  const low = name.toLowerCase();
  if (low === "package.json") return readPackageJson;
  if (low === "composer.json") return readComposer;
  if (low === "global.json") return readGlobalJson;
  if (low === "cargo.toml") return readCargo;
  if (low === "pyproject.toml") return readPyproject;
  if (/^requirements[\w.-]*\.txt$/.test(low)) return (text) => linesOf(text).flatMap((line, i) => python(line.split("#", 1)[0], i + 1, line));
  if (/\.(?:cs|fs|vb)proj$/.test(low) || /^directory\.(?:build|packages)\.(?:props|targets)$/.test(low)) return readProject;
  if (low === "gemfile" || low.endsWith(".gemspec")) return readRuby;
  if (low === "mix.exs") return readMix;
  if (low.endsWith(".tf")) return readTerraform;
  if (/^(?:dockerfile|containerfile)(?:\.|$)/.test(low) || low.endsWith(".dockerfile")) return readDockerfile;
  if (/^(?:docker-)?compose[\w.-]*\.ya?ml$/.test(low) || /^action\.ya?ml$/.test(low) || /(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) return readYamlUses;
  if (low === ".nvmrc" || low === ".node-version") return (text) => single("node", text);
  if (low === ".ruby-version") return (text) => single("ruby", text);
  if (low === ".python-version") return (text) => single("python", text);
  if (low === ".tool-versions") return readToolVersions;
  return null;
}

function entry(ecosystem: Ecosystem, name: string, range: string | null, line: number, evidence: string, matrix = false): Use {
  return { ecosystem, name, range: range?.trim() || null, line, evidence: evidence.trim().slice(0, 200), matrix };
}

// --- JSON ---------------------------------------------------------------------

function parse(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text.replace(/^\ufeff/, ""));
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const strings = (value: unknown): [string, string][] =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.entries(value).filter((pair): pair is [string, string] => typeof pair[1] === "string")
    : [];

/** The line of `"key":` inside the top-level `"section": {`. */
function jsonLine(lines: string[], section: string, key: string) {
  const from = lines.findIndex((line) => line.trimStart().startsWith(`"${section}"`));
  for (let i = Math.max(from, 0); i < lines.length; i++) if (lines[i].includes(`"${key}"`) && lines[i].includes(":")) return i;
  return Math.max(from, 0);
}

function readPackageJson(text: string) {
  const json = parse(text);
  const lines = linesOf(text);
  const uses: Use[] = [];
  for (const section of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    for (const [name, range] of strings(json[section])) {
      // workspace:, file:, git and alias ranges do not come from the registry under this name.
      if (/^[a-z+]+:|\//i.test(range)) continue;
      const at = jsonLine(lines, section, name);
      uses.push(entry("npm", name, range, at + 1, `${name} ${range}`));
    }
  }
  for (const [name, range] of strings(json.engines)) {
    if (name !== "node") continue;
    uses.push(entry("runtime", "node", range, jsonLine(lines, "engines", name) + 1, `engines.node ${range}`));
  }
  return uses;
}

function readComposer(text: string) {
  const json = parse(text);
  const lines = linesOf(text);
  return ["require", "require-dev"].flatMap((section) => strings(json[section]).map(([name, range]) =>
    entry(name === "php" ? "runtime" : "composer", name, range, jsonLine(lines, section, name) + 1, `${name} ${range}`)));
}

function readGlobalJson(text: string) {
  const sdk = strings(parse(text).sdk).find(([name]) => name === "version");
  return sdk ? [entry("runtime", ".net", sdk[1], jsonLine(linesOf(text), "sdk", "version") + 1, `sdk ${sdk[1]}`)] : [];
}

// --- Lines --------------------------------------------------------------------

/** The line without a comment: a # at the start or after a space, outside quotes. */
function uncomment(line: string, anywhere = false) {
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "#" && (anywhere || i === 0 || line[i - 1] === " " || line[i - 1] === "\t")) return line.slice(0, i);
  }
  return line;
}

const unquote = (value: string) => value.trim().replace(/^(["'])(.*)\1$/, "$2");

function single(name: string, text: string) {
  const lines = linesOf(text);
  const at = lines.findIndex((line) => uncomment(line).trim());
  return at === -1 ? [] : [entry("runtime", name, uncomment(lines[at]).trim().replace(/^ruby-/, ""), at + 1, lines[at])];
}

function readToolVersions(text: string) {
  return linesOf(text).flatMap((line, i) => {
    const [name, version] = uncomment(line).trim().split(/\s+/);
    return name && version ? [entry("runtime", name === "nodejs" ? "node" : name, version, i + 1, line)] : [];
  });
}

function python(spec: string, line: number, evidence: string) {
  const found = /^\s*([A-Za-z0-9][\w.-]{0,80})(?:\[[^\]]{0,80}\])?\s*([<>=!~^][^;]{0,100})?\s*(?:;|$)/.exec(spec);
  return found ? [entry("pypi", found[1].toLowerCase(), found[2] ?? null, line, evidence)] : [];
}

function readRuby(text: string) {
  return linesOf(text).flatMap((raw, i) => {
    const line = uncomment(raw, true).trim();
    const found = /^(?:gem|\w+\.add_(?:runtime_|development_)?dependency)[\s(]+["']([\w.-]+)["']\s*(?:,\s*["']([^"']*)["'])?/.exec(line);
    if (found) return [entry("gem", found[1], found[2] ?? null, i + 1, raw)];
    const ruby = /^(?:ruby|\w+\.required_ruby_version\s*=)[\s(]*["']([^"']+)["']/.exec(line);
    return ruby ? [entry("runtime", "ruby", ruby[1], i + 1, raw)] : [];
  });
}

function readMix(text: string) {
  return linesOf(text).flatMap((raw, i) => {
    const found = /^[\s,[]*\{:(\w+),\s*(?:"([^"]*)")?/.exec(uncomment(raw, true));
    return found ? [entry("hex", found[1], found[2] ?? null, i + 1, raw)] : [];
  });
}

function readTerraform(text: string) {
  return linesOf(text).flatMap((raw, i) => {
    const found = /^\s*required_version\s*=\s*"([^"]+)"/.exec(raw);
    return found ? [entry("runtime", "terraform", found[1], i + 1, raw)] : [];
  });
}

function readDockerfile(text: string) {
  const stages = new Set<string>();
  const args = new Map<string, string>();
  const uses: Use[] = [];
  linesOf(text).forEach((raw, i) => {
    const line = raw.trim();
    const arg = /^ARG\s+(\w+)=(\S+)/i.exec(line);
    if (arg) args.set(arg[1], unquote(arg[2]));
    const found = /^FROM\s+(?:--\w+=\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i.exec(line) ?? /^COPY\s+(?:--\w+=\S+\s+)*--from=(\S+)/i.exec(line);
    if (!found) return;
    const reference = unquote(found[1]).replace(/\$\{?(\w+)(?::-([^}]*))?\}?/g, (whole, name: string, fallback?: string) => args.get(name) ?? fallback ?? whole);
    if (!stages.has(reference.toLowerCase())) uses.push(...image(reference, i + 1, raw));
    if (found[2]) stages.add(found[2].toLowerCase());
  });
  return uses;
}

function image(reference: string, line: number, evidence: string, matrix = false): Use[] {
  const plain = reference.split("@", 1)[0];
  if (!plain || /[${}\s]/.test(plain) || /^\d+$/.test(plain) || plain === "scratch") return [];
  const colon = plain.lastIndexOf(":");
  const tagged = colon > plain.lastIndexOf("/");
  const name = (tagged ? plain.slice(0, colon) : plain).toLowerCase().replace(/^docker\.io\//, "").replace(/^library\//, "");
  return [entry("docker", name, tagged ? plain.slice(colon + 1) : null, line, evidence, matrix)];
}

// --- XML ----------------------------------------------------------------------

function readProject(text: string) {
  // Comments become blank lines, so the line numbers stay.
  let plain = "";
  for (let at = 0; at < text.length;) {
    const open = text.indexOf("<!--", at);
    if (open === -1) {
      plain += text.slice(at);
      break;
    }
    const close = text.indexOf("-->", open + 4);
    const end = close === -1 ? text.length : close + 3;
    plain += text.slice(at, open) + text.slice(open, end).replace(/[^\n]/g, "");
    at = end;
  }
  return linesOf(plain).flatMap((line, i) => {
    const target = /<TargetFrameworks?>([^<]+)</.exec(line);
    if (target) {
      const versions = target[1].split(";").map((name) => /^net(\d+\.\d+)(?:-|$)/.exec(name.trim())?.[1]).filter((version) => version !== undefined);
      return versions.map((version) => entry("runtime", ".net", version, i + 1, line, versions.length > 1));
    }
    const name = /<Package(?:Reference|Version)\s[^>]*\bInclude="([^"]+)"/.exec(line);
    return name ? [entry("nuget", name[1], /\bVersion="([^"]+)"/.exec(line)?.[1] ?? null, i + 1, line)] : [];
  });
}

// --- TOML ---------------------------------------------------------------------

type TomlLine = { section: string; key: string; value: string; line: number; raw: string };

function readToml(text: string): TomlLine[] {
  const rows: TomlLine[] = [];
  let section = "";
  let open: TomlLine | null = null; // a list written over several lines
  let block = ""; // inside """ or '''
  linesOf(text).forEach((raw, i) => {
    if (block) {
      if (raw.includes(block)) block = "";
      return;
    }
    const line = uncomment(raw, true).trim();
    if (!line) return;
    if (open) {
      if (line.startsWith("]")) open = null;
      else {
        rows.push({ ...open, value: line.replace(/[\],]+$/, "").trim(), line: i + 1, raw });
        if (/\]$/.test(line) && !/\[[^\]]*\]["']?$/.test(line)) open = null;
      }
      return;
    }
    const header = /^\[\[?([^\]]+)\]\]?$/.exec(line);
    if (header) {
      section = header[1].trim();
      return;
    }
    const equals = line.indexOf("=");
    if (equals === -1) return;
    const row = { section, key: unquote(line.slice(0, equals)), value: line.slice(equals + 1).trim(), line: i + 1, raw };
    const quotes = ['"""', "'''"].find((mark) => row.value.startsWith(mark));
    if (quotes) {
      if (row.value.indexOf(quotes, 3) === -1) block = quotes;
      return;
    }
    if (row.value.startsWith("[") && !row.value.endsWith("]")) {
      open = row;
      return;
    }
    rows.push(row);
  });
  return rows;
}

const inlineValue = (table: string, key: string) => new RegExp(`(?:^|[{,\\s])${key}\\s*=\\s*["']([^"']*)["']`).exec(table)?.[1];

function readCargo(text: string) {
  return readToml(text).flatMap(({ section, key, value, line, raw }) => {
    if (/(?:^|\.)(?:dev-|build-)?dependencies$/.test(section)) {
      if (value.startsWith("{")) return [entry("cargo", inlineValue(value, "package") ?? key, inlineValue(value, "version") ?? null, line, raw)];
      if (/^["']/.test(value)) return [entry("cargo", key, unquote(value), line, raw)];
      return key.endsWith(".workspace") ? [entry("cargo", key.slice(0, -10), null, line, raw)] : [];
    }
    const table = /(?:^|\.)(?:dev-|build-)?dependencies\.["']?([\w-]+)["']?$/.exec(section);
    return table && key === "version" ? [entry("cargo", table[1], unquote(value), line, raw)] : [];
  });
}

function readPyproject(text: string) {
  return readToml(text).flatMap(({ section, key, value, line, raw }) => {
    if (section === "project" && key === "requires-python") return [entry("runtime", "python", unquote(value), line, raw)];
    if ((section === "project" && key === "dependencies") || section === "project.optional-dependencies" || section === "dependency-groups") {
      return value.replace(/^\[/, "").replace(/\]$/, "").split(/["'],\s*/).flatMap((part) => python(part.replace(/["']/g, ""), line, raw));
    }
    if (/^tool\.poetry\.(?:[\w.-]+\.)?dependencies$/.test(section)) {
      const range = value.startsWith("{") ? (inlineValue(value, "version") ?? null) : unquote(value);
      return [entry(key === "python" ? "runtime" : "pypi", key.toLowerCase(), range, line, raw)];
    }
    return [];
  });
}

// --- YAML ---------------------------------------------------------------------

type YamlValue = { keys: string[]; value: string; line: number; raw: string };

/** Every plain value with the keys above it. Comments and block text ("run: |") are left out. */
export function readYaml(text: string): YamlValue[] {
  const values: YamlValue[] = [];
  const above: { indent: number; key: string }[] = [];
  let block = -1; // the indent of the key that opened block text
  linesOf(text).forEach((raw, i) => {
    if (!raw.trim()) return;
    let indent = raw.length - raw.trimStart().length;
    if (block !== -1) {
      if (indent > block) return;
      block = -1;
    }
    let rest = uncomment(raw).trim();
    if (!rest || rest === "---") return;
    let listed = false;
    while (rest === "-" || rest.startsWith("- ")) {
      listed = true;
      const inner = rest.slice(1).trimStart();
      // "- uses: x" puts `uses` where its text begins; the list belongs to the key above.
      while (above.length && above[above.length - 1].indent > indent) above.pop();
      indent += rest.length - inner.length;
      rest = inner;
    }
    const pair = /^("[^"]*"|'[^']*'|[^\s:#"'[{][^:#]*):(?:\s+(.*))?$/.exec(rest);
    while (above.length && above[above.length - 1].indent >= indent) above.pop();
    const keys = above.map((entry) => entry.key);
    if (!pair) {
      if (listed && rest) values.push({ keys, value: unquote(rest), line: i + 1, raw });
      return;
    }
    const key = unquote(pair[1]).trim();
    const value = (pair[2] ?? "").trim();
    above.push({ indent, key });
    if (/^[|>][+-]?\d?$/.test(value)) {
      block = indent;
      return;
    }
    if (!value) return;
    const all = [...keys, key];
    if (value.startsWith("[")) {
      for (const part of value.replace(/^\[|\]$/g, "").split(",")) if (part.trim()) values.push({ keys: all, value: unquote(part), line: i + 1, raw });
    } else values.push({ keys: all, value: unquote(value), line: i + 1, raw });
  });
  return values;
}

const SETUP: Record<string, string> = {
  "node-version": "node", "ruby-version": "ruby", "python-version": "python", "php-version": "php", "php-versions": "php",
  "dotnet-version": ".net", "terraform_version": "terraform", "terraform-version": "terraform",
};

function readYamlUses(text: string) {
  return readYaml(text).flatMap(({ keys, value, line, raw }) => {
    const last = keys[keys.length - 1];
    const matrix = keys.includes("matrix");
    if (!last || value.includes("${{")) return [];
    if (last === "image" || (last === "container" && keys.includes("jobs"))) return image(value.replace(/\$\{\w+:-([^}]*)\}/g, "$1"), line, raw, matrix);
    // In a matrix the key is the author's own word: node, node-version, node_version.
    const name = SETUP[last] ?? (matrix ? MATRIX_NAMES[last.toLowerCase().replace(/[-_]?versions?$/, "")] : undefined);
    return name ? [entry("runtime", name, value, line, raw, matrix)] : [];
  });
}

const MATRIX_NAMES: Record<string, string> = { node: "node", nodejs: "node", ruby: "ruby", python: "python", php: "php", dotnet: ".net" };
