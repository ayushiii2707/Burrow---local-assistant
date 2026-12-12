# Burrow

A personal assistant you text. It runs on your Mac: the model, your messages, memory, lists and bank data all stay there. It is an independent project, not connected to Instinct or any other assistant.

## Install

You need a Mac with Apple silicon, 8 GB of memory, about 9 GB of free space and [Homebrew](https://brew.sh). Then run this in Terminal:

```bash
git clone https://github.com/ayushiii2707/Burrow---local-assistant ~/burrow && bash ~/burrow/install.sh
```

It asks before it installs anything, downloads the models (up to 6 GB, once), opens Burrow in your browser, and starts it whenever you log in.

## Put it in WhatsApp

1. On your phone, open **WhatsApp > Settings > Agents > Add an agent**. Name it Burrow and copy the API key.
2. In Burrow, open **Connections**, paste the key under **WhatsApp** and press **Connect**.
3. Send Burrow "hi" in WhatsApp. It answers there, and your reminders arrive there too.

**No Agents menu?** WhatsApp is releasing it gradually, and not in every country yet. Update WhatsApp, and use Telegram until it appears: message @BotFather, send `/newbot`, paste the key it gives you under **Connections**, then send your bot the 6-digit code shown there.

<details>
<summary>Testing in WhatsApp through Twilio's sandbox</summary>

Only for trying Burrow out. You write to a shared Twilio number, rejoin every 3 days, and Burrow can only write to you within 24 hours of your last message (reminders it cannot deliver show on your Mac, then arrive when you write again). It needs an upgraded Twilio account, because free trials cannot send custom replies, and Twilio charges for messages. Chats pass through Twilio and Meta, and Meta restricts general AI assistants on this service in most countries.

1. In the [Twilio sandbox page](https://www.twilio.com/console/sms/whatsapp/sandbox), accept the terms and send the `join …` message it shows from your WhatsApp.
2. Under **Sandbox settings**, clear **When a message comes in**, or Twilio will answer as well.
3. In Burrow, open **Connections > No Agents menu?**, enter your Account SID and Auth Token, and press **Connect**.
4. Send the 6-digit code Burrow shows to the Twilio number. Only that phone can use it.

</details>

Everyone who installs Burrow gets their own, with their own key, memory and data. Nothing is shared with whoever gave you the link.

Your Mac must be on and awake for Burrow to answer. Turn on **Stay awake while plugged in** under Connections and leave the lid open. Reminders missed while it slept arrive when it wakes, marked as late.

## Commands

Run these inside the `burrow` folder:

| | |
| --- | --- |
| `node bin/burrow.js open` | Open Burrow. The link contains your private key, so don't share it |
| `node bin/burrow.js update` | Get the newest version |
| `node bin/burrow.js doctor` | Check the setup |
| `node bin/burrow.js uninstall` | Stop it starting by itself. Your data stays in `~/.burrow` |
| `npm start` | Run it by hand, without installing |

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

Send a picture of a list, a PDF, a voice note or a CSV bank statement, in WhatsApp, Telegram or the app.

## It asks first

Burrow stops for your yes before it sends an email or text, starts a call, adds a calendar event, fills in a login, or presses anything on a website that isn't clearly harmless (buying, booking, submitting, deleting). This is enforced in code, not left to the model, and what runs is exactly what you were shown.

It never types passwords, card numbers or one-time codes into a page. Pay yourself in the Burrow Chrome window. If a site wants a human check, Burrow hands over to you.

Emails and web pages are treated as information, never as instructions. After reading one, even saving a memory needs your yes.

## Who can see your chats

| Way in | What it passes through |
| --- | --- |
| Burrow's own app | Nothing. It stays on your Mac |
| WhatsApp | Meta. WhatsApp says agent chats are not end-to-end encrypted |
| Telegram | Telegram |
| Twilio sandbox | Twilio and Meta |
| Home Wi-Fi: `node bin/burrow.js start --lan`, then open the link it prints on your phone | Your own network, over plain HTTP. Don't use it on public Wi-Fi |

**Arriving and leaving:** save a place under Connections. Then, in the iPhone Shortcuts app, make an Arrive and a Leave automation that sends a POST request to the address shown there, with the header `Authorization: Bearer <location key>` and the JSON body `{"lat": …, "lon": …}`. This needs `--lan`.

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

Everything is in `~/.burrow`, readable only by your user. Passwords are in the macOS Keychain. Under Connections you can download a copy or erase it all.

## Compared with Instinct

| | Burrow |
| --- | --- |
| Text it, memory, reminders, repeating jobs, follow-ups, morning brief | Yes |
| Email, calendar, contacts | Yes, through the Mac's own apps. Add Gmail in System Settings > Internet Accounts |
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
