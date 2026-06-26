const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('deepwork', {
  // Session
  sessionStart: (data) => ipcRenderer.send('session-start', data),
  sessionTick:  (remaining) => ipcRenderer.send('session-tick', remaining),
  sessionEnd:   () => ipcRenderer.send('session-end'),
  getPlatform:  () => ipcRenderer.invoke('get-platform'),

  // Calendar
  getCalendarSettings: ()     => ipcRenderer.invoke('get-calendar-settings'),
  setCalendarSettings: (data) => ipcRenderer.invoke('set-calendar-settings', data),

  // Events from main → renderer
  onDomainBlocked:        (cb) => ipcRenderer.on('domain-blocked',          (_, d) => cb(d)),
  onQuitBlocked:          (cb) => ipcRenderer.on('quit-blocked',             ()    => cb()),
  onResumeSession:        (cb) => ipcRenderer.on('resume-session',           (_, s) => cb(s)),
  onCalendarSession:      (cb) => ipcRenderer.on('calendar-session-upcoming',(_, d) => cb(d)),
});
