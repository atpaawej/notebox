import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  disableAutostart,
  enableAutostart,
  getAutostartStatus,
  hasPromptedAutostart,
  markAutostartPrompted,
} from "./autostart.js";

const tempDirs: string[] = [];

function makeTempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notebox-autostart-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("autostart", () => {
  it("enables, reports status, and disables Linux XDG desktop autostart", () => {
    const homeDir = makeTempHome();
    const origXdg = process.env.XDG_CONFIG_HOME;
    process.env.XDG_CONFIG_HOME = path.join(homeDir, ".config");

    try {
      const opts = {
        platform: "linux" as const,
        homeDir,
        execPath: "/usr/bin/node",
        cliEntry: "/opt/notebox/dist/cli.js",
        port: 4545,
        vaultDir: "/tmp/my vault",
      };

      expect(getAutostartStatus(opts).enabled).toBe(false);

      const enabled = enableAutostart(opts);
      expect(enabled.enabled).toBe(true);
      expect(enabled.filePath).toBe(path.join(homeDir, ".config", "autostart", "notebox.desktop"));

      const content = fs.readFileSync(enabled.filePath, "utf8");
      expect(content).toContain("Name=Notebox");
      expect(content).toContain("--no-open --tray --port 4545");
      expect(content).toContain('"/tmp/my vault"');
      expect(getAutostartStatus(opts).enabled).toBe(true);

      const disabled = disableAutostart(opts);
      expect(disabled.enabled).toBe(false);
      expect(fs.existsSync(enabled.filePath)).toBe(false);
    } finally {
      if (origXdg === undefined) {
        delete process.env.XDG_CONFIG_HOME;
      } else {
        process.env.XDG_CONFIG_HOME = origXdg;
      }
    }
  });

  it("writes macOS LaunchAgent plist and invokes launchctl load/unload", () => {
    const homeDir = makeTempHome();
    const calls: Array<{ cmd: string; args: string[] }> = [];
    const opts = {
      platform: "darwin" as const,
      homeDir,
      execPath: "/usr/local/bin/node",
      cliEntry: "/usr/local/lib/notebox/dist/cli.js",
      runSystemCommand: (cmd: string, args: string[]) => {
        calls.push({ cmd, args });
      },
    };

    const enabled = enableAutostart(opts);
    expect(enabled.enabled).toBe(true);
    expect(enabled.filePath).toBe(
      path.join(homeDir, "Library", "LaunchAgents", "com.notebox.app.plist"),
    );

    const plist = fs.readFileSync(enabled.filePath, "utf8");
    expect(plist).toContain("<string>com.notebox.app</string>");
    expect(plist).toContain("<string>--tray</string>");
    expect(calls).toContainEqual({
      cmd: "launchctl",
      args: ["load", "-w", enabled.filePath],
    });

    disableAutostart(opts);
    expect(calls).toContainEqual({
      cmd: "launchctl",
      args: ["unload", enabled.filePath],
    });
    expect(fs.existsSync(enabled.filePath)).toBe(false);
  });

  it("writes Windows silent VBS launcher in Startup folder", () => {
    const homeDir = makeTempHome();
    const appDataDir = path.join(homeDir, "AppData", "Roaming");
    const opts = {
      platform: "win32" as const,
      homeDir,
      appDataDir,
      execPath: "C:\\Program Files\\nodejs\\node.exe",
      cliEntry: "C:\\Users\\test\\notebox\\dist\\cli.js",
    };

    const enabled = enableAutostart(opts);
    expect(enabled.enabled).toBe(true);
    expect(enabled.filePath).toBe(
      path.join(
        appDataDir,
        "Microsoft",
        "Windows",
        "Start Menu",
        "Programs",
        "Startup",
        "notebox.vbs",
      ),
    );

    const vbs = fs.readFileSync(enabled.filePath, "utf8");
    expect(vbs).toContain('CreateObject("WScript.Shell")');
    expect(vbs).toContain("--no-open --tray");
    expect(vbs).toContain(", 0, False");
  });

  it("tracks first-run autostart prompt preference inside vault .meta", () => {
    const vaultDir = makeTempHome();
    expect(hasPromptedAutostart(vaultDir)).toBe(false);
    markAutostartPrompted(vaultDir);
    expect(hasPromptedAutostart(vaultDir)).toBe(true);
  });
});
