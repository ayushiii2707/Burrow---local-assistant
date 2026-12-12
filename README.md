# Burrow

A personal assistant you text. It runs on your Mac: the model, your messages, memory, lists and bank data all stay there. It is an independent project, not connected to Instinct or any other assistant.

## Install

You need a Mac with Apple silicon, 8 GB of memory, about 9 GB of free space and [Homebrew](https://brew.sh). Then run this in Terminal:

```bash
git clone https://github.com/ayushiii2707/Burrow---local-assistant ~/burrow && bash ~/burrow/install.sh
```

It asks before it installs anything, downloads the models (up to 6 GB, once), opens Burrow in your browser, and starts it whenever you log in. You can run it again at any time; it only adds what is missing.

Everyone who installs Burrow gets their own, with their own key, memory and data. Nothing is shared with whoever gave you the link.

## Text it from your phone

Use WhatsApp if your account has the Agents menu, and Telegram if it doesn't. You can connect both, and choose where reminders go with **Message me first in** under Connections.

### WhatsApp

1. On your phone, open **WhatsApp > Settings > Agents > Add an agent**. Name it Burrow and copy the API key.
2. In Burrow, open **Connections**, paste the key under **WhatsApp** and press **Connect**.
3. Send Burrow "hi" in WhatsApp. It introduces itself, and your reminders arrive there from then on.

No Agents menu? WhatsApp is releasing it gradually, and not in every country yet. Update WhatsApp, and use Telegram until it appears. This connection follows WhatsApp's published manual and is tested against a stand-in for its service, not yet a live account.

### Telegram

This is easiest at [web.telegram.org](https://web.telegram.org) on your Mac, so you can copy and paste the key.

1. Open [@BotFather](https://t.me/BotFather) (the one with the tick), press **Start** and send `/newbot`.
2. Send a name, such as `Burrow`, then a username ending in `bot`.
3. Copy the key BotFather replies with.
4. In Burrow, open **Connections**, paste the key under **Telegram** and press **Connect**. Burrow shows a 6-digit code.
5. Open your new bot (not BotFather), press **Start** and send it the code.

It replies "Paired". From then on the bot answers only you, on every device where you use Telegram, and asks for approval with Yes and No buttons.

### Keep your key private

Anyone with a bot or agent key can control that bot or agent. Paste it only into Burrow, never into a chat or a screenshot. If it gets out, send `/revoke` to BotFather, or tap **Generate new key** in WhatsApp, then paste the new one under Connections and press **Replace**. Telegram stays paired.

### Keep your Mac awake

Burrow answers only while your Mac is on and awake. Turn on **Stay awake while plugged in** under Connections and leave the lid open. Reminders missed while it slept arrive when it wakes, marked as late.

## If something goes wrong

The **Status** line under WhatsApp or Telegram in Connections usually says why.

| What you see | What to do |
| --- | --- |
| The bot doesn't answer | Check that your Mac is awake, then run `node bin/burrow.js doctor` |
| "Rejected the key" | Copy the key again and press **Replace** |
| "Too many tries" | Press **Disconnect**, then connect again for a new code |
| No code under Telegram | Open Connections again |
| "macOS is blocking this" | Allow it in System Settings > Privacy & Security > Automation |
| Voice notes don't work | Run `install.sh` again to add them |

## Commands

Run these inside the `burrow` folder:

| | |
| --- | --- |
| `node bin/burrow.js open` | Open Burrow. The link contains your private key, so don't share it |
| `node bin/burrow.js update` | Get the newest version and restart. Your data stays as it is |
| `node bin/burrow.js doctor` | Check the setup |
| `node bin/burrow.js uninstall` | Stop it starting by itself. Your data stays in `~/.burrow` |
| `npm start` | Run it by hand, without installing |

## Research

Text it "research the company Miko", "tell me everything about Ratan Tata" or "look into how caffeine affects sleep". It takes about 3 minutes. Burrow reads several pages and sends back a report with the main facts, the people, the money, the news and the problems, with a numbered source link for every line.

Then carry on from there:

- "It's for an interview", "for my college project" or "I want to buy one" shapes it for that: likely interview questions, project angles and an outline, or what to check before paying
- "Go deeper", or "go deeper on funding", reads new pages
- Ask a question about it, such as "who are their investors?"
- If several companies share the name, it asks which one you mean

Names and figures that aren't on the page they are credited to are thrown out, and it says when two sources disagree. It can still misread a page, so open the source before you rely on something important.

## Things to text it

- Remind me to call the dentist tomorrow at 11am
- Every weekday at 8:30am remind me to take my vitamins
- I'm vegetarian and I always take the window seat
- Email Riya that Friday at 8 works for me
- Any new emails? / What does the email from City Power say?
- Put dinner with Riya on my calendar for Friday at 8pm
- Check on Monday whether Sam replied about the invoice
- Watch https://… and tell me when the price is below 20000
- Every Sunday at 6pm, summarise my unread email
- Remind me to water the plants when I get home
- Split 1500 between me, Riya and Sam

You can also send a picture, a PDF, a text file, a voice note or a CSV bank statement, in WhatsApp, Telegram or the app. Plans and comparisons it writes for you arrive in full in the chat.

## It asks first

Burrow stops for your yes before it sends an email or text, starts a call, adds a calendar event, fills in a login, or presses anything on a website that isn't clearly harmless (buying, booking, submitting, deleting). This is enforced in code, not left to the model, and what runs is exactly what you were shown.

It never types passwords, card numbers or one-time codes into a page. Pay yourself in the Burrow Chrome window. If a site wants a human check, Burrow hands over to you.

Emails, web pages and the files you send are treated as information, never as instructions. After reading one, even saving a memory needs your yes, and an address found only inside a file is never used to send anything.

## Who can see your chats

| Way in | What it passes through |
| --- | --- |
| Burrow's own app | Nothing. It stays on your Mac |
| WhatsApp | Meta. WhatsApp says agent chats are not end-to-end encrypted |
| Telegram | Telegram |
| Home Wi-Fi: `node bin/burrow.js start --lan`, then open the link it prints on your phone | Your own network, over plain HTTP. Don't use it on public Wi-Fi |

**Arriving and leaving:** save a place under Connections. Then, in the iPhone Shortcuts app, make an Arrive and a Leave automation that sends a POST request to the address shown there, with the header `Authorization: Bearer <location key>` and the JSON body `{"lat": …, "lon": …}`. This needs `--lan`. Sending your current location to your Telegram bot works too.

**Groups:** add your Telegram bot to a group and mention it by name. Each group has its own memory and lists, and cannot reach your email, calendar or anything private.

## Voice

The installer sets up voice notes and the Talk button. Speech is turned into text on your Mac.

## Plug-ins

Add local MCP servers to `~/.burrow/config.json`. Their actions ask first unless listed in `autoApprove`.

```json
{ "mcp": { "notes": { "command": "node", "args": ["/path/to/server.js"], "autoApprove": ["search"] } } }
```

## What leaves your Mac

Only what a job needs: web searches and pages you ask for, email sent through your own Mail account, and WhatsApp or Telegram messages if you connect them. Burrow has no server, account or analytics.

Searches go to [Parallel](https://parallel.ai), which is free for personal assistants and needs no account. It is sent your search words, not your messages, and [its terms](https://parallel.ai/customer-terms) let it keep them and use them to improve its service. To use DuckDuckGo instead, turn off "Better web search" under Connections. DuckDuckGo often stops Burrow with a human check. You can also set `searchUrl` in `~/.burrow/config.json` to your own SearXNG server, and then neither is used.

Everything is in `~/.burrow`, readable only by your user. Passwords and chat keys are in the macOS Keychain. Under Connections you can download a copy or erase it all.

## Compared with Instinct

| | Burrow |
| --- | --- |
| Text it, memory, reminders, repeating jobs, follow-ups, morning brief | Yes |
| Email, calendar, contacts | Yes, through the Mac's own apps. Add Gmail in System Settings > Internet Accounts |
| Research with sources, follow-up questions and going deeper | Yes. Slower and less polished, because a small model on your Mac writes it |
| Websites, shopping, bookings | Yes, but you approve the final step and pay yourself. Long multi-step jobs are unreliable with a small model |
| Bank insights | From CSV statements you add, not a live bank link |
| Calling businesses for you | No. It dials and gives you notes; you talk |
| One-time payment cards, partner checkouts, its own email address | No. These need a company behind them |
| Works when your computer is off | No |

## A better brain

The default model fits an 8 GB Mac. With 16 GB or more, change `chatModel` in `~/.burrow/config.json` to a larger tool-using model, then check it on 20 everyday requests (made-up mailbox, nothing real is sent):

```bash
npm run test:live
```

`npm test` runs the fast checks.
