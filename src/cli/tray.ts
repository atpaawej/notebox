import { deflateSync } from "node:zlib";
import type { ClickEvent, MenuItem } from "systray2";
import { disableAutostart, enableAutostart, getAutostartStatus } from "./autostart.js";

export type TrayHandle = {
  close: () => Promise<void>;
};

export type StartTrayOptions = {
  url: string;
  port: number;
  vaultDir: string;
  onOpen: (url: string) => void;
  onQuit: () => void;
  stderr?: (text: string) => void;
};

function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBytes, data, crcBuf]);
}

function buildTrayPng(): Buffer {
  const size = 16;
  const rows: Buffer[] = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    row[0] = 0; // filter: None
    for (let x = 0; x < size; x++) {
      const offset = 1 + x * 4;
      const inRoundedBox =
        x >= 1 && x <= 14 && y >= 1 && y <= 14 && !((x === 1 || x === 14) && (y === 1 || y === 14));
      if (!inRoundedBox) {
        continue;
      }
      const isTopBar = y <= 4;
      const isLine = (y === 7 || y === 10) && x >= 4 && x <= 11;
      if (isTopBar) {
        // System Blue header (#0A84FF)
        row[offset] = 0x0a;
        row[offset + 1] = 0x84;
        row[offset + 2] = 0xff;
        row[offset + 3] = 0xff;
      } else if (isLine) {
        row[offset] = 0xe5;
        row[offset + 1] = 0xe5;
        row[offset + 2] = 0xea;
        row[offset + 3] = 0xff;
      } else {
        // Dark surface (#1C1C1E)
        row[offset] = 0x1c;
        row[offset + 1] = 0x1c;
        row[offset + 2] = 0x1e;
        row[offset + 3] = 0xff;
      }
    }
    rows.push(row);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = deflateSync(Buffer.concat(rows));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", idat),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function wrapPngAsIco(png: Buffer): Buffer {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: ICO
  header.writeUInt16LE(1, 4); // count: 1
  header[6] = 16; // width
  header[7] = 16; // height
  header[8] = 0; // colors
  header[9] = 0; // reserved
  header.writeUInt16LE(1, 10); // planes
  header.writeUInt16LE(32, 12); // bpp
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(22, 18); // offset
  return Buffer.concat([header, png]);
}

function getTrayIconBase64(): string {
  const png = buildTrayPng();
  if (process.platform === "win32") {
    return wrapPngAsIco(png).toString("base64");
  }
  return png.toString("base64");
}

export async function startTray(options: StartTrayOptions): Promise<TrayHandle | null> {
  const stderr = options.stderr ?? ((text: string) => process.stderr.write(`${text}\n`));

  try {
    const mod = await import("systray2");
    const SysTray = mod.default;
    const autostartInitial = getAutostartStatus({
      port: options.port,
      vaultDir: options.vaultDir,
    });

    const openItem: MenuItem = {
      title: "Open Notebox",
      tooltip: `Open ${options.url}`,
      enabled: true,
    };
    const newNoteItem: MenuItem = {
      title: "New Note",
      tooltip: "Create and open a new note",
      enabled: true,
    };
    const autostartItem: MenuItem = {
      title: "Launch at Login",
      tooltip: "Start Notebox automatically when you sign in",
      checked: autostartInitial.enabled,
      enabled: true,
    };
    const quitItem: MenuItem = {
      title: "Quit Notebox",
      tooltip: "Stop the Notebox background service",
      enabled: true,
    };

    const items: MenuItem[] = [
      openItem,
      newNoteItem,
      SysTray.separator,
      autostartItem,
      SysTray.separator,
      quitItem,
    ];

    const tray = new SysTray({
      menu: {
        icon: getTrayIconBase64(),
        title: process.platform === "darwin" ? "" : "Notebox",
        tooltip: `Notebox (${options.vaultDir})`,
        isTemplateIcon: false,
        items,
      },
      debug: false,
      copyDir: false,
    });

    tray.onError((err: Error) => {
      stderr(`Notebox tray warning: ${err.message}`);
    });

    void tray.ready().then(() => {
      void tray.onClick((action: ClickEvent) => {
        if (action.seq_id === 0) {
          options.onOpen(options.url);
        } else if (action.seq_id === 1) {
          options.onOpen(`${options.url}/?new=1`);
        } else if (action.seq_id === 3) {
          const current = getAutostartStatus({
            port: options.port,
            vaultDir: options.vaultDir,
          });
          const next = current.enabled
            ? disableAutostart({ port: options.port, vaultDir: options.vaultDir })
            : enableAutostart({ port: options.port, vaultDir: options.vaultDir });
          void tray.sendAction({
            type: "update-item",
            seq_id: 3,
            item: {
              ...autostartItem,
              checked: next.enabled,
            },
          });
        } else if (action.seq_id === 5) {
          options.onQuit();
        }
      });
    });

    return {
      close: async () => {
        if (!tray.killed) {
          await tray.kill(false);
        }
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    stderr(`Notebox tray unavailable (${message}); continuing as background HTTP server.`);
    return null;
  }
}
