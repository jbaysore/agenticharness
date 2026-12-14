import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { codexAppResources } from "../security/environment.mjs";

export function executable(name) {
  const override = process.env[`HARNESS_${name.toUpperCase()}_PATH`];
  if (override && existsSync(override)) return override;
  const local = process.env.LOCALAPPDATA;
  const candidates =
    name === "claude"
      ? [join(homedir(), ".local", "bin", "claude.exe")]
      : name === "agent" && local
        ? [
            join(local, "cursor-agent", "agent.exe"),
            join(local, "cursor-agent", "cursor-agent.exe"),
          ]
        : [];
  if (name === "codex" && local) {
    const bin = join(local, "OpenAI", "Codex", "bin");
    if (existsSync(bin))
      candidates.push(
        ...readdirSync(bin, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => join(bin, e.name, "codex.exe"))
          .filter((p) => existsSync(p))
          .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs),
      );
    // The app now ships its current CLI in its package, which only agent shells
    // have on PATH; the host must find it itself or it launches the stale copy.
    const resources =
      process.platform === "win32" && codexAppResources(process.env, "codex.exe");
    if (resources) candidates.unshift(join(resources, "codex.exe"));
  }
  try {
    // Also consider PATH, where a standalone CLI install may be newer still.
    if (name === "codex" || !candidates.some((path) => existsSync(path)))
      candidates.push(
        ...execFileSync(
          process.platform === "win32" ? "where.exe" : "which",
          [name],
          {
            encoding: "utf8",
            windowsHide: true,
            stdio: ["ignore", "pipe", "ignore"],
          },
        )
          .trim()
          .split(/\r?\n/),
      );
  } catch {
    /* Report unavailable without starting a login or inference. */
  }
  const usable = candidates.filter(
    (path) =>
      existsSync(path) &&
      (process.platform !== "win32" || path.endsWith(".exe")),
  );
  if (name === "codex" && usable.length > 1) return newestCodex(usable);
  return usable[0] ?? null;
}

const versions = new Map();
function codexVersion(path) {
  const { mtimeMs, size } = statSync(path),
    key = `${path}|${mtimeMs}|${size}`;
  if (!versions.has(key)) {
    let version = null;
    try {
      const out = execFileSync(path, ["--version"], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 10000,
        stdio: ["ignore", "pipe", "ignore"],
      });
      version = out.match(/(\d+)\.(\d+)\.(\d+)(-\S+)?/);
    } catch {
      /* An unreadable binary ranks below any that reports a version. */
    }
    versions.set(key, version);
  }
  return versions.get(key);
}

// Highest release wins; a prerelease ranks below its release. Ties keep the earlier candidate.
export function compareVersions(a, b) {
  if (!a || !b) return a ? 1 : b ? -1 : 0;
  for (const i of [1, 2, 3])
    if (Number(a[i]) !== Number(b[i])) return Number(a[i]) - Number(b[i]);
  if (!a[4] !== !b[4]) return a[4] ? -1 : 1;
  return 0;
}

function newestCodex(paths) {
  let best = paths[0],
    bestVersion = codexVersion(best);
  for (const path of paths.slice(1)) {
    const version = codexVersion(path);
    if (compareVersions(version, bestVersion) > 0)
      [best, bestVersion] = [path, version];
  }
  return best;
}

export function cursorCommand() {
  if (process.platform !== "win32")
    return {
      command: executable("agent") ?? executable("cursor-agent"),
      args: [],
    };
  const root =
    process.env.HARNESS_CURSOR_HOME ??
    join(process.env.LOCALAPPDATA ?? "", "cursor-agent");
  const versions = join(root, "versions");
  if (existsSync(versions)) {
    const names = readdirSync(versions)
      .filter((name) => /^\d{4}\.\d{2}\.\d{2}-[\w-]+$/.test(name))
      .sort()
      .reverse();
    for (const name of names) {
      const directory = join(versions, name),
        command = join(directory, "node.exe"),
        script = join(directory, "index.js");
      if (existsSync(command) && existsSync(script))
        return { command, args: [script] };
    }
  }
  return { command: executable("agent"), args: [] };
}
