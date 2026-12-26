// Windows counterpart of auto-update.sh: keep Melvyn's T3 Code up to date, once a day and at login.
//   node melvyn/auto-update-windows.mjs on [HH:MM]   turn it on (12:30 by default)
//   node melvyn/auto-update-windows.mjs off          turn it off
//   node melvyn/auto-update-windows.mjs status       on or off, installed version, last result
//   node melvyn/auto-update-windows.mjs now          check now, in the background
//   node melvyn/auto-update-windows.mjs t3 on|off    take new versions of T3 Code without waiting for Melvyn
//
// A check asks GitHub for Melvyn's last version that was built and tested there. When it is new:
//   1. the Windows scripts and your own commits are replayed on top of it, in a separate copy of the code;
//   2. the app is put together there, started once on empty data, and dropped if it does not work;
//   3. it is installed once T3 Code Melvyn is closed, so a running chat is never cut.
// Changes you did not commit, or that touch the same lines as the new version, stop the update:
// nothing is lost, a notification tells you to ask your agent.
//
// No AI runs here, except with "t3 on": a new official version of T3 Code is then merged under the interface on
// this PC. When both changed the same lines, Claude Code resolves it, on your own plan. It can only read files and
// edit the copy of the code, not run commands. Types, tests and the app are checked before anything is installed.
// Once Melvyn is on that version too, his work replaces that merge.
// Log: %LOCALAPPDATA%\t3code-melvyn\update.log
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as Lib from "./windows-lib.mjs";

const { join } = NodePath;
const { cache, git, powershell, read, remove, repo, run } = Lib;
const url = process.env.T3_UPDATE_URL ?? "https://github.com/Melvynx/t3code-custom.git";
const task = "T3 Code Melvyn update";
const script = NodeURL.fileURLToPath(import.meta.url);
const logFile = join(cache, "update.log");
const staged = join(cache, "update");
const work = join(cache, "update-code");
const official = "https://github.com/pingdotgg/t3code";
const direct = join(cache, "t3-direct"); // this file exists = "t3 on"
const failedFile = join(cache, "failed");
const web = "apps/web/src/";
// Marks the commits that hold a new version of T3 Code: made again when Melvyn's version changes, never replayed.
const upgradeMark = "T3-Upgrade";
const asUpdater = [
  ...["-c", "user.name=T3 Code Melvyn", "-c", "user.email=auto-update@localhost"],
  ...["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"],
  // Remembers how a conflict was resolved, so the same one does not need Claude again.
  ...["-c", "rerere.enabled=true", "-c", "rerere.autoUpdate=true"],
];
const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));
const isOn = () =>
  powershell("@(Get-ScheduledTask | Where-Object TaskName -eq $env:T3_TASK).Count", {
    T3_TASK: task,
  }) !== "0";

function turnOn(at) {
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(at)) throw new Error("time must look like 12:30");
  if (!NodeFS.existsSync(join(Lib.app, Lib.exeName)))
    throw new Error("install the app first: node melvyn/install-windows.mjs");
  Lib.melvynBase(repo);
  // conhost --headless: no console window every day. IgnoreNew: one check at a time.
  powershell(
    `$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\\System32\\conhost.exe" -Argument "--headless \`"$env:T3_NODE\`" \`"$env:T3_SCRIPT\`" run"
    $triggers = (New-ScheduledTaskTrigger -Daily -At $env:T3_AT), (New-ScheduledTaskTrigger -AtLogOn -User $user)
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 13)
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $env:T3_TASK -Action $action -Trigger $triggers -Settings $settings -Principal $principal -Force | Out-Null`,
    { T3_TASK: task, T3_NODE: process.execPath, T3_SCRIPT: script, T3_AT: at },
  );
  console.log(`Automatic updates are on, every day at ${at} and at login.`);
}

function showStatus() {
  console.log(`Automatic updates: ${isOn() ? "on" : "off"}`);
  const installed = read(join(cache, "installed"));
  console.log(`Installed: ${installed ? `commit ${installed.slice(0, 10)}` : "nothing yet"}`);
  console.log(
    `New versions of T3 Code: ${NodeFS.existsSync(direct) ? "directly from T3, merged by Claude" : "when Melvyn has them"}`,
  );
  console.log(`Last result: ${read(join(cache, "last-result")) || "no check yet"}`);
}

function log(message) {
  NodeFS.appendFileSync(logFile, `[${new Date().toLocaleString("sv")}] ${message}\n`);
}
function result(message) {
  log(message);
  NodeFS.writeFileSync(
    join(cache, "last-result"),
    `${new Date().toLocaleString("sv")} ${message}\n`,
  );
}
function notify(message) {
  try {
    powershell(
      `[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
      $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent('ToastText02')
      $text = $xml.GetElementsByTagName('text')
      [void]$text.Item(0).AppendChild($xml.CreateTextNode('T3 Code Melvyn'))
      [void]$text.Item(1).AppendChild($xml.CreateTextNode($env:T3_MESSAGE))
      $app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
      [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))`,
      { T3_MESSAGE: message },
    );
  } catch (error) {
    log(`no notification: ${error.message}`);
  }
}
/** Same problem with the same version: say it once, not every day. */
function notifyOnce(target, message) {
  const file = join(cache, "notified");
  if (read(file) === target) return;
  NodeFS.writeFileSync(file, target);
  notify(message);
}
function cleanWork() {
  remove(work);
  git(repo, "worktree", "prune");
}
/** Run a step of the installer of the new version, its output goes to the log. */
function install(folder, ...args) {
  const out = NodeFS.openSync(logFile, "a");
  try {
    run(process.execPath, [join(folder, "melvyn/install-windows.mjs"), ...args], {
      stdio: ["ignore", out, out],
    });
    return true;
  } catch {
    return false;
  } finally {
    NodeFS.closeSync(out);
  }
}

async function latest() {
  // The network is often not back yet when the PC wakes up.
  for (let i = 0; i < 6; i++) {
    if (i > 0) await sleep(20);
    try {
      // The date avoids an old answer kept by GitHub's cache.
      const response = await fetch(`${Lib.prebuilt}/ready?${Date.now()}`, {
        signal: AbortSignal.timeout(30_000),
      });
      const match = /^([0-9a-f]{40}) (\d+)\s*$/.exec(await response.text());
      if (response.ok && match) return { target: match[1], date: Number(match[2]) };
    } catch {}
  }
}

/** The last stable version of T3 Code, with "t3 on". */
async function latestOfficial() {
  if (!NodeFS.existsSync(direct)) return;
  try {
    const response = await fetch("https://api.github.com/repos/pingdotgg/t3code/releases/latest", {
      signal: AbortSignal.timeout(30_000),
    });
    const { tag_name: tag } = await response.json();
    if (response.ok && /^v\d+\.\d+\.\d+$/.test(tag)) return tag;
  } catch {}
  log("could not read the last version of T3 Code");
}
const newer = (a, b) => a.localeCompare(b, "en", { numeric: true }) > 0;
const t3Version = (commit) => git(repo, "show", `${commit}:melvyn/BASE`);
/** Three failures of the same version: wait for the next one. */
const gaveUp = (version) =>
  read(failedFile)
    .split("\n")
    .filter((line) => line === version).length >= 3;
const addFailure = (version) => NodeFS.appendFileSync(failedFile, `${version}\n`);

function fetchCommit(from, ref) {
  const depth = git(repo, "rev-parse", "--is-shallow-repository") === "true" ? ["--depth=1"] : [];
  git(repo, "fetch", "-q", "--no-tags", ...depth, from, ref);
  return git(repo, "rev-parse", "FETCH_HEAD^{commit}");
}

/** Let Claude edit the interface in the copy of the code. It has no tool to run anything. */
function askClaude(request) {
  const env = { ...process.env };
  delete env.CLAUDECODE;
  const answer = run(
    "cmd.exe",
    [
      ...["/d", "/c", "claude", "-p", "--model", "opus", "--restricted", "--safe-mode"],
      ...["--strict-mcp-config", "--tools", "Read,Edit,Grep,Glob", "--no-session-persistence"],
      ...["--permission-mode", "acceptEdits", "--permission-prompts", "none"],
    ],
    {
      cwd: work,
      env,
      input: `${request}
Only edit files under ${web}. Make the smallest change that works, and check that every name you use still exists in the new code.
Never weaken or remove a test to make it pass. You cannot run anything. Reply with one line per change.`,
    },
  );
  log(`Claude:\n${answer}`);
  const touched = [
    git(work, "diff", "--name-only"),
    git(work, "ls-files", "--others", "--exclude-standard"),
  ]
    .join("\n")
    .split("\n")
    .filter((file) => file && file !== "pnpm-lock.yaml" && !file.startsWith(web));
  if (touched.length) throw new Error(`Claude changed other files: ${touched.join(", ")}`);
}

/** What the type check, then the tests, complain about. Empty when all is well. */
function problems() {
  const vp = (...args) => {
    try {
      Lib.pnpm(work, args, { stdio: ["ignore", "pipe", "pipe"] });
      return "";
    } catch (error) {
      const output = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim();
      // The check did not run: nothing for Claude to fix.
      if (!output) throw error;
      return output;
    }
  };
  return (
    vp("exec", "effect-tsgo", "vp", "check", "--no-fmt", "--no-lint", "--quiet", web) ||
    vp(
      ...["-C", "apps/web", "exec", "vp", "test", "run", "--project", "unit"],
      ...["src/components", "src/hooks"],
    )
  );
}

/** Merge an official version of T3 Code under the interface, in the copy of the code, as one commit. */
function mergeOfficial(version) {
  const baseFile = join(work, "melvyn/BASE");
  const current = read(baseFile);
  log(`T3 Code ${version}: merging it under the interface, now on ${current}`);
  const from = fetchCommit(official, `refs/tags/${current}`);
  const to = fetchCommit(official, `refs/tags/${version}`);
  // One commit that goes from one official version to the other, so git merges with the right ancestor.
  const step = git(
    work,
    ...asUpdater,
    ...["commit-tree", `${to}^{tree}`, "-p", from, "-m", `T3 Code ${version}`],
  );
  let conflicts = [];
  try {
    git(work, ...asUpdater, "cherry-pick", "--no-commit", step);
  } catch (error) {
    conflicts = git(work, "diff", "--name-only", "--diff-filter=U").split("\n").filter(Boolean);
    // Nothing merged at all: this is not a conflict.
    if (!conflicts.length && !git(work, "diff", "--cached", "--name-only")) throw error;
  }
  const marked = (file) =>
    NodeFS.existsSync(join(work, file)) && /^(<{7}|>{7}) /m.test(read(join(work, file)));
  if (conflicts.includes("pnpm-lock.yaml")) git(work, "checkout", "--theirs", "pnpm-lock.yaml");
  const code = conflicts.filter((file) => file !== "pnpm-lock.yaml");
  const unknown = code.filter((file) => !file.startsWith(web) || !marked(file));
  if (unknown.length) throw new Error(`conflicts that need a person: ${unknown.join(", ")}`);

  const context = `You are in a checkout of T3 Code that is moving a custom interface from T3 Code ${current} to ${version}.
"ours" (HEAD) is the custom interface, described in melvyn/README.md. "theirs" is the new official T3 Code.
Keep both the new official behaviour and the custom interface.`;
  if (code.length) {
    log(`${code.length} files in conflict, asking Claude`);
    askClaude(`${context}\nResolve every conflict marker in these files:\n${code.join("\n")}`);
    const left = code.filter(marked);
    if (left.length) throw new Error(`conflicts left in ${left.join(", ")}`);
  }

  Lib.pnpm(work, ["install", "--lockfile-only", "--ignore-scripts"]);
  Lib.pnpm(work, [
    ...["install", "--frozen-lockfile", "--filter", ".", "--filter", "@t3tools/web..."],
    ...["--filter", "./oxlint-plugin-t3code"],
  ]);
  for (let round = 1; ; round++) {
    const found = problems();
    if (!found) break;
    log(`checks failed:\n${found.slice(0, 5000)}`);
    if (round === 3) throw new Error("the type check or the tests still fail");
    askClaude(`${context}\nThe merge is done, but these checks fail. Fix the cause:\n${found.slice(0, 30_000)}`);
  }
  NodeFS.writeFileSync(baseFile, `${version}\n`);
  git(work, "add", "-A", "--", web, "pnpm-lock.yaml", "melvyn/BASE");
  git(
    work,
    ...asUpdater,
    ...["commit", "-q", "-m", `T3 Code ${version}`, "-m", `${upgradeMark}: ${version}`],
  );
}

/**
 * Build the new version and move the code to it. Returns its commit, or undefined when it stops there.
 * `target` is Melvyn's version (`base` when he has nothing new), `t3` the last official one with "t3 on".
 */
function prepare(target, base, head, t3) {
  const short = target.slice(0, 10);
  const isNew = target !== base;
  log(isNew ? `new version ${short}` : `new version of T3 Code: ${t3}`);
  if (git(repo, "status", "--porcelain", "--untracked-files=no")) {
    result(`new version not installed: changes that are not committed in ${repo}`);
    notifyOnce(
      isNew ? target : t3,
      "Une nouvelle version est sortie, mais tu as des modifications non enregistrées. Demande à ton agent d'en faire un commit.",
    );
    return;
  }
  if (isNew && gaveUp(target)) {
    result(`new version ${short} skipped, its build failed 3 times`);
    return;
  }
  if (isNew) fetchCommit(url, target);
  let merge = t3 && newer(t3, t3Version(isNew ? target : head));
  if (merge && gaveUp(t3)) {
    log(`T3 Code ${t3} skipped, it failed 3 times`);
    merge = false;
  }
  if (!isNew && !merge) {
    result(`T3 Code ${t3} skipped, it failed 3 times: waiting for Melvyn's`);
    return;
  }

  cleanWork();
  git(repo, "worktree", "add", "-q", "--detach", "--no-checkout", work, isNew ? target : head);
  // Without changes in the interface nothing is built here, so skip the 40,000 other files.
  if (!merge && !Lib.interfaceChanged(repo, base))
    git(
      work,
      ...["sparse-checkout", "set", "--no-cone"],
      ...["/package.json", "/README.md", "/.github/", "/melvyn/"],
    );
  git(work, "reset", "-q", "--hard");
  if (isNew) {
    // The front page of this fork replaces Melvyn's: ours always wins there, anything else is a real conflict.
    const attributes = join(cache, "attributes");
    NodeFS.writeFileSync(attributes, "/.github/README.md merge=windows-page\n");
    const mine = git(
      repo,
      ...["log", "--reverse", `--format=%H%(trailers:key=${upgradeMark})`, `${base}..${head}`],
    )
      .split("\n")
      .filter((line) => /^[0-9a-f]{40}$/.test(line));
    try {
      git(
        work,
        ...["-c", `core.attributesFile=${attributes}`],
        ...["-c", "merge.windows-page.driver=cp -f %B %A"],
        ...asUpdater,
        ...["cherry-pick", "--empty=drop", ...mine],
      );
    } catch {
      cleanWork();
      result("new version not installed: your changes and the new version touch the same lines");
      notifyOnce(
        target,
        "Une nouvelle version est sortie, mais elle touche aux mêmes endroits que tes modifications. Demande à ton agent : « Mets à jour mon T3 Code Melvyn ».",
      );
      return;
    }
  }
  if (merge) {
    const before = git(work, "rev-parse", "HEAD");
    try {
      mergeOfficial(t3);
    } catch (error) {
      addFailure(t3);
      log(`T3 Code ${t3} not merged: ${error.message.slice(0, 5000)}`);
      merge = false;
      if (isNew) git(work, "reset", "-q", "--hard", before);
    }
  }
  // The data of a newer T3 Code may not open in an older one: never go back.
  if (!merge && (!isNew || newer(t3Version(head), t3Version(target)))) {
    cleanWork();
    result(`T3 Code ${t3 ?? t3Version(head)} not merged, your app did not change (see ${logFile})`);
    if (t3 && gaveUp(t3))
      notifyOnce(
        t3,
        `T3 Code ${t3} n'a pas pu être ajouté à ton interface. Il arrivera avec la version de Melvyn, ou demande à ton agent.`,
      );
    return;
  }

  const next = git(work, "rev-parse", "HEAD");
  const built = install(work, "--build", staged);
  cleanWork();
  if (!built) {
    remove(staged);
    addFailure(merge ? t3 : target);
    result(`new version not installed: the build failed, your app did not change (see ${logFile})`);
    return;
  }
  // Your code moves to the new version now. --keep refuses to overwrite a file you are editing.
  try {
    if (git(repo, "rev-parse", "HEAD") !== head) throw new Error("new commit");
    git(repo, "reset", "-q", "--keep", next);
  } catch {
    remove(staged);
    result("new version not installed: the code changed during the build, next try at the next check");
    return;
  }
  git(repo, "update-ref", "refs/melvyn/previous", head);
  return next;
}

async function check() {
  const found = await latest();
  if (!found) return result("no network, next try at the next check");
  const head = git(repo, "rev-parse", "HEAD");
  const base = Lib.melvynBase(repo);
  const isNew =
    found.target !== base && found.date > Number(git(repo, "log", "-1", "--format=%ct", base));
  const t3 = await latestOfficial();
  let next;
  if (isNew || (t3 && newer(t3, t3Version(head))))
    next = prepare(isNew ? found.target : base, base, head, t3);
  else result("up to date");
  if (!next) {
    // Built by an earlier check, T3 Code was never closed since.
    if (read(join(staged, "commit")) !== head || read(join(cache, "installed")) === head) return;
    next = head;
  }

  if (Lib.running()) {
    result("new version ready, waiting for T3 Code Melvyn to close");
    notify("Une mise à jour est prête. Ferme l'app quand tu veux, elle s'installe en quelques secondes.");
  }
  for (let i = 0; i < 4320; i++) {
    // You installed something else in the meantime: yours wins.
    if (git(repo, "rev-parse", "HEAD") !== next) {
      remove(staged);
      return result("update dropped, the code changed since");
    }
    if (!Lib.running() && install(staged, "--swap", staged)) {
      remove(staged);
      result(`installed ${next.slice(0, 10)}`);
      return notify("Mise à jour installée. Tu peux rouvrir l'app.");
    }
    await sleep(10);
  }
  result("new version ready, T3 Code Melvyn stayed open for 12 h");
}

const [command = "status", time = "12:30"] = process.argv.slice(2);
NodeFS.mkdirSync(cache, { recursive: true });
if (command === "on") turnOn(time);
else if (command === "off") {
  if (isOn())
    powershell("Unregister-ScheduledTask -TaskName $env:T3_TASK -Confirm:$false", { T3_TASK: task });
  console.log("Automatic updates are off.");
} else if (command === "status") showStatus();
else if (command === "now") {
  if (!isOn()) throw new Error("turn automatic updates on first");
  powershell("Start-ScheduledTask -TaskName $env:T3_TASK", { T3_TASK: task });
  console.log("Checking in the background, see status.");
} else if (command === "t3" && ["on", "off"].includes(time)) {
  if (time === "on") {
    try {
      run("where.exe", ["claude"]);
    } catch {
      throw new Error("install Claude Code first: it resolves the conflicts");
    }
    NodeFS.writeFileSync(direct, "");
  } else remove(direct);
  showStatus();
} else if (command === "run") {
  try {
    await check();
  } catch (error) {
    result(`check failed: ${error.message}`);
    process.exitCode = 1;
  }
} else throw new Error("usage: auto-update-windows.mjs on [HH:MM] | off | status | now | t3 on|off");
