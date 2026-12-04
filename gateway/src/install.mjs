import fs from 'node:fs';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { dirname, join, resolve, win32 } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadConfig } from './config.mjs';
import { syncIde as syncIdeSettings } from './ide-settings.mjs';

const runFile = promisify(execFile);
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const startupName = 'agy-gpt-gateway.vbs';
const shortcutName = 'Antigravity (GPT-6.2).lnk';
const profileStart = '# >>> agy-gpt-gateway >>>';
const profileEnd = '# <<< agy-gpt-gateway <<<';
const profileBlocks = new RegExp(
  '(?:^|(?<=^\\uFEFF))' + profileStart + '\\r?\\n' +
  '(?:(?!' + profileStart + '\\r?$|' + profileEnd + '\\r?$)[^\\r\\n]*\\r?\\n)*' +
  profileEnd + '(?:\\r?\\n|$)', 'gm',
);

export function detectInstallTargets({ env = process.env, existsSync = fs.existsSync } = {}) {
  const under = (base, ...parts) => base ? win32.join(base, ...parts) : null;
  const exists = path => Boolean(path && existsSync(path));
  const appExe = [
    under(env.LOCALAPPDATA, 'Programs', 'Antigravity', 'Antigravity.exe'),
    under(env.LOCALAPPDATA, 'Antigravity', 'Antigravity.exe'),
    under(env.ProgramFiles, 'Antigravity', 'Antigravity.exe'),
  ].find(exists) ?? null;
  const ideDir = under(env.APPDATA, 'Antigravity IDE', 'User');
  const settings = under(ideDir, 'settings.json');
  const startup = under(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  const desktop = under(env.USERPROFILE, 'Desktop');
  const documents = under(env.USERPROFILE, 'Documents');
  const ideUserDir = exists(settings) || exists(ideDir) ? ideDir : null;
  return {
    appExe,
    ideSettingsPath: ideUserDir ? settings : null,
    ideUserDir,
    startupDir: exists(startup) ? startup : null,
    desktopDir: exists(desktop) ? desktop : null,
    psProfiles: exists(documents) ? ['WindowsPowerShell', 'PowerShell'].map(folder =>
      under(documents, folder, 'Microsoft.PowerShell_profile.ps1')) : [],
  };
}

export function printInstallTargets({ appExe, ideSettingsPath }) {
  console.log('Antigravity Desktop App: ' + (appExe ?? 'not found'));
  console.log('Antigravity IDE: ' + (ideSettingsPath ?? 'not found'));
}

export function upsertProfileMarker(content, snippet) {
  const source = content ?? '';
  const newline = source.match(/\r?\n/)?.[0] ?? '\r\n';
  const block = [profileStart, snippet.replace(/\r?\n/g, newline), profileEnd].join(newline);
  let replaced = false;
  const updated = source.replace(profileBlocks, match => {
    if (replaced) return '';
    replaced = true;
    return block + (match.match(/\r?\n$/)?.[0] ?? '');
  });
  if (replaced) return updated;
  const separator = source && source !== '\uFEFF' && !source.endsWith('\n') ? newline : '';
  return source + separator + block + newline;
}

export function removeProfileMarker(content) {
  return (content ?? '').replace(profileBlocks, '');
}

async function editProfile(file, edit) {
  const original = await readFile(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return Buffer.alloc(0);
  });
  // Preserve the BOM and encoding used by existing Windows PowerShell profiles.
  const utf16le = original[0] === 0xff && original[1] === 0xfe;
  const utf16be = original[0] === 0xfe && original[1] === 0xff;
  const utf8Bom = original.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]));
  const bomLength = utf16le || utf16be ? 2 : utf8Bom ? 3 : 0;
  const encoding = utf16le || utf16be ? 'utf16le' : 'utf8';
  const bytes = original.subarray(bomLength);
  const profileBytes = utf16be ? Buffer.from(bytes).swap16() : bytes;
  let source;
  try {
    source = new TextDecoder(encoding === 'utf16le' ? 'utf-16le' : 'utf-8', { fatal: true }).decode(profileBytes);
  } catch {
    throw new Error('Unsupported PowerShell profile encoding: ' + file);
  }
  const updated = edit(source);
  if (updated === source) return;
  await mkdir(dirname(file), { recursive: true });
  const body = Buffer.from(updated, encoding);
  const bom = original.length ? original.subarray(0, bomLength) : Buffer.from([0xef, 0xbb, 0xbf]);
  await writeFile(file, Buffer.concat([bom, utf16be ? body.swap16() : body]));
}

function startupScript(hiddenLauncher) {
  const script = [
    'Option Explicit',
    'Dim shell',
    'Set shell = CreateObject("WScript.Shell")',
    'shell.Run "wscript.exe //B //Nologo " & Chr(34) & "' +
      hiddenLauncher.replaceAll('"', '""') + '" & Chr(34), 0, False',
    '',
  ].join('\r\n');
  return Buffer.from('\uFEFF' + script, 'utf16le');
}

async function createShortcut(file, launcher, appExe, rootDir) {
  // Pass paths as environment variables so PowerShell treats them as data.
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$shell = New-Object -ComObject WScript.Shell',
    '$link = $shell.CreateShortcut($env:AGY_INSTALL_SHORTCUT)',
    '$link.TargetPath = $env:AGY_INSTALL_LAUNCHER',
    '$link.IconLocation = $env:AGY_INSTALL_ICON',
    '$link.WorkingDirectory = $env:AGY_INSTALL_ROOT',
    '$link.Save()',
  ].join('; ');
  await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    env: {
      ...process.env,
      AGY_INSTALL_SHORTCUT: file,
      AGY_INSTALL_LAUNCHER: launcher,
      AGY_INSTALL_ICON: appExe + ',0',
      AGY_INSTALL_ROOT: rootDir,
    },
  });
}

export async function gatewayHealthy(url, timeout = 750) {
  try {
    const response = await fetch(url + '/healthz', { signal: AbortSignal.timeout(timeout) });
    return response.ok && (await response.json()).ok === true;
  } catch {
    return false;
  }
}

async function ensureGatewayStarted(hiddenLauncher, port) {
  const url = 'http://127.0.0.1:' + port;
  if (await gatewayHealthy(url)) {
    console.log('Gateway is already running at ' + url);
    return;
  }
  const child = spawn('wscript.exe', ['//B', '//Nologo', hiddenLauncher], {
    detached: true, stdio: 'ignore', windowsHide: true,
  });
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  child.unref();
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await gatewayHealthy(url, Math.min(750, Math.max(1, deadline - Date.now())))) {
      console.log('Gateway is running at ' + url);
      return;
    }
    await delay(Math.min(200, Math.max(0, deadline - Date.now())));
  }
  throw new Error('Gateway did not respond within 5 seconds at ' + url + '. Check gateway.log.');
}

export async function stopGateway({ port } = {}) {
  port ??= (await loadConfig()).port;
  const url = 'http://127.0.0.1:' + port;
  const response = await fetch(url + '/__shutdown', {
    method: 'POST', signal: AbortSignal.timeout(1500),
  }).catch(error => {
    if (error.cause?.code !== 'ECONNREFUSED') throw new Error('Unable to reach gateway at ' + url);
    return null;
  });
  if (!response) {
    console.log('Gateway was already not running at ' + url);
    return;
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.ok !== true || result.stopping !== true) {
    throw new Error('Gateway did not accept shutdown at ' + url + ' (HTTP ' + response.status + ')');
  }
  console.log('Gateway stopped at ' + url + '. Active requests can finish.');
}

export async function installAll({ rootDir = repoRoot, dryRun = false, cfg } = {}) {
  cfg ??= await loadConfig();
  rootDir = resolve(rootDir);
  const targets = detectInstallTargets();
  printInstallTargets(targets);
  const plan = message => console.log((dryRun ? 'Would ' : '') + message);
  const hiddenLauncher = join(rootDir, 'windows', 'gateway-hidden.vbs');
  if (targets.startupDir) {
    const file = join(targets.startupDir, startupName);
    plan('install Startup entry: ' + file + ' -> ' + hiddenLauncher);
    if (!dryRun) await writeFile(file, startupScript(hiddenLauncher));
  } else {
    console.log('Startup folder not found. Automatic launch at sign-in is unavailable.');
  }

  if (targets.ideSettingsPath) {
    plan('sync IDE settings: ' + targets.ideSettingsPath);
    const changes = await syncIdeSettings({ dryRun });
    for (const change of changes) console.log('  ' + change);
  }

  if (targets.appExe) {
    const launcher = join(rootDir, 'windows', 'launch-antigravity.cmd');
    if (targets.desktopDir) {
      const file = join(targets.desktopDir, shortcutName);
      plan('create Desktop shortcut: ' + file + ' -> ' + launcher + ' (icon: ' + targets.appExe + ')');
      if (!dryRun) await createShortcut(file, launcher, targets.appExe, rootDir);
    } else {
      console.log('Desktop folder not found. Shortcut setup skipped.');
    }
    const scrubber = join(rootDir, 'windows', 'scrub-env.ps1');
    if (fs.existsSync(scrubber)) {
      const literal = "'" + scrubber.replaceAll("'", "''") + "'";
      const snippet = 'if (Test-Path -LiteralPath ' + literal + ') { & ' + literal + ' }';
      for (const file of targets.psProfiles) {
        plan('update PowerShell profile: ' + file + ' (run ' + scrubber + ')');
        if (!dryRun) await editProfile(file, content => upsertProfileMarker(content, snippet));
      }
    }
  }

  plan('start gateway on port ' + cfg.port + ' if needed and wait up to 5 seconds for health');
  if (!dryRun) await ensureGatewayStarted(hiddenLauncher, cfg.port);
}

export async function uninstallAll({ dryRun = false, cfg } = {}) {
  cfg ??= await loadConfig();
  const targets = detectInstallTargets();
  printInstallTargets(targets);
  const plan = message => console.log((dryRun ? 'Would ' : '') + message);
  let shutdownError;
  if (dryRun) {
    plan('stop gateway on port ' + cfg.port + ' if running');
  } else {
    await stopGateway({ port: cfg.port }).catch(error => { shutdownError = error; });
  }

  async function removeEntry(folder, name) {
    if (!folder) return;
    const file = join(folder, name);
    if (!fs.existsSync(file)) return;
    plan('remove: ' + file);
    if (!dryRun) await unlink(file).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
  }

  await removeEntry(targets.startupDir, startupName);
  if (targets.ideSettingsPath) {
    plan('remove gateway settings from: ' + targets.ideSettingsPath);
    const changes = await syncIdeSettings({ remove: true, dryRun });
    for (const change of changes) console.log('  ' + change);
  }
  await removeEntry(targets.desktopDir, shortcutName);
  for (const file of targets.psProfiles) {
    if (!fs.existsSync(file)) continue;
    plan('remove gateway profile block if present: ' + file);
    if (!dryRun) await editProfile(file, removeProfileMarker);
  }
  if (shutdownError) throw shutdownError;
}
