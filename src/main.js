const { app, BrowserWindow, ipcMain, powerSaveBlocker, globalShortcut, session, Tray, Menu } = require('electron');
const path = require('path');
const fs   = require('fs');
const https = require('https');
const http  = require('http');

let mainWindow;
let tray = null;
let sessionActive    = false;
let powerSaveId      = null;
let blockedDomains   = [];
let youtubeStudyMode = false;   // allow watch/search, block home/shorts/feed
let calendarInterval = null;
let lastNotifiedEventKey = null;

// ── Persist session state ──
const STATE_FILE    = path.join(app.getPath('userData'), 'session-state.json');
const CALENDAR_FILE = path.join(app.getPath('userData'), 'calendar.json');

function saveState(s)  { fs.writeFileSync(STATE_FILE, JSON.stringify(s)); }
function loadState()   { try { if (fs.existsSync(STATE_FILE)) return JSON.parse(fs.readFileSync(STATE_FILE,'utf8')); } catch(_){} return null; }
function clearState()  { try { fs.unlinkSync(STATE_FILE); } catch(_){} }

function saveCalendarSettings(d) { fs.writeFileSync(CALENDAR_FILE, JSON.stringify(d)); }
function loadCalendarSettings()  {
  try { if (fs.existsSync(CALENDAR_FILE)) return JSON.parse(fs.readFileSync(CALENDAR_FILE,'utf8')); } catch(_){}
  return { icsUrl:'', enabled:false, warnMins:5 };
}

// ── ICS calendar integration ──
function fetchUrl(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    mod.get(url, { headers: { 'User-Agent': 'DeepWork/1.0' } }, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
}

function parseICSDate(raw) {
  // Strip TZID parameter if present: DTSTART;TZID=...:20240115T150000
  const str = raw.includes(':') ? raw.split(':').pop() : raw;
  if (str.length === 8) {
    // All-day: 20240115
    return new Date(`${str.slice(0,4)}-${str.slice(4,6)}-${str.slice(6,8)}`);
  }
  const y=str.slice(0,4), mo=str.slice(4,6), d=str.slice(6,8);
  const h=str.slice(9,11), mi=str.slice(11,13), s=str.slice(13,15)||'00';
  const utc = str.endsWith('Z');
  return utc
    ? new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`)
    : new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}`);
}

function parseICS(text) {
  const events = [];
  // Split on VEVENT boundaries
  const blocks = text.split(/BEGIN:VEVENT/i);
  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i];
    const get = (key) => {
      const m = block.match(new RegExp(key + '[^:\r\n]*:([^\r\n]+)', 'i'));
      return m ? m[1].replace(/\r/g,'').trim() : null;
    };
    const summary  = get('SUMMARY');
    const dtstart  = get('DTSTART');
    const dtend    = get('DTEND');
    if (!summary || !dtstart) continue;
    try {
      const start = parseICSDate(dtstart);
      const end   = dtend ? parseICSDate(dtend) : new Date(start.getTime() + 60*60*1000);
      events.push({ summary, start, end });
    } catch(_) {}
  }
  return events;
}

async function checkCalendar() {
  const cfg = loadCalendarSettings();
  if (!cfg.icsUrl || !cfg.enabled) return;
  try {
    const text = await fetchUrl(cfg.icsUrl);
    const events = parseICS(text);
    const now    = Date.now();
    const warnMs = (cfg.warnMins || 5) * 60 * 1000;

    for (const ev of events) {
      const msUntil = ev.start.getTime() - now;
      if (msUntil >= 0 && msUntil <= warnMs) {
        const key = ev.summary + ev.start.toISOString();
        if (lastNotifiedEventKey === key) continue;
        lastNotifiedEventKey = key;
        const durationMins = Math.max(5, Math.round((ev.end - ev.start) / 60000));
        if (mainWindow) {
          mainWindow.webContents.send('calendar-session-upcoming', {
            goal: ev.summary,
            durationMins,
            startsAt: ev.start.toISOString(),
            msUntilStart: msUntil,
          });
        }
      }
    }
  } catch(e) { console.log('Calendar check error:', e.message); }
}

function startCalendarPolling() {
  if (calendarInterval) clearInterval(calendarInterval);
  checkCalendar();
  calendarInterval = setInterval(checkCalendar, 60 * 1000);
}

// ── Network blocking ──
// YouTube paths that are educational — everything else on youtube.com is blocked in study mode
const YT_ALLOWED_PATHS = ['/watch', '/results', '/playlist', '/embed', '/channel', '/c/', '/user/', '/@'];

function applyNetworkBlocking(domains) {
  blockedDomains = domains;
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    if (!sessionActive) { callback({ cancel: false }); return; }
    try {
      const url  = new URL(details.url);
      const host = url.hostname.replace(/^www\./, '');

      // YouTube Study Mode: allow only content pages, block everything else
      if (youtubeStudyMode && (host === 'youtube.com' || host === 'm.youtube.com')) {
        const path = url.pathname;
        const allowed = YT_ALLOWED_PATHS.some(p => path === p || path.startsWith(p + '/') || path.startsWith(p + '?'));
        if (!allowed) {
          callback({ cancel: true });
          if (mainWindow) mainWindow.webContents.send('domain-blocked', 'youtube.com/distraction');
        } else {
          callback({ cancel: false });
        }
        return;
      }

      // Standard domain blocking
      if (blockedDomains.some(d => host === d || host.endsWith('.' + d))) {
        callback({ cancel: true });
        if (mainWindow) mainWindow.webContents.send('domain-blocked', host);
        return;
      }
    } catch(_) {}
    callback({ cancel: false });
  });
}

function removeNetworkBlocking() {
  session.defaultSession.webRequest.onBeforeRequest(null);
  blockedDomains = [];
}

// ── Shortcuts ──
function blockShortcuts() {
  ['Alt+F4','CommandOrControl+W','CommandOrControl+Q'].forEach(s => {
    try { globalShortcut.register(s, () => { if (sessionActive && mainWindow) mainWindow.webContents.send('quit-blocked'); }); } catch(_) {}
  });
}
function unblockShortcuts() { globalShortcut.unregisterAll(); }

// ── Quit prevention ──
function preventQuit(e) {
  if (sessionActive) { e.preventDefault(); if (mainWindow) mainWindow.webContents.send('quit-blocked'); }
}
function lockClose()   { app.on('before-quit', preventQuit); blockShortcuts(); }
function unlockClose() { app.removeListener('before-quit', preventQuit); unblockShortcuts(); }

// ── Tray ──
function createTray() {
  try {
    const iconPath = path.join(__dirname, 'assets', 'tray-icon.png');
    if (!fs.existsSync(iconPath)) return;
    tray = new Tray(iconPath);
    tray.setToolTip('DeepWork — no active session');
    tray.on('click', () => {
      if (!mainWindow) return;
      mainWindow.isVisible() && mainWindow.isFocused() ? mainWindow.hide() : (mainWindow.show(), mainWindow.focus());
    });
    refreshTray();
  } catch(e) { console.log('Tray error:', e); }
}

function refreshTray(timeStr) {
  if (!tray) return;
  const label = timeStr ? `🔒 ${timeStr} remaining` : sessionActive ? '🔒 Session active' : 'No active session';
  tray.setToolTip(`DeepWork — ${label}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'DeepWork', enabled: false },
    { label: label, enabled: false },
    { type: 'separator' },
    { label: 'Show window', click: () => { mainWindow?.show(); mainWindow?.focus(); } },
    { type: 'separator' },
    { label: 'Quit', enabled: !sessionActive, click: () => { if (!sessionActive) app.quit(); } },
  ]));
}

function setAutoLaunch(enable) {
  app.setLoginItemSettings({ openAtLogin: enable, openAsHidden: false, name: 'DeepWork' });
}

// ── Create window ──
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100, height: 720, minWidth: 900, minHeight: 600,
    title: 'DeepWork', backgroundColor: '#0C0D10',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    show: false,
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    const saved = loadState();
    if (saved?.sessionActive && saved.remaining > 0) {
      blockedDomains   = saved.blockedDomains || [];
      youtubeStudyMode = saved.youtubeStudyMode || false;
      sessionActive    = true;
      applyNetworkBlocking(blockedDomains);
      lockClose();
      setTimeout(() => mainWindow.webContents.send('resume-session', saved), 500);
    }
  });

  mainWindow.on('close', (e) => {
    if (sessionActive) {
      e.preventDefault();
      mainWindow.webContents.send('quit-blocked');
      setTimeout(() => { if (mainWindow && sessionActive) mainWindow.hide(); }, 5500);
    } else if (tray) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

// ── App ready ──
app.whenReady().then(() => {
  createWindow();
  createTray();
  setAutoLaunch(true);
  startCalendarPolling();
});

// ── IPC ──
ipcMain.on('session-start', (_, data) => {
  sessionActive    = true;
  blockedDomains   = data.blockedDomains || [];
  youtubeStudyMode = data.youtubeStudyMode || false;
  applyNetworkBlocking(blockedDomains);
  lockClose();
  powerSaveId = powerSaveBlocker.start('prevent-display-sleep');
  saveState({ sessionActive:true, blockedDomains, remaining:data.remaining,
    durationSecs:data.durationSecs, goal:data.goal,
    breakIntervalMins:data.breakIntervalMins, breakDurationMins:data.breakDurationMins,
    youtubeStudyMode, startedAt:Date.now() });
  refreshTray();
});

ipcMain.on('session-tick', (_, remaining) => {
  if (!sessionActive) return;
  const saved = loadState();
  if (saved) { saved.remaining = remaining; saveState(saved); }
  const m = Math.floor(remaining/60).toString().padStart(2,'0');
  const s = (remaining%60).toString().padStart(2,'0');
  refreshTray(`${m}:${s}`);
});

ipcMain.on('session-end', () => {
  sessionActive    = false;
  youtubeStudyMode = false;
  removeNetworkBlocking();
  unlockClose();
  if (powerSaveId !== null) { powerSaveBlocker.stop(powerSaveId); powerSaveId = null; }
  clearState();
  refreshTray();
});

ipcMain.handle('get-platform', () => process.platform);

ipcMain.handle('get-calendar-settings', () => loadCalendarSettings());
ipcMain.handle('set-calendar-settings', (_, data) => {
  saveCalendarSettings(data);
  startCalendarPolling(); // re-arm with new settings
  return true;
});

// ── Lifecycle ──
app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !tray) app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); else mainWindow?.show(); });
app.on('before-quit', () => { if (tray) { tray.destroy(); tray = null; } });
