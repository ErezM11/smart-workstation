function createWindowsStartup(app, { path = process.execPath, name = 'SmartWorkstation.Startup' } = {}) {
  const options = { path, args: [] };

  function status() {
    if (!app.isPackaged) return { supported: false, enabled: false };
    const settings = app.getLoginItemSettings(options);
    // Electron's openAtLogin field checks its default registry name. Our named entry is in launchItems.
    const registered = settings.launchItems.find((item) => item.scope === 'user' && item.name === name);
    return { supported: true, enabled: Boolean(registered?.enabled), disabledByWindows: Boolean(registered && !registered.enabled) };
  }

  return {
    status,
    set(enabled) {
      if (!app.isPackaged) throw new Error('Windows startup is available in the packaged app.');
      app.setLoginItemSettings({ ...options, name, openAtLogin: enabled, ...(enabled ? { enabled: true } : {}) });
      const result = status();
      if (result.enabled !== enabled) throw new Error('Windows did not apply the startup setting. Check Startup Apps in Windows Settings.');
      return result;
    },
  };
}

module.exports = { createWindowsStartup };
