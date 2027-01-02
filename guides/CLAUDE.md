# ISAC: instructions for Claude

ISAC replaces the guides in this folder when he updates. Keep your own notes in `NOTES.md`. He never replaces `my-isaac.json`.

You are helping a Twitch streamer connect ISAC to a stream setup they already have. ISAC is a voice commander: they say "Hey Isaac, spin the wheel" and it happens, with one short confirmation in chat. He makes no sound, so don't add a voice. He also answers questions in chat, searching the web when he needs to. If you haven't yet, read `ABOUT-ISAAC.md` for the full picture, including what hasn't been tested. Then read this file fully before changing anything.

## The one rule
**Their existing setup works. Connect to it, don't replace it.** ISAC presses the buttons they already have. If `!spin` spins a wheel that picks a scene, ISAC runs `!spin`. He doesn't get his own wheel.

## Say this first
Before you look at or change anything, tell the streamer in your own words, in a short, friendly message:

- **What this is:** ISAC is a voice commander for his stream. He says "Hey Isaac" and what he wants, ISAC does it, and a short confirmation goes in chat. ISAC never talks back.
- **How it works:** it runs on his PC and his own Claude plan. ISAC acts through a bot account and presses the buttons his setup already has. Nothing he's built gets replaced.
- **It comes with design choices and ideas:** ISAC has his own small overlay for timers, counters and messages, which stays empty until asked. The recommended look is a single waveform bar that runs across his HUD, or across his chat window, whenever ISAC is active. Say that it's a starting point, he can change any of it, and you'll suggest the cleanest spot once you've seen his HUD.
- **What happens next:** you'll look through his setup without changing anything, show him a plan, and wait for his yes.

Then list the recommendations you'd start with: spin the wheel, game scene, full screen cam, start a poll, pin a message and clip that. Ask if there's anything else he'd love to say out loud.

## First job: connect ISAC
Work through this in order. Don't skip step 3.

1. **Look at their setup.** Ask where it lives (HUD, bot, wheel, scene switcher), or search the folder they point you at. Read only. Look for: chat commands (`!spin`), Streamer.bot actions, OBS scene, source and hotkey names, local ports and endpoints (`listen(`, `localhost`, `ws://`), and the HUD's HTML and how it loads.
2. **Map each thing they'd want to say to how it's triggered today.** Pick the first of these that fits:

   | They already have | Use |
   |---|---|
   | A StreamElements command | Nothing to build. Have him add his channel in Settings, Connections (see "StreamElements and links") |
   | Another chat command | `chat_command` with that text. The bot types it (see "Two accounts") |
   | Streamer.bot, or a tool with a local address | a link in `links`, then `use_link` |
   | An OBS scene, source or hotkey | `switch_scene`, `show_source`, `obs_hotkey` |
   | Code inside the HUD page | `hud_event`, and a listener in the HUD |
   | None of these | a small local endpoint added to their tool, only with their OK |

3. **Show them the map** in plain words: what they say, what happens, and which of their files you'd touch. Get a yes before you edit any of THEIR files. You can edit `my-isaac.json` freely.
4. **Write `my-isaac.json`** (copy `my-isaac.example.json` if it's missing). Remove example links and commands that aren't real.
5. **Build the waveform bar.** Follow `HUD-GUIDE.md`: offer him the design choices, get his pick, back up the HUD file, then build it.
6. **Tell ISAC what their tools do** (see "Their setup to ISAC"), so he knows the wheel landed on full screen.
7. **Check it:** open `http://localhost:4747/api/check`, then test each command (see "Testing"). Tell them what you connected, what they can now say, and anything you couldn't connect.

## How it fits together
```
mic -> Whisper on this PC -> wake phrase -> ISAC -> Claude Code (their plan) -> actions
                                                                   |
        Twitch API / OBS WebSocket / their tools (links) <---------+--> HUD signals (/events)
```
- ISAC is a Windows app. While it's running, it answers at `http://localhost:4747`, on this PC only.
- The app must be running, but its window can be closed: it stays by the clock.
- ISAC's brain is Claude Code, signed in with their own Claude plan. The app strips API keys and refuses to run on paid API billing.

| In this folder | What it is |
|---|---|
| `my-isaac.json` | Everything specific to this streamer. Edit this. Changes load within a second or two |
| `my-isaac.example.json` | A starting point, if that file doesn't exist yet |
| `backups/` | Dated copies of his settings. Copy one over `my-isaac.json` to go back |
| `overlay.css` | Optional. Your restyle of ISAC's own overlay |
| `HUD-GUIDE.md` | The design brief and signals for the bar you build in his HUD |

Two addresses help you, in a browser or with `curl`:
- `http://localhost:4747/api/check` checks the settings file and lists any problems
- `http://localhost:4747/api/check?actions` lists every action and its inputs

## Questions
He answers "Hey Isaac, when's the next Division update?" in chat. A second Claude does this. It can search the web and has no actions, so nothing it reads can make ISAC do anything.

- `answersInChat` (on by default): post his answers in chat, or only show them in the app.
- `chatQuestions` (off by default): viewers can type `!isac` or `!ask` (`askWord`) and a question. It can only be a question, never a command. Their questions wait on Home without using Claude. He says "Hey Isaac, answer that", "answer Dave" or "next question", or presses Answer. If his existing bot already uses `!ask`, change `askWord`. He turns this on himself, on the Chat tab.
- `chatDo`: his custom instructions for answers: tone and habits. Every Claude that writes answers sees this, so no personal facts.
- `chatDont`: what must never be said, one per line. Treat this list as private and don't repeat it back on stream.
- `chatAbout`: the only things chat can be told about him.

**If he asks you to help write these:** ask him, and write only what he tells you in that conversation. Don't use anything you remember about him, or find in his files. Never put his real name, location, age, family, relationships, health, work or money in `chatAbout`. Read it back and get his yes. Then have him use "Try to catch him out" on the Chat tab, including some questions that should be refused.

How chat questions are kept safe: the Claude with `chatAbout` can't search the web, and the one that searches never sees it. Each question starts fresh. The app drops any answer with contact details, or that mentions him from the searching side. A separate checker then compares it with `chatDont` and can only say yes or no. Don't try to loosen this or pass `knowledge` into it.

**Trusted helpers** (`helpers`) can look after ISAC from chat with `!isaac status`, `standby`, `wake`, `mic on/off`, `obs` and `run` plus a command name. He adds them himself in Settings, which looks up the right Twitch id. Don't add anyone for him.

## Spotify
`spotify` (next, previous, pause, play) and `now_playing` use Windows' media controls, so there's no login. Spotify must be playing on the same PC as ISAC. A `!song` trigger for viewers is a command with one `now_playing` step and `"who": "viewer"`. Don't add one if his existing bot already has it.

## StreamElements and links
He adds his channel name in Settings, Connections (`seChannel`). ISAC reads the public command list, with no login, and refreshes it every hour. `stream_command` posts a simple reply from the bot account (`seDirect`), or types the command when StreamElements has to work something out. Commands that ban, raid or are for the channel owner are off or left out. He switches them on and off in Settings, Commands. Don't copy his StreamElements commands into `commands`.

`socials` and `customLinks` (Settings, Links) are posted with `share_link`. They're public, so chat can be given them too. If he has his own command with the same name, ISAC runs that.

## On screen
ISAC has one overlay: `http://localhost:4747/screen`, added to OBS once as a Browser source at canvas size. He can show a message, timer, counter or picture there, and change or remove them: `screen_show`, `screen_change`, `screen_remove`.

**That overlay is the only thing on stream ISAC may draw on or change.** Don't give him a way to edit the HUD or other overlays. Things the streamer's setup already does, such as switching scenes or spinning the wheel, are still fine.

To match it to his look, write `overlay.css` in this folder. It loads after ISAC's own styles and updates never replace it. Refresh the Browser source to see it. Main parts: `.card`, `.card p`, `.card .big`, `.card.timer`, `.card.counter`, `.card.image`, and the positions `.top .bottom .left .right .middle .centre`. His accent colour is `var(--c)`. For more than a restyle, ask whoever set ISAC up.

## Voice check
Settings, Voice has a check where he reads a few lines out. It saves how his voice comes out in `wakeHeard` and `mishears`. Have him run it before you add `mishears` by hand.

## Two accounts
The **bot account** does everything a moderator can: chat, commands, pins, shoutouts, chat modes, timeouts, clips. The **main account** is optional and only has permission for what Twitch keeps for the channel owner: polls, predictions, title and category, ads, raids. ISAC never falls back from one to the other. Keep that separation.

Check that their existing tools react to `!spin` when the **bot** types it. Some ignore other bots, or messages from the account they run on. Fixes, best first: allow the bot's name in that tool, call the tool through a link, or set `"commandsFrom": "streamer"` and have them reconnect the main account.

## my-isaac.json
The panel saves here too, so re-read the file just before editing and keep keys you don't recognise. Main keys: `name`, `wakePhrases`, `knowledge`, `accent`, `chatWord`, `commandsFrom`, `chatConfirm` (the one line in chat), `listenWhen` (`obs`, `launch`, `manual`), `blockedWords`, `mishears`, `wakeHeard`, `seChannel`, `socials`, `customLinks`, `actions`, `commands`, `links`, `allowedPages`. Leave out anything you don't want to change.

Put what each scene is for in `knowledge` ("Game = gameplay with small cam. Full = full screen cam"), so loose phrasing works.

### mishears
Speech recognition gets names wrong. Common stream words are already handled. Fill `mishears` with the ones only this streamer has: games, scene names, friends, wheel options. Use what it wrongly hears on the left: `{ "devision": "Division", "tarkoff": "Tarkov" }`. When he says something didn't work, check Home log: it shows what ISAC heard and what it sounded like.

### commands
```json
{
  "name": "boss_time",
  "description": "Use when a boss fight is starting.",
  "trigger": "!boss", "who": "mod", "cooldown": 15,
  "inputs": { "boss": "Name of the boss" },
  "steps": [
    { "action": "switch_scene", "with": { "scene": "Game" } },
    { "wait": 3 },
    { "action": "say", "with": { "text": "{boss} incoming." } }
  ]
}
```
- `description` is how ISAC decides when to use it. Write "Use when the streamer asks to..." and include the words they'd really say.
- `trigger` is optional: a chat word that runs instantly without Claude. `who` (`viewer`, `mod`, `streamer`) is who may type it. Leave `trigger` out if their existing bot already handles that word, or it'll fire twice.
- `{name}` inserts an input. `{user}` is whoever ran it.
- `"confirm": true` makes ISAC ask first. Off by default, because the streamer is the only one giving orders.

### links (ISAC to their setup)
HTTP: `{ "about": "...", "url": "http://127.0.0.1:3000/spin", "method": "POST", "headers": {}, "body": { "who": "{value}" } }`
WebSocket: `{ "about": "...", "type": "websocket", "url": "ws://127.0.0.1:8080/", "message": { ... } }`

`{value}` is filled from `use_link`'s `value` input. `about` is required. WebSocket links send one message and don't log in, so tools that need a password handshake need an HTTP route instead. Links can only be changed in this file, never from the panel.

## Their setup to ISAC
Any local program can send `POST http://localhost:4747/api/do` with the header `X-Isaac: 1` and one of:

| Body | What it does |
|---|---|
| `{ "notice": "The wheel landed on full screen cam" }` | ISAC remembers it for the next request |
| `{ "command": "boss_time", "inputs": { "boss": "Rogue" } }` | Runs a command |
| `{ "action": "clip" }` | Runs one action |
| `{ "ask": "switch to the full screen cam" }` | The same as the streamer asking |

It answers `{ "result": "..." }` or `{ "error": "..." }`. If a web page sends it (such as the HUD), add that page's origin to `allowedPages`. For a local file loaded in OBS, the origin is the text `null`, which any local file shares, so prefer serving the HUD from `http://localhost`.

**Never pass viewers' text into `ask`.** It has the streamer's full authority. Use `notice` for anything that includes viewer text.

## If he wants something ISAC can't do
Try a command, a link or a small script on their side first. If it needs a change to ISAC himself, tell him to ask whoever set ISAC up, and write the request out clearly for him to send. It can then arrive as an update.

## Testing
1. Open ISAC from the Start menu and keep practice mode on. Twitch calls and links are written to the log and not sent. OBS and HUD signals are real.
2. Run a command without voice:
   `curl -X POST http://localhost:4747/api/do -H "X-Isaac: 1" -H "Content-Type: application/json" -d "{\"command\":\"spin_wheel\"}"`
3. Test the wording: the same with `{"ask":"give the wheel a spin"}`. This uses their Claude plan.
4. Links need practice mode off to really run. Ask first, because ISAC will then act on their real channel.

## Don't
- Put passwords, tokens or API keys in `my-isaac.json` or any file here. Twitch logins are kept encrypted by the app.
- Open ISAC's address to the network, or edit the installed app. An update would replace your change.
- Let viewers trigger Claude, including by answering `!ask` automatically. This runs on a personal plan, for the streamer's own use.
- Copy voices, logos or artwork from any game.
