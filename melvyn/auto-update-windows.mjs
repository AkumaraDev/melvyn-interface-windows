// Windows counterpart of auto-update.sh: keep Melvyn's T3 Code up to date, once a day and at login.
//   node melvyn/auto-update-windows.mjs on [HH:MM]   turn it on (12:30 by default)
//   node melvyn/auto-update-windows.mjs off          turn it off
//   node melvyn/auto-update-windows.mjs status       on or off, installed version, last result
//   node melvyn/auto-update-windows.mjs now          check now, in the background
//
// A check asks GitHub for Melvyn's last version that was built and tested there. When it is new:
//   1. the Windows scripts and your own commits are replayed on top of it, in a separate copy of the code;
//   2. the app is put together there, started once on empty data, and dropped if it does not work;
//   3. it is installed once T3 Code Melvyn is closed, so a running chat is never cut.
// Changes you did not commit, or that touch the same lines as the new version, stop the update:
// nothing is lost, a notification tells you to ask your agent. No AI runs here.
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

/** Build the new version and move the code to it. Returns its commit, or undefined when it stops there. */
function prepare(target, base, head) {
  const short = target.slice(0, 10);
  log(`new version ${short}`);
  if (git(repo, "status", "--porcelain", "--untracked-files=no")) {
    result(`new version not installed: changes that are not committed in ${repo}`);
    notifyOnce(
      target,
      "Une nouvelle version est sortie, mais tu as des modifications non enregistrées. Demande à ton agent d'en faire un commit.",
    );
    return;
  }
  // Three failed builds of the same version: wait for the next one.
  const failed = join(cache, "failed");
  if (read(failed).split(target).length > 3) {
    result(`new version ${short} skipped, its build failed 3 times`);
    return;
  }
  const depth = git(repo, "rev-parse", "--is-shallow-repository") === "true" ? ["--depth=1"] : [];
  git(repo, "fetch", "-q", ...depth, url, target);
  cleanWork();
  git(repo, "worktree", "add", "-q", "--detach", "--no-checkout", work, head);
  // Without changes in the interface nothing is built here, so skip the 40,000 other files.
  if (!Lib.interfaceChanged(repo, base))
    git(
      work,
      ...["sparse-checkout", "set", "--no-cone"],
      ...["/package.json", "/README.md", "/.github/", "/melvyn/"],
    );
  git(work, "reset", "-q", "--hard");
  // The front page of this fork replaces Melvyn's: ours always wins there, anything else is a real conflict.
  const attributes = join(cache, "attributes");
  NodeFS.writeFileSync(attributes, "/.github/README.md merge=windows-page\n");
  try {
    git(
      work,
      ...["-c", `core.attributesFile=${attributes}`],
      ...["-c", "merge.windows-page.driver=cp -f %B %A"],
      ...["-c", "user.name=T3 Code Melvyn", "-c", "user.email=auto-update@localhost"],
      ...["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"],
      ...["rebase", "-q", "--onto", target, base],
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
  const next = git(work, "rev-parse", "HEAD");
  const built = install(work, "--build", staged);
  cleanWork();
  if (!built) {
    remove(staged);
    NodeFS.appendFileSync(failed, `${target}\n`);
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
  let next;
  if (found.target === base || found.date <= Number(git(repo, "log", "-1", "--format=%ct", base))) {
    // Built by an earlier check, T3 Code was never closed since.
    if (read(join(staged, "commit")) !== head || read(join(cache, "installed")) === head)
      return result("up to date");
    next = head;
  } else {
    next = prepare(found.target, base, head);
    if (!next) return;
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
} else if (command === "run") {
  try {
    await check();
  } catch (error) {
    result(`check failed: ${error.message}`);
    process.exitCode = 1;
  }
} else throw new Error("usage: auto-update-windows.mjs on [HH:MM] | off | status | now");
