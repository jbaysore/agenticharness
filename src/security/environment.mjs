import { existsSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { homedir } from "node:os";

let registeredResources;

// The Windows desktop app bundles ripgrep and the Codex CLI, but its versioned
// resources directory is not on a standalone host's PATH. Find the newest
// installed package that ships `file` without downloading anything.
export function codexAppResources(source = process.env, file = "rg.exe") {
  const programFiles = Object.entries(source).find(
    ([key]) => key.toLowerCase() === "programfiles",
  )?.[1];
  if (!programFiles) return null;
  const packages = join(programFiles, "WindowsApps");
  try {
    for (const name of readdirSync(packages)
      .filter((name) =>
        /^OpenAI\.Codex_[\d.]+_(?:x64|arm64)__2p2nqsd0c76g0$/.test(name),
      )
      .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))) {
      const resources = join(packages, name, "app", "resources");
      if (existsSync(join(resources, file))) return resources;
    }
  } catch {
    // A normal desktop token can read its package but cannot list WindowsApps.
  }
  // An app update removes the cached directory, so look the package up again.
  if (registeredResources && existsSync(registeredResources))
    return existsSync(join(registeredResources, file)) ? registeredResources : null;
  if (registeredResources !== null) {
    registeredResources = null;
    try {
      const installed = execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1 -ExpandProperty InstallLocation",
        ],
        {
          env: source,
          encoding: "utf8",
          windowsHide: true,
          timeout: 5000,
          stdio: ["ignore", "pipe", "ignore"],
        },
      ).trim();
      if (installed && existsSync(join(installed, "app", "resources")))
        registeredResources = join(installed, "app", "resources");
    } catch {
      // A CLI-only installation has no app package.
    }
  }
  return registeredResources && existsSync(join(registeredResources, file))
    ? registeredResources
    : null;
}

// Credentials remain in the providers' own stores. Never read or proxy OAuth tokens.
// Do not inherit API credentials, model gateways, SDK switches, or paid fallbacks.
export function subscriptionEnvironment(
  source = process.env,
  { platform = process.platform } = {},
) {
  const env = {};
  const blocked =
    /^(OPENAI_|OPENROUTER_|CODEX_(?!HOME$)|ANTHROPIC_|CLAUDE_CODE_|CURSOR_|AWS_|AZURE_|GOOGLE_|VERTEX_|BEDROCK_|NODE_OPTIONS$)/i;
  for (const [key, value] of Object.entries(source)) {
    if (!blocked.test(key) && value !== undefined) env[key] = value;
  }
  if (platform === "win32") {
    // Child shells can run locally installed npm/npx PowerShell wrappers.
    // This is process-scoped; no user or machine execution policy is changed.
    if (
      !Object.keys(env).some(
        (key) => key.toLowerCase() === "psexecutionpolicypreference",
      )
    )
      env.PSExecutionPolicyPreference = "Bypass";
    const home =
      Object.entries(env).find(
        ([key]) => key.toLowerCase() === "userprofile",
      )?.[1] ?? homedir();
    const claude =
      env.HARNESS_CLAUDE_PATH ?? join(home, ".local", "bin", "claude.exe");
    const directories = [
      codexAppResources(env),
      existsSync(claude) ? dirname(claude) : null,
    ].filter(Boolean);
    for (const directory of directories) {
      const key =
        Object.keys(env).find((key) => key.toLowerCase() === "path") ?? "PATH";
      const entries = (env[key] ?? "").split(";").filter(Boolean);
      if (
        !entries.some(
          (entry) => entry.toLowerCase() === directory.toLowerCase(),
        )
      )
        env[key] = [...entries, directory].join(";");
    }
  }
  return env;
}
