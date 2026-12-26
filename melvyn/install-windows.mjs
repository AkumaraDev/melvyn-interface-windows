// Windows counterpart of install.sh: installs "T3 Code Melvyn" next to the official app, which is only read.
//   node melvyn/install-windows.mjs                 build, test, install, add the theme, settings and skill
//   node melvyn/install-windows.mjs --build <dir>   build and test into <dir>, install nothing
//   node melvyn/install-windows.mjs --swap <dir>    install what --build left in <dir>
// auto-update-windows.mjs calls --build and --swap of the NEW version: keep both working.
//   app   %LOCALAPPDATA%\Programs\T3 Code Melvyn
//   data  ~/.t3-personal                     (existing settings are kept)
//   skill ~/.claude/skills and ~/.codex/skills (a sous-chat skill you changed is kept)
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream/promises";
import * as Lib from "./windows-lib.mjs";

const { join } = NodePath;
const { app, cache, data, exeName, here, powershell, read, remove, repo, run } = Lib;
const tar = join(process.env.SystemRoot, "System32", "tar.exe");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function download(url, file) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  await NodeStream.pipeline(response.body, NodeFS.createWriteStream(`${file}.part`));
  NodeFS.renameSync(`${file}.part`, file);
}

function replaceOnce(file, from, to) {
  const text = NodeFS.readFileSync(file, "utf8");
  const count = text.split(from).length - 1;
  if (count !== 1) throw new Error(`${file}: expected 1 match for ${from}, found ${count}`);
  NodeFS.writeFileSync(
    file,
    text.replace(from, () => to),
  );
}

/** The interface GitHub built and tested for Melvyn's commit, or a local build when the code was changed. */
async function webClient(work) {
  const base = Lib.melvynBase(repo);
  if (!Lib.interfaceChanged(repo, base)) {
    try {
      await download(`${Lib.prebuilt}/web-${base}.tar.gz`, join(work, "web.tar.gz"));
      run(tar, ["-xzf", join(work, "web.tar.gz"), "-C", work]);
      console.log("downloaded, already built and tested");
      return join(work, "dist");
    } catch (error) {
      console.log(`no prebuilt interface (${error.message})`);
    }
  }
  console.log("building it here, this takes a few minutes");
  // Same steps as build-web.sh, without needing bash.
  const pnpm = (...args) => Lib.pnpm(repo, args, { stdio: ["ignore", "inherit", "inherit"] });
  pnpm("install", "--frozen-lockfile", "--filter", ".", "--filter", "@t3tools/web...");
  pnpm("--filter", "@t3tools/web", "build");
  return join(repo, "apps/web/dist");
}

/** A folder with the official app in the version of BASE: the installed one, or the signed release. */
async function officialApp(version, work) {
  const installed = join(Lib.programs, "t3code");
  const exe = officialExe(installed);
  if (exe) {
    const found = powershell("(Get-Item -LiteralPath $env:T3_EXE).VersionInfo.ProductVersion", {
      T3_EXE: join(installed, exe),
    });
    if (found === version || found.startsWith(`${version}.`)) return installed;
  }

  const name = `T3-Code-${version}-x64.exe`;
  const setup = join(cache, name);
  if (!NodeFS.existsSync(setup)) {
    console.log(`download the official ${version}`);
    for (const old of NodeFS.readdirSync(cache))
      if (/^T3-Code-.*\.exe(\.part)?$/.test(old)) remove(join(cache, old));
    await download(
      `https://github.com/pingdotgg/t3code/releases/download/v${version}/${name}`,
      setup,
    );
  }
  const signer = powershell(
    "$s = Get-AuthenticodeSignature -LiteralPath $env:T3_EXE; \"$($s.Status) $($s.SignerCertificate.Subject)\"",
    { T3_EXE: setup },
  );
  if (!signer.startsWith("Valid CN=T3 Tools Inc,")) {
    remove(setup);
    throw new Error(`${name} is not signed by T3 Tools: ${signer}`);
  }
  // The installer is never run: it would replace the official app. It holds the app as a plain .7z.
  const archive = join(work, "app.7z");
  await extractArchive(setup, archive);
  const out = join(work, "official");
  NodeFS.mkdirSync(out);
  run(tar, ["-xf", archive, "-C", out]);
  remove(archive);
  if (!officialExe(out)) throw new Error(`no app in ${name}`);
  return out;
}

function officialExe(dir) {
  return (
    NodeFS.existsSync(dir) &&
    NodeFS.readdirSync(dir).find((name) => /^T3 Code.*\.exe$/.test(name))
  );
}

async function extractArchive(setup, archive) {
  const fd = NodeFS.openSync(setup, "r");
  // shortcut: the archive starts in the first 16 MB, search further if electron-builder moves it.
  const head = Buffer.alloc(16 << 20);
  NodeFS.readSync(fd, head, 0, head.length, 0);
  NodeFS.closeSync(fd);
  const start = head.indexOf(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]));
  if (start < 0) throw new Error("no .7z found in the official installer");
  // 7z header: 32 bytes, with the offset and the size of the index that ends the archive.
  const size =
    32 + Number(head.readBigUInt64LE(start + 12)) + Number(head.readBigUInt64LE(start + 20));
  if (start + size > NodeFS.statSync(setup).size) throw new Error("the official installer is cut");
  await NodeStream.pipeline(
    NodeFS.createReadStream(setup, { start, end: start + size - 1 }),
    NodeFS.createWriteStream(archive),
  );
}

function assemble(official, client, out) {
  const exe = officialExe(official);
  const skipped = /^(Uninstall .*\.exe|(app|server)\.asar(\.unpacked)?|app-update\.yml)$/;
  NodeFS.cpSync(official, out, {
    recursive: true,
    filter: (source) => !skipped.test(NodePath.basename(source)),
  });
  NodeFS.renameSync(join(out, exe), join(out, exeName));
  const resources = join(out, "resources");
  // The app reads its own .asar files, native modules included: no extra tool to download.
  const unpack = `const fs = require("node:fs"), path = require("node:path");
    const copy = (from, to) => {
      fs.mkdirSync(to, { recursive: true });
      for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        const a = path.join(from, entry.name), b = path.join(to, entry.name);
        entry.isDirectory() ? copy(a, b) : fs.writeFileSync(b, fs.readFileSync(a));
      }
    };
    copy(process.argv[1], process.argv[2]);`;
  for (const name of ["app", "server"])
    run(
      join(out, exeName),
      ["-e", unpack, join(official, "resources", `${name}.asar`), join(resources, name)],
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } },
    );

  const electron = join(resources, "app/apps/desktop/dist-electron");
  run(process.execPath, [join(here, "patch-desktop.mjs"), electron]);
  const main = join(electron, "main.cjs");
  replaceOnce(
    main,
    'path.join(input.resourcesPath, "server.asar")',
    'path.join(input.resourcesPath, "server")',
  );
  // t3code:// links stay with the official app.
  replaceOnce(main, "electron.app.setAsDefaultProtocolClient(options.renderer.scheme);", "");
  // Except while signing in: the browser comes back through such a link, and only the app that asked can use it.
  // If this app is killed in between, the official one takes its links back at its next start.
  replaceOnce(
    main,
    "const attemptIds = /* @__PURE__ */ new WeakMap();",
    `const attemptIds = /* @__PURE__ */ new WeakMap();
	let linkOwner;
	const borrowLinks = async () => {
		const { scheme } = options.renderer;
		const owner = await electron.app.getApplicationInfoForProtocol(scheme + "://").catch(() => void 0);
		if (owner && owner.path.toLowerCase() !== process.execPath.toLowerCase()) linkOwner = owner.path;
		electron.app.setAsDefaultProtocolClient(scheme);
	};
	const returnLinks = () => {
		if (linkOwner) electron.app.setAsDefaultProtocolClient(options.renderer.scheme, linkOwner, []);
		linkOwner = void 0;
	};`,
  );
  replaceOnce(
    main,
    "clearTimeout(pendingOAuthFlow.timeout);",
    "clearTimeout(pendingOAuthFlow.timeout);\n\t\treturnLinks();",
  );
  replaceOnce(
    main,
    "await electron.shell.openExternal(url);",
    "await borrowLinks();\n\t\t\tawait electron.shell.openExternal(url);",
  );
  // Own taskbar group and notifications.
  const boot = join(electron, "boot.cjs");
  NodeFS.writeFileSync(
    boot,
    `process.env.T3CODE_DESKTOP_APP_USER_MODEL_ID = "dev.melvynx.t3code";\n${NodeFS.readFileSync(boot, "utf8")}`,
  );

  const target = join(resources, "server/apps/server/dist/client");
  remove(target);
  NodeFS.cpSync(client, target, {
    recursive: true,
    filter: (source) => !source.endsWith(".map"),
  });
}

/** Whether the page shows something in Edge: a blank window must not be installed. */
function opensInEdge(url, profile) {
  const edge = join(
    process.env["ProgramFiles(x86)"] ?? "",
    "Microsoft/Edge/Application/msedge.exe",
  );
  if (!NodeFS.existsSync(edge)) return true;
  return run(edge, [
    ...["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${profile}`],
    ...["--virtual-time-budget=15000", "--dump-dom", url],
  ]).includes("data-slot=");
}

/** Start the server on empty data, without any window, and load its first page. */
async function smokeTest(dir, builtHere) {
  const tmp = NodeFS.mkdtempSync(join(NodeOS.tmpdir(), "t3-smoke-"));
  const port = await new Promise((resolve) => {
    const server = NodeNet.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("T3CODE_")),
  );
  const log = NodeFS.openSync(join(tmp, "log"), "w");
  const child = NodeChildProcess.spawn(
    join(dir, exeName),
    [
      join(dir, "resources/server/apps/server/dist/bin.mjs"),
      ...["serve", tmp, "--base-dir", tmp, "--host", "127.0.0.1"],
      ...["--port", String(port), "--no-browser"],
    ],
    {
      env: {
        ...env,
        ELECTRON_RUN_AS_NODE: "1",
        T3CODE_HOME: tmp,
        T3CODE_TELEMETRY_ENABLED: "false",
      },
      stdio: ["ignore", log, log],
      windowsHide: true,
    },
  );
  let ok = false;
  for (let i = 0; i < 60 && !ok && child.exitCode === null; i++) {
    await sleep(1000);
    ok = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) })
      .then((response) => response.text())
      .then((html) => html.includes('id="root"'))
      .catch(() => false);
  }
  // GitHub already opened a prebuilt interface in a browser.
  if (ok && builtHere) {
    ok = opensInEdge(`http://127.0.0.1:${port}/`, join(tmp, "edge"));
    if (!ok) console.log("the page stays blank");
  }
  if (child.exitCode === null)
    NodeChildProcess.spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
    });
  NodeFS.closeSync(log);
  if (!ok) throw new Error(`the new app does not start, log: ${join(tmp, "log")}`);
  try {
    remove(tmp);
  } catch {
    console.log(`left ${tmp}, still in use`);
  }
}

async function build(out) {
  const { bavail, bsize } = NodeFS.statfsSync(process.env.LOCALAPPDATA);
  if (bavail * bsize < 6e9) throw new Error("6 GB of free disk space are needed");
  remove(out);
  const work = join(out, "work");
  NodeFS.mkdirSync(work, { recursive: true });
  console.log("1/4 interface");
  const client = await webClient(work);
  console.log("2/4 app");
  const official = await officialApp(read(join(here, "BASE")).replace(/^v/, ""), work);
  assemble(official, client, join(out, "app"));
  console.log("3/4 test");
  await smokeTest(join(out, "app"), client.startsWith(repo));
  remove(work);
  NodeFS.cpSync(here, join(out, "melvyn"), { recursive: true });
  // Written last: this file says that the build is complete and tested.
  NodeFS.writeFileSync(join(out, "commit"), Lib.git(repo, "rev-parse", "HEAD"));
}

function installData() {
  const keep = (file, content) => {
    if (!NodeFS.existsSync(file)) NodeFS.writeFileSync(file, content);
  };
  // Write a file we ship, unless it was changed on this PC since we wrote it.
  const sumsFile = join(cache, "files.json");
  const sums = JSON.parse(read(sumsFile) || "{}");
  const sumOf = (content) => NodeCrypto.createHash("sha256").update(content).digest("hex");
  const ship = (file, content, unknown) => {
    if (NodeFS.existsSync(file)) {
      const current = sumOf(NodeFS.readFileSync(file));
      if (sums[file] && sums[file] !== current) return console.log(`kept your version of ${file}`);
      if (!sums[file] && current !== sumOf(content)) {
        if (unknown === "keep") return;
        NodeFS.copyFileSync(file, `${file}.bak`);
      }
    }
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    NodeFS.writeFileSync(file, content);
    sums[file] = sumOf(content);
  };

  NodeFS.mkdirSync(data, { recursive: true });
  keep(join(data, "environment-id"), NodeCrypto.randomUUID());
  // Present = the first launch does not add another "t3" command to the user's PATH.
  keep(join(data, "cli-command-first-launch"), "");
  keep(
    join(data, "settings.json"),
    read(join(here, "settings/settings.json")).replaceAll("__NOW__", new Date().toISOString()),
  );
  keep(join(data, "client-settings.json"), read(join(here, "settings/client-settings.json")));
  ship(
    join(data, "themes/claude-code.json"),
    read(join(here, "themes/claude-code.json")).replaceAll(
      "__LOCAL_ENVIRONMENT_ID__",
      read(join(data, "environment-id")),
    ),
    "replace",
  );
  const skill = join(here, "skills/sous-chat");
  for (const agent of [".claude", ".codex"]) {
    const root = join(NodeOS.homedir(), agent);
    if (!NodeFS.existsSync(root)) continue;
    for (const entry of NodeFS.readdirSync(skill, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const source = join(entry.parentPath, entry.name);
      const target = join(root, "skills/sous-chat", NodePath.relative(skill, source));
      ship(target, NodeFS.readFileSync(source), "keep");
    }
  }
  NodeFS.writeFileSync(sumsFile, JSON.stringify(sums, null, 2));
}

function swap(from) {
  const commit = read(join(from, "commit"));
  if (!commit) throw new Error(`nothing built in ${from}`);
  if (Lib.running()) throw new Error("quit T3 Code Melvyn first, then run this again");
  console.log("4/4 install");
  const backup = join(cache, "previous-app");
  NodeFS.mkdirSync(Lib.programs, { recursive: true });
  if (NodeFS.existsSync(app)) {
    remove(backup);
    NodeFS.renameSync(app, backup);
  }
  try {
    NodeFS.renameSync(join(from, "app"), app);
  } catch (error) {
    if (NodeFS.existsSync(backup)) NodeFS.renameSync(backup, app);
    throw error;
  }
  installData();
  try {
    powershell(
      "$s = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Programs')) 'T3 Code Melvyn.lnk')); $s.TargetPath = Join-Path $env:T3_APP $env:T3_EXE; $s.WorkingDirectory = $env:T3_APP; $s.Save()",
      { T3_APP: app, T3_EXE: exeName },
    );
  } catch (error) {
    console.log(`no Start menu shortcut: ${error.message}`);
  }
  NodeFS.writeFileSync(join(cache, "installed"), commit);
  console.log(`Done: ${join(app, exeName)}`);
}

const [mode, dir] = process.argv.slice(2);
NodeFS.mkdirSync(cache, { recursive: true });
if (mode === "--build" && dir) await build(NodePath.resolve(dir));
else if (mode === "--swap" && dir) swap(NodePath.resolve(dir));
else if (mode === undefined) {
  if (Lib.running()) throw new Error("quit T3 Code Melvyn first, then run this again");
  const staged = join(cache, "install");
  await build(staged);
  swap(staged);
  remove(staged);
} else throw new Error("usage: install-windows.mjs [--build <dir> | --swap <dir>]");
