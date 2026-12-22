const { randomUUID } = require('node:crypto');
const { extname, win32 } = require('node:path');

const ICONS = Object.keys(require('./workspace-icons.json'));
const layouts = require('./window-layouts.json');
const MAX_NAME = 50;
const MAX_ACTIONS = 20;

function isLocalPath(path) {
  // Require an absolute local Windows path to an executable chosen through the native picker.
  return typeof path === 'string' && path.length <= 1024 && /^[a-z]:[\\/]/i.test(path) && !path.slice(2).includes(':')
    && !/[\u0000-\u001f\u007f]/u.test(path) && !path.split(/[\\/]/u).some((segment) => segment === '..' || segment === '.');
}

const isExecutable = (path) => isLocalPath(path) && extname(path).toLowerCase() === '.exe';
const isCode = (path) => isExecutable(path) && /^code(?: - insiders)?\.exe$/iu.test(win32.basename(path));
const pathKey = (path) => win32.normalize(path).toLowerCase();
const uniquePaths = (paths) => [...new Map(paths.map((path) => [pathKey(path), win32.normalize(path)])).values()];

function webUrl(value) {
  if (typeof value !== 'string' || value.length > 2_048 || /[\u0000-\u001f\u007f]/u.test(value)) throw new Error('Enter a valid website URL.');
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('Enter a full website URL, such as https://example.com.');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Use an HTTP or HTTPS URL without credentials.');
  }
  return url.href;
}

function text(value, field, optional = false) {
  if (typeof value !== 'string' || value.trim().length > MAX_NAME || (!optional && !value.trim())) {
    throw new Error(`${field} must be ${optional ? 'at most' : 'between 1 and'} ${MAX_NAME} characters.`);
  }
  return value.trim();
}

function level(value, label) {
  if (!Number.isInteger(value) || value < 0 || value > 100) throw new Error(`${label} must be a whole number between 0 and 100.`);
  return value;
}

function displayId(value, builtIn = false) {
  if (value === 'primary' || (builtIn && value === 'built-in') || (typeof value === 'string'
    && (/^\\\\\.\\DISPLAY\d+$/u.test(value) || /^monitor:[a-z0-9\\?#_&{}.\-]{1,128}$/iu.test(value)))) return value;
  throw new Error('Choose a display for this action.');
}

function normalizeAutomation(input, applications) {
  if (input === undefined) return {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid workspace automation settings.');
  const automation = {};
  if (input.allowHttp === true) automation.allowHttp = true;
  else if (input.allowHttp !== undefined && input.allowHttp !== false) throw new Error('Invalid HTTP preference.');
  if (input.reuseRunning === false) automation.reuseRunning = false;
  else if (input.reuseRunning !== undefined && input.reuseRunning !== true) throw new Error('Choose how to handle running applications.');
  if (input.volume !== undefined) automation.volume = level(input.volume, 'Volume');
  if (input.brightness !== undefined) {
    automation.brightness = { level: level(input.brightness?.level, 'Brightness'), display: displayId(input.brightness.display, true) };
  }
  if (input.windows !== undefined) {
    if (!Array.isArray(input.windows) || input.windows.length > applications.length) throw new Error('Choose one position per workspace application.');
    const paths = new Map(applications.map((path) => [pathKey(path), path]));
    const seen = new Set();
    const windows = input.windows.map((entry) => {
      const application = isExecutable(entry?.application) && paths.get(pathKey(entry.application));
      if (!application || seen.has(application) || !Object.hasOwn(layouts, entry.layout)) throw new Error('Choose one valid position per workspace application.');
      seen.add(application);
      return { application, display: displayId(entry.display), layout: entry.layout };
    });
    if (windows.length) automation.windows = windows;
  }
  if (input.vscode !== undefined) {
    const { executable, folders, windowMode = 'default' } = input.vscode ?? {};
    if (!isCode(executable)) throw new Error('Choose Code.exe or Code - Insiders.exe for the VS Code action.');
    if (!Array.isArray(folders) || folders.length === 0 || folders.length > MAX_ACTIONS || !folders.every(isLocalPath)) {
      throw new Error('Choose one to 20 local project folders.');
    }
    const projects = uniquePaths(folders);
    if (!['default', 'new', 'reuse'].includes(windowMode) || (windowMode === 'reuse' && projects.length > 1)) {
      throw new Error('Reuse the active VS Code window only when configuring one project folder.');
    }
    automation.vscode = { executable: win32.normalize(executable), folders: projects, windowMode };
  }
  return automation;
}

function normalizeWorkspace(input, id) {
  const name = text(input?.name, 'Workspace name');
  if (!ICONS.includes(input.icon)) throw new Error('Select a workspace icon.');
  if (!Array.isArray(input.applications) || input.applications.length > MAX_ACTIONS || !input.applications.every(isExecutable)) {
    throw new Error('Choose up to 20 Windows applications per workspace.');
  }
  if (!Array.isArray(input.urls) || input.urls.length > MAX_ACTIONS) throw new Error('Add up to 20 websites per workspace.');
  const applications = uniquePaths(input.applications);
  const urls = [...new Set(input.urls.map(webUrl))];
  const automation = normalizeAutomation(input.automation, applications);
  return { id, name, icon: input.icon, applications, urls, ...(Object.keys(automation).length ? { automation } : {}) };
}

function defaultSettings(legacyExecutable) {
  const workspaces = [['work', 'Work'], ['gaming', 'Gaming'], ['personal', 'Personal']].map(([icon, name]) =>
    normalizeWorkspace({ name, icon, applications: [], urls: [] }, icon));
  if (isExecutable(legacyExecutable)) {
    workspaces.push(normalizeWorkspace({ name: win32.basename(legacyExecutable, win32.extname(legacyExecutable)).slice(0, MAX_NAME),
      icon: 'star', applications: [legacyExecutable], urls: [] }, 'imported'));
  }
  return { version: 1, displayName: '', workspaces };
}

function parseSettings(record) {
  if (record?.version !== 1 || !Array.isArray(record.workspaces)) throw new Error('Unsupported workspace settings.');
  const ids = new Set();
  const workspaces = record.workspaces.map((workspace) => {
    if (typeof workspace?.id !== 'string' || !workspace.id || ids.has(workspace.id)) throw new Error('Invalid workspace ID.');
    ids.add(workspace.id);
    return normalizeWorkspace(workspace, workspace.id);
  });
  return { version: 1, displayName: text(record.displayName, 'Display name', true), workspaces };
}

function saveWorkspace(settings, input, allowedApplications, allowedFolders = []) {
  const current = settings.workspaces.find((workspace) => workspace.id === input?.id);
  if (input?.id != null && !current) throw new Error('This workspace no longer exists.');
  if (!current && settings.workspaces.length >= 100) throw new Error('Up to 100 workspaces are supported per profile.');
  const workspace = normalizeWorkspace(input, current?.id ?? randomUUID());
  const allowedPaths = new Set(allowedApplications.map(pathKey));
  const code = workspace.automation?.vscode;
  if (!workspace.applications.every((path) => allowedPaths.has(pathKey(path))) || (code && !allowedPaths.has(pathKey(code.executable)))) {
    throw new Error('Choose applications using the file picker.');
  }
  if (code) {
    const approvedFolders = new Set(allowedFolders.map(pathKey));
    if (!code.folders.every((path) => approvedFolders.has(pathKey(path)))) throw new Error('Choose project folders using the folder picker.');
  }
  const workspaces = current ? settings.workspaces.map((item) => item.id === workspace.id ? workspace : item) : [...settings.workspaces, workspace];
  return { ...settings, workspaces };
}

module.exports = { ICONS, MAX_NAME, MAX_ACTIONS, defaultSettings, isCode, isExecutable, isLocalPath, parseSettings, pathKey, saveWorkspace, text, webUrl };
