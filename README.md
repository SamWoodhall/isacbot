# ISAC

A silent voice commander for your stream. Say "Hey Isaac, spin the wheel" and it's done, with one short confirmation in chat. He never talks back.

He runs on your own Windows PC and your own Claude plan, so there's no API key and nothing to host.

## Install
**You need:** Windows 10 or 11, OBS, a paid Claude plan, and a second Twitch account for ISAC.

1. Download **Isaac-Setup.exe** from the [latest release](https://github.com/SamWoodhall/isacbot/releases/latest) and open it. Windows will say it doesn't recognise the app, because it isn't signed with a paid certificate. Choose **More info**, then **Run anyway**.
2. ISAC opens by himself. Go to **Settings** and work from top to bottom: Claude, Twitch, the bot account, microphone and OBS. Your main account is optional, and adds polls, predictions, title changes, ads and raids.
3. Go to **Home** and type or say "start a poll, left or right". He starts in practice mode, so nothing reaches your channel.
4. Connect him to your own setup. In the Claude desktop app, click the **Code** tab, choose **Local**, then **Open folder**, and pick **Documents\Isaac**. Paste in the message from `PASTE THIS TO CLAUDE.txt`.
5. Press **Go live**.

**Had the older version in a folder?** Close its black window first. Then press **Import old setup** in Settings, Connections. ISAC looks for the old folder and shows what he finds, and you can choose a folder yourself if it isn't listed. It copies over your commands, links and settings, and only reads the old folder. You'll need to sign in to Twitch and enter the OBS password again. The speech engine carries over. After that you can delete the old folder.

## Things to say
- "Hey Isaac, pin the giveaway rules for ten minutes"
- "Hey Isaac, start a poll, left or right"
- "Hey Isaac, full screen cam"
- "Hey Isaac, clip that", or "clip that and call it worst jump ever"
- "Hey Isaac, skip this song", "pause the music", or "what song is this?"

**Spotify** needs no sign-in, but it has to be playing on the same PC as ISAC. He can skip, go back, pause, play and name the song. He can't pick a song or change the volume.

**Your StreamElements commands:** in Settings, Connections, add your channel name. He reads your public command list, so "plug the Discord" runs `!discord`. There's no sign-in, and he picks up changes by himself. You choose which ones he can use in Settings, Commands. Simple replies are posted by his own bot account. Ones StreamElements has to work out, like a count or a game, are typed as a command, so test one of those first.

**Links:** save your socials and any other link by name in Settings, Links. He posts them when you ask, or runs your own command for it if you have one.

**On screen:** in Settings, On screen, copy his overlay link into an OBS Browser source, once. Then say "put a ten minute timer on screen, back in", "put up a death counter", "add a death" or "clear the screen". It's the only thing on your stream he can draw on.

**Ask him things too.** "Hey Isaac, what's new in the latest Division update?" He searches the web if he needs to, and the answer goes in chat.

**Chat can ask** once you turn it on in the **Chat** tab. It's off until you do. Chat can only ask questions, never run commands. They type `!isac` and a question (`!ask` works too), and it waits on Home. Say "Hey Isaac, answer that", "answer Dave" or "next question", or press Answer. Chat can't make him answer by themselves, because he runs on your own Claude plan.

**Custom instructions:** in the Chat tab, write what he should do, what he must never say, and what chat's allowed to know about you. Questions about you are answered from that last box and nothing else. Use **Try to catch him out** before you turn it on. No filter is perfect, so you still choose which questions get answered.

**Trusted helpers:** add a friend's Twitch name in Settings and they can look after him from your chat with `!isaac status`, `standby`, `wake`, `mic on`, `mic off`, `obs` or `run` and a command name. They can't ban, raid, run ads, change your title or use your Claude.

Not using voice? Type `!isaac` in your own chat, or use the box on Home. Apart from those helper commands, only you can give him orders.

## Good to know
- **Closing the window** keeps him running by the clock. Right-click his icon there to quit.
- **Updates:** he checks when he opens, tells you what's new, and waits for you to press Update.
- **Your data:** settings are in `Documents\Isaac`, with dated copies in `backups`. Twitch logins are encrypted in `%APPDATA%\Isaac`. The speech engine is in `%LOCALAPPDATA%\Isaac`. Updating or uninstalling leaves all three alone, so delete those folders too if you want everything gone.
- **Cost:** he uses your normal Claude limits. If you've turned on extra usage in your Claude settings, going past them can cost money.
- **Mic:** your voice is turned into text on your PC and isn't sent anywhere. The text of a request goes to Claude, along with any chat question you choose to answer.
- **Two PCs:** install ISAC on the one with OBS. Your mic has to reach that PC.
- **Panic button:** Standby, top right.

## If something's wrong
In **Settings**, press **Copy report** and send it to whoever set ISAC up for you. It has no passwords, logins or chat in it. It also shows how quick he is and how much memory, processor and graphics card he uses. For useful numbers, press it while you're live, after about ten minutes of normal streaming.

| Problem | Try |
|---|---|
| He doesn't hear you | Settings, Voice. Then Windows Settings, Privacy, Microphone: let desktop apps use it |
| He misses his name, or mishears you | Settings, Voice: run the voice check |
| He mishears one word | Settings, Voice. Add it under Words he mishears, as: heard = meant |
| Twitch says the redirect doesn't match | The address in your Twitch app must be exactly `http://localhost:4747/` |
| Your command doesn't run when he types it | Your bot may ignore other bots. Allow his bot account there, or make him a mod |
| Nothing shows on screen | Settings, On screen says whether the overlay is open. In OBS, check the source is in the scene you're on |
| OBS won't connect | The Settings says why, under OBS |
| Stream lags while you talk | Update your NVIDIA driver, cap the game's frame rate, and run OBS as administrator |

## For whoever looks after ISAC
Change the code, raise `version` in `package.json`, write what's new in `WHATS-NEW.md`, and push to `main`. GitHub builds the installer, installs and tests it on Windows, and only then publishes it. ISAC offers it the next time he opens. Anyone who can push here can change what runs on that PC, so keep two-factor sign-in on.

`ROADMAP.md` has ideas for what's next.
