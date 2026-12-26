// Shared by install-windows.mjs and auto-update-windows.mjs. Windows counterpart of lib.sh.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const { join } = NodePath;
if (process.platform !== "win32") throw new Error("Windows only. On a Mac, use the .sh scripts.");

export const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
export const repo = NodePath.dirname(here);
export const programs = join(process.env.LOCALAPPDATA, "Programs");
export const app = join(programs, "T3 Code Melvyn");
export const exeName = "T3 Code Melvyn.exe";
export const data = join(NodeOS.homedir(), ".t3-personal", "userdata");
// Next to Programs, so installing is a rename: update waiting to be installed, previous app, state, log.
export const cache = join(process.env.LOCALAPPDATA, "t3code-melvyn");
export const prebuilt =
  process.env.T3_PREBUILT_URL ??
  "https://github.com/Melvynx/t3code-custom/releases/download/interface";

export const run = (command, args, options = {}) =>
  (
    NodeChildProcess.execFileSync(command, args, {
      encoding: "utf8",
      windowsHide: true,
      maxBuffer: 1 << 28,
      ...options,
    }) ?? ""
  ).trim();
export const git = (cwd, ...args) =>
  run("git", ["-c", "core.longpaths=true", "-C", cwd, ...args], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
/** Windows PowerShell; `env` carries the values, so nothing has to be quoted into the script. */
export const powershell = (script, env = {}) =>
  run(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'; ${script}`],
    { env: { ...process.env, ...env } },
  );
/** pnpm in the version the code of `cwd` asks for. */
export function pnpm(cwd, args, options = {}) {
  const npx = join(NodePath.dirname(process.execPath), "node_modules/npm/bin/npx-cli.js");
  const { packageManager } = JSON.parse(read(join(cwd, "package.json")));
  return run(process.execPath, [npx, "-y", packageManager.split("+")[0], ...args], {
    cwd,
    // VP_GIT_HOOKS: installing must not add git hooks to this checkout, they would run on your commits.
    env: { ...process.env, CI: "true", COREPACK_ENABLE_DOWNLOAD_PROMPT: "0", VP_GIT_HOOKS: "0" },
    ...options,
  });
}
export const read = (file) =>
  NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8").trim() : "";
export const remove = (path) =>
  NodeFS.rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });

/** Windows refuses to open a running .exe for writing. */
export function running() {
  try {
    NodeFS.closeSync(NodeFS.openSync(join(app, exeName), "r+"));
    return false;
  } catch (error) {
    return error.code !== "ENOENT";
  }
}

/** Melvyn's commit under this checkout: the parent of the commit that added the Windows installer. */
export function melvynBase(cwd) {
  const find = () => {
    const added = git(
      cwd,
      ...["log", "--diff-filter=A", "--format=%H", "--", "melvyn/install-windows.mjs"],
    )
      .split("\n")
      .at(-1);
    return added ? git(cwd, "rev-parse", "-q", "--verify", `${added}^`) : git(cwd, "rev-parse", "HEAD");
  };
  try {
    return find();
  } catch {
    // A shallow clone stops before it.
    git(cwd, "fetch", "-q", "--deepen=50", "origin");
    return find();
  }
}

/**
 * Whether something else than these scripts and the docs differs from Melvyn's commit.
 * vite.config.ts only carries a fix for building on Windows: the interface GitHub built does not need it.
 */
export function interfaceChanged(cwd, base) {
  const files = [
    git(cwd, "diff", "--name-only", base),
    git(cwd, "ls-files", "--others", "--exclude-standard"),
  ];
  return files
    .join("\n")
    .split("\n")
    .some((file) => file && !/^(melvyn\/|\.github\/|README\.md$|apps\/web\/vite\.config\.ts$)/.test(file));
}
