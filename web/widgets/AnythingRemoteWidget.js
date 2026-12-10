// Anything Media Player - iOS home-screen widget for the Scriptable app (https://scriptable.app).
// 1. Install Scriptable, create a new script, paste this file in.
// 2. Set SERVER below to your media PC's address (shown on the TV under Dashboard settings).
// 3. Add a Scriptable widget (medium size works best) and choose this script.
// Tapping a button opens the Remote Dashboard with that shortcut, which sends it to the TV.
const SERVER = args.widgetParameter || "http://192.168.1.100:8484";

async function load() {
  try {
    const r = new Request(SERVER + "/api/state");
    r.timeoutInterval = 5;
    return await r.loadJSON();
  } catch (e) { return null; }
}

function hex(c) { return new Color(c || "#2bb59a"); }

async function build() {
  const s = await load();
  const w = new ListWidget();
  w.backgroundColor = new Color("#0b0f10");
  w.setPadding(12, 12, 12, 12);
  const title = w.addText(s ? s.settings.device_name : "Media PC offline");
  title.font = Font.semiboldSystemFont(13);
  title.textColor = new Color("#eef3f2");
  w.addSpacer(8);
  const shortcuts = s ? s.shortcuts.slice(0, config.widgetFamily === "small" ? 4 : 6) : [];
  const perRow = config.widgetFamily === "small" ? 2 : 3;
  for (let i = 0; i < shortcuts.length; i += perRow) {
    const row = w.addStack();
    row.spacing = 8;
    for (const sc of shortcuts.slice(i, i + perRow)) {
      const b = row.addStack();
      b.size = new Size(config.widgetFamily === "small" ? 62 : 92, 38);
      b.cornerRadius = 12;
      b.backgroundColor = hex(sc.color);
      b.centerAlignContent();
      b.url = `${SERVER}/remote?do=${sc.action}:${encodeURIComponent(sc.target)}`;
      const t = b.addText(sc.label);
      t.font = Font.semiboldSystemFont(12);
      t.textColor = Color.white();
      t.lineLimit = 1;
    }
    w.addSpacer(8);
  }
  w.url = SERVER + "/remote";
  return w;
}

const widget = await build();
if (config.runsInWidget) Script.setWidget(widget); else await widget.presentMedium();
Script.complete();
