import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type AutostartOptions = {
  port?: number;
  vaultDir?: string;
  platform?: NodeJS.Platform;
  homeDir?: string;
  appDataDir?: string;
  execPath?: string;
  cliEntry?: string;
  runSystemCommand?: (cmd: string, args: string[]) => void;
};

export type AutostartSpec = {
  platform: NodeJS.Platform;
  filePath: string;
  content: string;
};

export type AutostartStatus = {
  enabled: boolean;
  platform: NodeJS.Platform;
  filePath: string;
};

function defaultRunSystemCommand(cmd: string, args: string[]): void {
  execFileSync(cmd, args, { stdio: "ignore" });
}

function escapeDesktopArg(arg: string): string {
  if (/^[a-zA-Z0-9_./:-]+$/.test(arg)) {
    return arg;
  }
  return `"${arg.replace(/["\\$`]/g, "\\$&")}"`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeVbsArg(arg: string): string {
  const quoted = /^[a-zA-Z0-9_./:\\-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`;
  return quoted.replace(/"/g, '""');
}

function buildLaunchArgs(opts: AutostartOptions): string[] {
  const cliEntry = opts.cliEntry ?? process.argv[1] ?? path.resolve(import.meta.dirname, "cli.js");
  const args = [cliEntry, "open", "--no-open", "--tray"];
  if (opts.port !== undefined && opts.port !== 4242) {
    args.push("--port", String(opts.port));
  }
  if (opts.vaultDir) {
    args.push("--dir", opts.vaultDir);
  }
  return args;
}

export function getAutostartSpec(opts: AutostartOptions = {}): AutostartSpec {
  const platform = opts.platform ?? process.platform;
  const homeDir = opts.homeDir ?? os.homedir();
  const execPath = opts.execPath ?? process.execPath;
  const launchArgs = buildLaunchArgs(opts);

  if (platform === "darwin") {
    const filePath = path.join(homeDir, "Library", "LaunchAgents", "com.notebox.app.plist");
    const programArgs = [execPath, ...launchArgs]
      .map((arg) => `      <string>${escapeXml(arg)}</string>`)
      .join("\n");
    const content = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      "  <dict>",
      "    <key>Label</key>",
      "    <string>com.notebox.app</string>",
      "    <key>ProgramArguments</key>",
      "    <array>",
      programArgs,
      "    </array>",
      "    <key>RunAtLoad</key>",
      "    <true/>",
      "    <key>KeepAlive</key>",
      "    <dict>",
      "      <key>SuccessfulExit</key>",
      "      <false/>",
      "    </dict>",
      "  </dict>",
      "</plist>",
      "",
    ].join("\n");
    return { platform, filePath, content };
  }

  if (platform === "win32") {
    const appDataDir =
      opts.appDataDir ?? process.env.APPDATA ?? path.join(homeDir, "AppData", "Roaming");
    const filePath = path.join(
      appDataDir,
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
      "Startup",
      "notebox.vbs",
    );
    const cmdParts = [execPath, ...launchArgs].map(escapeVbsArg).join(" ");
    const content = [
      'Set WshShell = CreateObject("WScript.Shell")',
      `WshShell.Run "${cmdParts}", 0, False`,
      "",
    ].join("\r\n");
    return { platform, filePath, content };
  }

  const xdgConfigHome = process.env.XDG_CONFIG_HOME || path.join(homeDir, ".config");
  const filePath = path.join(xdgConfigHome, "autostart", "notebox.desktop");
  const execLine = [execPath, ...launchArgs].map(escapeDesktopArg).join(" ");
  const content = [
    "[Desktop Entry]",
    "Type=Application",
    "Version=1.0",
    "Name=Notebox",
    "Comment=Local-first Apple Notes background service",
    `Exec=${execLine}`,
    "Terminal=false",
    "Categories=Utility;Office;",
    "X-GNOME-Autostart-enabled=true",
    "",
  ].join("\n");
  return { platform, filePath, content };
}

export function getAutostartStatus(opts: AutostartOptions = {}): AutostartStatus {
  const spec = getAutostartSpec(opts);
  return {
    enabled: fs.existsSync(spec.filePath),
    platform: spec.platform,
    filePath: spec.filePath,
  };
}

export function enableAutostart(opts: AutostartOptions = {}): AutostartStatus {
  const spec = getAutostartSpec(opts);
  fs.mkdirSync(path.dirname(spec.filePath), { recursive: true });
  fs.writeFileSync(spec.filePath, spec.content, "utf8");

  if (spec.platform === "darwin") {
    const run = opts.runSystemCommand ?? defaultRunSystemCommand;
    try {
      run("launchctl", ["unload", spec.filePath]);
    } catch {
      // ignore if not previously loaded
    }
    try {
      run("launchctl", ["load", "-w", spec.filePath]);
    } catch {
      // best-effort when running headless or in tests
    }
  }

  return {
    enabled: true,
    platform: spec.platform,
    filePath: spec.filePath,
  };
}

export function disableAutostart(opts: AutostartOptions = {}): AutostartStatus {
  const spec = getAutostartSpec(opts);

  if (spec.platform === "darwin" && fs.existsSync(spec.filePath)) {
    const run = opts.runSystemCommand ?? defaultRunSystemCommand;
    try {
      run("launchctl", ["unload", spec.filePath]);
    } catch {
      // ignore if not loaded
    }
  }

  fs.rmSync(spec.filePath, { force: true });

  return {
    enabled: false,
    platform: spec.platform,
    filePath: spec.filePath,
  };
}

function getCliPrefsPath(vaultDir: string): string {
  return path.join(vaultDir, ".meta", "cli-prefs.json");
}

export function hasPromptedAutostart(vaultDir: string): boolean {
  const prefsPath = getCliPrefsPath(vaultDir);
  if (!fs.existsSync(prefsPath)) {
    return false;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(prefsPath, "utf8")) as {
      autostartPrompted?: boolean;
    };
    return parsed.autostartPrompted === true;
  } catch {
    return false;
  }
}

export function markAutostartPrompted(vaultDir: string): void {
  const prefsPath = getCliPrefsPath(vaultDir);
  fs.mkdirSync(path.dirname(prefsPath), { recursive: true });
  let existing: Record<string, unknown> = {};
  if (fs.existsSync(prefsPath)) {
    try {
      existing = JSON.parse(fs.readFileSync(prefsPath, "utf8")) as Record<string, unknown>;
    } catch {
      existing = {};
    }
  }
  existing.autostartPrompted = true;
  fs.writeFileSync(prefsPath, JSON.stringify(existing, null, 2), "utf8");
}

export function spawnDetachedTray(opts: AutostartOptions = {}): void {
  const execPath = opts.execPath ?? process.execPath;
  const launchArgs = buildLaunchArgs(opts);
  const child = spawn(execPath, launchArgs, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
}
