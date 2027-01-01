# About ISAC: the picture for Claude

Read this first. It tells you what ISAC is, why he works the way he does, and what state he's in. Then read `CLAUDE.md` for how to connect him, and `HUD-GUIDE.md` for the on-stream design.

## In one paragraph
ISAC is a hands-free voice commander for the streamer's Twitch stream. The streamer says "Hey Isaac, start a poll, left or right" while he's playing. Whisper turns that into text on his PC, Claude works out what he wants, and ISAC does it on Twitch, in OBS or through the tools the streamer already has. One short line in chat confirms it. The look is tactical and orange, and the design is original.

"The streamer" in these files is the person whose PC this is. Ask their name if you don't know it.

The streamer uses the normal Claude desktop app, so you're probably in its Code tab. He isn't a Claude Code user, so give him plain steps and buttons to press, and run any commands yourself. ISAC also has his own copy of Claude Code installed in the background. The streamer never needs to open it.

## What happens when he speaks
1. **He says "Hey Isaac" and a request.** Whisper only reads moments when someone's talking. Anything without the wake phrase is dropped.
2. **ISAC waits about a second** after he stops, in case he's only pausing.
3. **Misheard words are fixed**, such as "pole" for "poll".
4. **Claude (Haiku) picks the actions**, running through Claude Code on the streamer's own plan. It gets the request, his commands and links, his OBS scenes, recent chatters' names and recent events.
5. **ISAC runs them** and posts one short line in chat. If something fails, chat sees nothing and the reason goes in the control panel's log.

## Decisions already made
The streamer can change any of these, but don't undo them by accident.

- **He's silent.** No voice, no sounds, no small talk. He's a commander.
- **Only the streamer gives orders.** Viewers and mods can never reach Claude. They can only use chat triggers the streamer sets up, which run without Claude.
- **He acts straight away.** There's no confirm step unless the streamer turns on "Ask first" for an action.
- **The bot account does the work.** The streamer's main account is optional, and only for what Twitch keeps for the channel owner: polls, predictions, title, category, ads and raids.
- **No API bill.** He runs on the streamer's Claude plan and refuses to use a paid API login.
- **Nothing on stream until he asks.** ISAC has one overlay of his own for timers, counters, messages and pictures, added to OBS by the streamer. It's the only thing on screen he can draw on. Separately, you build one waveform bar into the streamer's HUD, in his style.
- **He connects to what the streamer already has.** That includes the wheel: viewers type `!spin`, it lands on something like the full screen cam, and the scene switches. ISAC just types `!spin`.

## What he can do today
| Area | Actions |
|---|---|
| Chat | Post, announce, pin and unpin his own message, shoutouts, slow, emote-only, subscriber-only and follower-only modes |
| Stream | Start and end polls, start predictions and pay them out, clips, title, category, ads, raids |
| Moderation | Time out, ban, undo. Only people who've been in chat, so a misheard name can't hit a stranger |
| OBS | Switch scene, show or hide a source, mute audio, press a hotkey, save a replay |
| The streamer's setup | Run any existing chat command, call his local tools, send events to his HUD |

`http://localhost:4747/api/check?actions` lists every action with its inputs. Several can be chained into one custom command.

## What to suggest to him
Start with things he'd otherwise tab out of his game for:
- "Spin the wheel", "full screen cam", "back to the game"
- "Start a poll, left or right" and "run a prediction, will we beat the boss"
- "Clip that" and "pin the giveaway rules for ten minutes"
- One combined command, such as "boss time": switch scene, tell chat, open a prediction
- The wheel telling ISAC where it landed, so a follow-up like "undo that" makes sense

Three or four that work every time beat twenty he won't remember.

## The design idea for his HUD
Whenever ISAC's active, a waveform bar runs across the HUD or the top of the chat window, whichever is cleanest. It appears at "Hey Isaac", jumps with the streamer's words, keeps moving while ISAC works, then fades. `reference/waveform-bar-positions.png` shows both spots on a blank stream. Tell him it's a starting point with choices, then look at his real HUD before recommending one.

## What's tested, and what isn't
**Tested:** installing and opening on Windows, saving settings and logins, the speech engine on a processor, commands, links, HUD signals and the example bar. Claude, Twitch and OBS were stand-ins.

**Not yet run for real. Expect to help with these on day one:**
- Real Twitch sign-ins and actions on a real channel
- Real OBS, and the bar inside the streamer's HUD
- The speech engine on his graphics card, and how fast it feels
- Claude's real choices for his wording
- His actual voice and mic, with game audio around

Do the first run off stream, with practice mode on.

## If something goes wrong
Ask him to press **Copy report** in Settings and paste it to you. Most problems show up there.

| What you see | Look at |
|---|---|
| "ISAC isn't signed in to Claude" | Settings, Claude. It should show his Claude plan, not an API account |
| Voice is slow, or on the processor | Update the NVIDIA driver, then restart ISAC |
| He doesn't hear the streamer | Settings, Voice. With two PCs, the mic has to reach the one ISAC's on |
| Heard wrong | The Live log shows what it sounded like. Add it to `mishears` |
| Heard right, did the wrong thing | Make that command's `description` clearer, using the streamer's own words |
| `!spin` appears in chat but the wheel ignores it | His wheel may ignore bots. See "Two accounts" in `CLAUDE.md` |
| Twitch says the redirect doesn't match | The app's address must be exactly `http://localhost:4747/` |

If it's a bug in ISAC himself, don't patch the installed app. Help him send a clear description to whoever set ISAC up, so the fix can arrive as an update.
