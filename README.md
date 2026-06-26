# DeepWork

A goal-aware focus blocker for Windows — once a session starts, there's no exit.

You describe what you're working on, and the app uses AI to decide which sites to block. Network-level blocking means the rules apply to every browser request, not just one tab.

---

## Features

- **AI block list** — describe your goal, Claude analyses it and builds a tailored block + allow list
- **Manual mode** — build the list yourself without an API key
- **YouTube Study Mode** — allows `/watch`, `/results`, `/playlist` and channels; blocks the home feed, Shorts, and Trending at the network level
- **Vital sites** — whitelist tools you genuinely need (Zoom, Meet, Teams, Gmail, etc.) so they're never blocked
- **Google Calendar integration** — paste your ICS URL and the app prepares a session automatically before each event
- **System tray** — lives in the background with a live countdown tooltip; the window can be hidden but the session keeps running
- **Session history** — log of every completed session with duration and block count
- **Break schedule** — configurable Pomodoro-style breaks built into the timer
- **Crash recovery** — session state is persisted to disk so a restart resumes where you left off

---

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) v18 or later
- An [Anthropic API key](https://console.anthropic.com/) — optional, only needed for AI analysis

### Install & run

```bash
git clone https://github.com/oratilesinford-lang/DeepWork.git
cd DeepWork
npm install
npm start
```

### Add your API key

Click **⚙** → **API Key** tab → paste your `sk-ant-api03-…` key → Save.

Without a key you can still use **Build list manually** to add sites by hand.

---

## How it works

1. Type your goal ("Study for biology exam", "Finish the marketing report", etc.)
2. Click **Analyze & Build Block List** — Claude decides what to block and what to allow
3. Review the list, toggle YouTube Study Mode if needed, set session length
4. Click **Lock in & start →** — the session cannot be ended early

While a session is active:
- Blocked domains are cancelled at the Electron network layer before any request leaves the app
- Keyboard shortcuts (Alt+F4, Ctrl+W, Ctrl+Q) are intercepted
- Close attempts hide the window to the system tray instead of quitting
- The screen is kept awake via `powerSaveBlocker`
- A live countdown appears in the tray tooltip

---

## How the locking works

| Mechanism | Detail |
|---|---|
| Network blocking | `session.defaultSession.webRequest.onBeforeRequest` cancels blocked domains before the page loads |
| Session persistence | State written to disk on every tick — force-quitting and reopening resumes the session |
| Keyboard shortcuts | Alt+F4, Ctrl+W, Ctrl+Q intercepted and show a locked notice instead |
| Close / quit | `before-quit` and window `close` events are blocked during a session |
| Login item | App registers itself to launch on startup |
| Screen awake | `powerSaveBlocker` prevents sleep during a session |

---

## Settings

| Tab | What it does |
|---|---|
| API Key | Store your Anthropic key locally — never leaves this device except to Anthropic's API |
| Calendar | Paste a Google Calendar ICS URL — app polls it and shows a banner before each event starts |
| Protection | Vital sites always allowed even during a session (Zoom, Meet, Teams, Gmail, etc.) |

### Getting your Google Calendar ICS URL

1. Open Google Calendar → Settings ⚙ → select your calendar
2. Scroll to **Integrate calendar**
3. Copy the **Secret address in iCal format** link
4. Paste it into Settings → Calendar tab

Works with any calendar that exports ICS (Outlook, Apple Calendar, etc.).

---

## Build an installable app

```bash
# Windows (.exe installer)
npm run build-win

# macOS (.dmg)
npm run build-mac

# Linux (.AppImage)
npm run build-linux
```

Output goes to the `dist/` folder.

---

## Project structure

```
src/
├── main.js        # Electron main process — tray, network blocking, ICS polling, IPC
├── preload.js     # Context bridge (contextIsolation: true)
├── index.html     # All UI + application logic
└── assets/
    └── tray-icon.png
```

---

## License

MIT
