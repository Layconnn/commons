// Reads a public repository for the curator's check. Only the command in
// `scripts/check-repository.mjs` uses this: no page or route takes a repository.
//
// Read-only: GET requests, and GitHub's GraphQL for reading files and archive
// flags in bulk (a POST that only queries). Two hosts, no redirect to another,
// limits on time, size and number. Nothing that is read is run or followed.

import { isManifest, readUses } from "./manifests";
import { chosenLinks, isReadPath, isRecord, type RepoFile, type Upstream } from "./repo";

const GITHUB = "api.github.com";
const NPM = "registry.npmjs.org";
const HOSTS = new Set([GITHUB, NPM]);

export const LIMITS = {
  requestMs: 20_000,
  totalMs: 10 * 60_000,
  responseBytes: 12 * 1024 * 1024,
  fileBytes: 512 * 1024,
  files: 1_500,
  totalBytes: 40 * 1024 * 1024,
  packages: 400,
  repositories: 600,
  notices: 60,
  redirects: 2,
};

export class ReadError extends Error {
  name = "ReadError";
}

type Fetch = typeof fetch;
export type Client = { get: (url: string) => Promise<Response | null>; query: (query: string, variables: Record<string, unknown>) => Promise<unknown>; json: (url: string) => Promise<unknown> };

export function createClient({ token, fetch: send = fetch, limits = LIMITS }: { token: string | null; fetch?: Fetch; limits?: typeof LIMITS }): Client {
  const deadline = AbortSignal.timeout(limits.totalMs);

  // Everything here only reads, so a dropped connection is tried once more.
  async function sendTwice(url: string, init: () => RequestInit) {
    try {
      return await send(url, init());
    } catch {
      return send(url, init()).catch(() => {
        throw new ReadError(`${new URL(url).hostname} could not be reached`);
      });
    }
  }

  async function request(address: string, init: { method: string; body?: string }): Promise<Response | null> {
    let url = checkedUrl(address);
    const first = url.hostname;
    for (let turn = 0; turn <= limits.redirects; turn++) {
      const github = url.hostname === GITHUB;
      const response = await sendTwice(url.href, () => ({
        ...init,
        redirect: "manual",
        signal: AbortSignal.any([deadline, AbortSignal.timeout(limits.requestMs)]),
        headers: {
          "User-Agent": "commons-premises",
          // npm's short form has every release with its deprecation, at a tenth of the size.
          Accept: github ? "application/vnd.github+json" : url.pathname.endsWith("/latest") ? "application/json" : "application/vnd.npm.install-v1+json",
          // The sign-in goes to GitHub only.
          ...(github && token ? { Authorization: `Bearer ${token}` } : {}),
        },
      }));
      if (response.status < 300 || response.status >= 400) return response;
      const target = response.headers.get("location");
      await response.body?.cancel();
      if (!target || init.method !== "GET") return null;
      const next = new URL(target, url);
      if (next.hostname !== first) return null;
      url = checkedUrl(next.href);
    }
    return null;
  }

  async function read(response: Response | null): Promise<unknown> {
    if (!response) return null;
    if (response.status === 404 || response.status === 451) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ReadError(`${new URL(response.url || `https://${GITHUB}`).hostname} answered ${response.status}`);
    }
    return JSON.parse(await limitedText(response, limits.responseBytes));
  }

  return {
    get: (url) => request(url, { method: "GET" }),
    json: async (url) => read(await request(url, { method: "GET" })),
    query: async (query, variables) => {
      if (!token) throw new ReadError("Sign in first: gh auth login");
      const body = (await read(await request(`https://${GITHUB}/graphql`, { method: "POST", body: JSON.stringify({ query, variables }) }))) as { data?: unknown } | null;
      return body?.data ?? null;
    },
  };
}

function checkedUrl(address: string) {
  const url = new URL(address);
  if (url.protocol !== "https:" || !HOSTS.has(url.hostname) || url.port || url.username || url.password) throw new ReadError("This address is not one the check may read");
  return url;
}

async function limitedText(response: Response, max: number) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new ReadError("An answer was larger than the check reads");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const REPOSITORY = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([\w.-]{1,100})$/;

export function parseRepository(text: string) {
  const found = REPOSITORY.exec(text);
  return found && !/^\.+$/.test(found[2]) ? { owner: found[1], name: found[2] } : null;
}

export type Reading = { repository: string; owner: string; commit: string; files: RepoFile[]; upstream: Record<string, Upstream>; notes: string[] };

/** Everything the rules need to know about one public repository. */
export async function readRepository(client: Client, { owner, name }: { owner: string; name: string }, commit?: string): Promise<Reading> {
  const notes: string[] = [];
  const about = (await client.json(`https://${GITHUB}/repos/${owner}/${name}`)) as { private?: boolean; full_name?: string; default_branch?: string } | null;
  if (!about?.full_name || !about.default_branch) throw new ReadError("There is no public repository at that name");
  if (about.private !== false) throw new ReadError("This repository is private. The check reads public ones only");

  const reference = encodeURIComponent(commit ?? about.default_branch);
  const head = (await client.json(`https://${GITHUB}/repos/${owner}/${name}/commits/${reference}`)) as { sha?: string } | null;
  if (!head?.sha || !SHA.test(head.sha)) throw new ReadError("That commit could not be read");
  const tree = (await client.json(`https://${GITHUB}/repos/${owner}/${name}/git/trees/${head.sha}?recursive=1`)) as
    { truncated?: boolean; tree?: { path: string; type: string; sha: string; size?: number; mode: string }[] } | null;
  if (tree?.truncated) notes.push("GitHub gave only part of the file list: some files were not read.");

  // Links (mode 120000) are left alone. Records come first, then files near the root.
  const wanted = (tree?.tree ?? []).filter((file) => file.type === "blob" && file.mode !== "120000" && SHA.test(file.sha) && isReadPath(file.path))
    .sort((a, b) => Number(isRecord(b.path)) - Number(isRecord(a.path)) || a.path.split("/").length - b.path.split("/").length || (a.path < b.path ? -1 : 1));
  const small = wanted.filter((file) => (file.size ?? 0) <= LIMITS.fileBytes);
  if (small.length < wanted.length) notes.push(`${wanted.length - small.length} files were too large and were not read.`);
  const chosen: typeof small = [];
  let bytes = 0;
  for (const file of small) {
    if (chosen.length >= LIMITS.files || bytes + (file.size ?? 0) > LIMITS.totalBytes) break;
    bytes += file.size ?? 0;
    chosen.push(file);
  }
  if (chosen.length < small.length) notes.push(`${small.length - chosen.length} files past the limit were not read.`);

  const files = await readFiles(client, owner, name, chosen, notes);
  const upstream = await readUpstream(client, owner, files, notes);
  return { repository: about.full_name, owner, commit: head.sha, files, upstream, notes };
}

const SHA = /^[0-9a-f]{40}$/;
const BATCH = 40;

const batches = <T,>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

async function inTurn<T, R>(list: T[], width: number, work: (one: T) => Promise<R>) {
  const results: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, list.length) }, async () => {
    while (next < list.length) {
      const at = next++;
      results[at] = await work(list[at]);
    }
  }));
  return results;
}

async function readFiles(client: Client, owner: string, name: string, chosen: { path: string; sha: string }[], notes: string[]) {
  let unread = 0;
  const read = await inTurn(batches(chosen, BATCH), 3, async (batch) => {
    // Only numbered names and variables: nothing from the repository is part of the query.
    const query = `query($owner:String!,$name:String!,${batch.map((_, i) => `$o${i}:GitObjectID!`).join(",")}){repository(owner:$owner,name:$name){${batch.map((_, i) => `f${i}:object(oid:$o${i}){... on Blob{text isTruncated}}`).join(" ")}}}`;
    const data = (await client.query(query, { owner, name, ...Object.fromEntries(batch.map((file, i) => [`o${i}`, file.sha])) })) as
      { repository?: Record<string, { text?: string | null; isTruncated?: boolean } | null> } | null;
    return batch.flatMap((file, i) => {
      const blob = data?.repository?.[`f${i}`];
      if (typeof blob?.text !== "string" || blob.isTruncated) {
        unread++;
        return [];
      }
      return [{ path: file.path, text: blob.text }];
    });
  });
  if (unread) notes.push(`${unread} files could not be read as text.`);
  return read.flat();
}

const PACKAGE = /^(?:@[a-z0-9~][\w.~-]{0,100}\/)?[a-z0-9~][\w.~-]{0,200}$/i;

async function readUpstream(client: Client, owner: string, files: RepoFile[], notes: string[]) {
  const upstream: Record<string, Upstream> = {};
  const packages = [...new Set(files.filter((file) => isManifest(file.path) && !isRecord(file.path))
    .flatMap((file) => readUses(file.path, file.text)).filter((found) => found.ecosystem === "npm" && PACKAGE.test(found.name)).map((found) => found.name))];
  if (packages.length > LIMITS.packages) notes.push(`${packages.length - LIMITS.packages} npm packages past the limit were not looked up.`);

  const homes = new Map<string, string[]>(); // repository -> keys in `upstream`
  const home = (repository: string, key: string) => homes.set(repository.toLowerCase(), [...(homes.get(repository.toLowerCase()) ?? []), key]);
  let failed = 0;
  await inTurn(packages.slice(0, LIMITS.packages), 8, async (name) => {
    try {
      const address = `https://${NPM}/${name.replace("/", "%2f")}`;
      const found = (await client.json(address)) as { versions?: Record<string, { deprecated?: unknown }> } | null;
      if (!found?.versions) return;
      upstream[`npm:${name}`] = {
        releases: Object.entries(found.versions).map(([version, release]) => ({ version, deprecated: typeof release?.deprecated === "string" && release.deprecated !== "" })),
      };
      const latest = (await client.json(`${address}/latest`)) as { repository?: { url?: unknown } | string } | null;
      const url = typeof latest?.repository === "string" ? latest.repository : latest?.repository?.url;
      const repository = typeof url === "string" ? /github\.com[/:]([\w-]{1,39}\/[\w.-]{1,100}?)(?:\.git)?(?:[#/]|$)/.exec(url)?.[1] : undefined;
      if (repository && parseRepository(repository)) home(repository, `npm:${name}`);
    } catch {
      failed++;
    }
  });
  if (failed) notes.push(`${failed} npm packages could not be read.`);

  for (const file of files) {
    if (isRecord(file.path)) for (const link of chosenLinks(file.text, owner)) if (parseRepository(link.repository)) home(link.repository, `github:${link.repository}`);
  }

  const repositories = [...homes.keys()].slice(0, LIMITS.repositories);
  const archived: string[] = [];
  for (const batch of batches(repositories, 50)) {
    const query = `query(${batch.map((_, i) => `$a${i}:String!,$b${i}:String!`).join(",")}){${batch.map((_, i) => `r${i}:repository(owner:$a${i},name:$b${i}){isArchived}`).join(" ")}}`;
    const data = (await client.query(query, Object.fromEntries(batch.flatMap((one, i) => one.split("/").map((part, side) => [`${side ? "b" : "a"}${i}`, part]))))) as Record<string, { isArchived?: boolean } | null> | null;
    batch.forEach((one, i) => {
      if (data?.[`r${i}`]?.isArchived) archived.push(one);
    });
  }
  if (archived.length > LIMITS.notices) notes.push(`${archived.length - LIMITS.notices} archived projects past the limit were not read.`);
  await inTurn(archived.slice(0, LIMITS.notices), 4, async (repository) => {
    const readme = (await client.json(`https://${GITHUB}/repos/${repository}/readme`).catch(() => null)) as { content?: string } | null;
    const said = readNotice(Buffer.from(readme?.content ?? "", "base64").toString("utf8"));
    for (const key of homes.get(repository) ?? []) upstream[key] = { ...upstream[key], archived: true, ...said };
  });
  return upstream;
}

const ENDED = /\b(?:no longer (?:being )?(?:actively )?(?:maintained|supported|developed)|unmaintained|deprecated|discontinued|not (?:actively )?maintained|end[- ]of[- ]life|abandoned|retired)\b/i;
const MOVED = /\b(?:(?:has|have|is|was) (?:been )?moved to|moved to (?:codeberg|gitlab|https?:)|new home|now lives (?:at|in)|development continues (?:at|in|on))\b/i;

/** What the top of a README says about the project's end. Exported for the tests. */
export function readNotice(readme: string): { notice: string | null; moved: boolean } {
  const top = readme.slice(0, 3_000);
  const found = ENDED.exec(top);
  if (!found) return { notice: null, moved: MOVED.test(top) };
  const from = top.lastIndexOf("\n", found.index) + 1;
  const end = top.indexOf("\n", found.index);
  return { notice: top.slice(from, end === -1 ? undefined : end).trim().slice(0, 200), moved: false };
}
