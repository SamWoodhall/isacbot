// Installs the version before this one and lets it update itself, the way it happens on his PC.
import { chromium } from "playwright-core";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs"; import path from "node:path";
const want = JSON.parse(fs.readFileSync("package.json", "utf8")).version, EXE = path.join(process.env.LOCALAPPDATA, "Programs", "isaac", "Isaac.exe");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, secs) => { for (let i = 0; i < secs; i++) { try { const v = await f(); if (v) return v; } catch { /* not yet */ } await sleep(1000); } throw new Error("Timed out: " + f); };
// Opens Settings and one of its steps. Works on the older layout too, for the update test.
const step = async (p, name) => { await p.click("#tabs >> text=/^(Set up|Settings)$/"); await sleep(300); await p.evaluate((n) => { for (const d of document.querySelectorAll("details.step")) if (d.querySelector("h3").textContent === n) d.open = true; }, name); await sleep(200); };
const quit = async () => { try { execFileSync("taskkill", ["/IM", "Isaac.exe", "/T", "/F"], { stdio: "ignore" }); } catch { /* not running */ } await sleep(2500); };
const open = async () => { spawn(EXE, ["--remote-debugging-port=9333"], { detached: true, stdio: "ignore" }).unref(); const b = await until(() => chromium.connectOverCDP("http://127.0.0.1:9333"), 60), p = await until(() => b.contexts()[0].pages()[0], 20); await p.waitForSelector("nav button"); return p; };
const version = () => execFileSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Item '${EXE}').VersionInfo.ProductVersion`], { encoding: "utf8" }).trim();
try {
  execFileSync(path.resolve("old/Isaac-Setup.exe"), ["/S"]); await sleep(3000); await quit(); console.log("installed", version());
  let p = await open(); await step(p, "Twitch app");
  await p.fill('.step:has(h3:text("Twitch app")) input', "abc123"); await p.keyboard.press("Tab"); await step(p, "OBS"); await p.fill(".step:has(#obs-why) input[type=password]", "topsecret"); await p.keyboard.press("Tab");
  // GitHub can take a few minutes to show a version that's only just been published.
  for (let i = 0; i < 16 && !(await p.locator('#update button:text-is("Update")').count()); i++) {
    if (await p.locator(".settings nav").count()) await p.click(".settings nav >> text=About"); await p.click("text=Check now"); await sleep(4000); await sleep(11000);
  } console.log("offered:", (await p.innerText("#update", { timeout: 5000 })).replace(/\n+/g, " | "));
  await p.click('#update button:text-is("Update")'); await until(() => p.isVisible("text=Restart now"), 240); console.log("downloaded");
  await p.click("text=Restart now"); await until(() => version().startsWith(want), 120); await until(async () => (await fetch("http://localhost:4747/")).ok, 90); console.log("updated and reopened by itself:", version());
  const menu = fs.readdirSync(path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs")).filter((f) => /^(isaac|isac)\.lnk$/i.test(f)); console.log("Start menu:", menu.join(", "));
  if (menu.join() !== "ISAC.lnk") throw new Error("Old shortcut left behind, or none: " + menu);
  await quit(); p = await open(); await step(p, "OBS"); await sleep(1000);
  const kept = [await p.inputValue('.step:has(h3:text("Twitch app")) input'), await p.inputValue(".step:has(#obs-why) input[type=password]")];
  if (kept[0] !== "abc123" || kept[1] !== "topsecret") throw new Error("Lost his data: " + kept);
  console.log("settings and logins kept\nAll passed"); await quit(); process.exit(0);
} catch (e) { console.log("FAIL", e.stack); await quit(); process.exit(1); }
