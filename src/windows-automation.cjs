const { execFile } = require('node:child_process');
const { win32 } = require('node:path');
const { promisify } = require('node:util');
const { sha256 } = require('./executable-approval.cjs');

const exec = promisify(execFile);

function createWindowsAutomation(helperPath, expectedDigest) {
  async function verifyHelper() {
    if (expectedDigest && await sha256(helperPath) !== expectedDigest) throw new Error('The Windows helper failed its integrity check.');
  }
  async function run(executable, args, timeout = 5_000) {
    if (executable === helperPath) await verifyHelper();
    try {
      const result = await exec(executable, args, { windowsHide: true, timeout, maxBuffer: 64 * 1024 });
      return result.stdout.trim();
    } catch (failure) {
      const message = failure.killed ? 'Windows did not respond before this action timed out.' :
        failure.stderr?.trim().slice(0, 240) || 'This Windows control could not start or is unavailable.';
      const error = new Error(message);
      error.unsupported = failure.code === 2;
      throw error;
    }
  }

  return {
    verifyHelper,
    checkDrive: (path) => run(helperPath, ['check-drive', path]),
    async listDisplays() {
      const output = await run(helperPath, ['displays']);
      return output ? output.split(/\r?\n/u).flatMap((entry) => {
        const [name, primary, width, height, id] = entry.split('\t');
        const number = name.split('DISPLAY').at(-1);
        return id ? [{ id, label: `Display ${number} (${width} × ${height}${primary === '1' ? ', primary' : ''})` }] : [];
      }) : [];
    },
    async inspectApplication(application) {
      const [running, ...windows] = (await run(helperPath, ['inspect', application])).split(/\r?\n/u);
      return { running: running === '1', inaccessible: running === '2', windows };
    },
    async activateWindow(application, handle) {
      return (await run(helperPath, ['activate', application, handle])) === 'foreground';
    },
    placeWindow: (application, handle, rule) => run(helperPath, ['place', application, handle, rule.display, rule.layout]),
    setVolume: (level) => run(helperPath, ['volume', String(level)]),
    setBrightness({ display, level }) {
      if (display !== 'built-in') return run(helperPath, ['brightness', display, String(level)], 10_000);
      if (!Number.isInteger(level) || level < 0 || level > 100) throw new Error('Invalid brightness setting.');
      const script = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  $panel = @(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop | Where-Object Active)
} catch {
  [Console]::Error.Write('Windows did not expose a built-in brightness control.')
  exit 2
}
if ($panel.Count -ne 1) {
  [Console]::Error.Write('Windows did not expose one active built-in brightness control.')
  exit 2
}
try {
  $result = Invoke-CimMethod -InputObject $panel[0] -MethodName WmiSetBrightness -Arguments @{Timeout=[uint32]0; Brightness=[byte]${level}}
  if ($null -eq $result.ReturnValue) {
    $reading = Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness |
      Where-Object { $_.InstanceName -eq $panel[0].InstanceName -and $_.Active }
    if ($null -eq $reading -or $reading.CurrentBrightness -ne ${level}) { throw 'Brightness was not confirmed' }
  } elseif ($result.ReturnValue -ne 0) { throw 'Brightness rejected' }
} catch {
  [Console]::Error.Write('Windows could not set the built-in panel brightness.')
  exit 1
}`;
      const powershell = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      return run(powershell, ['-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], 12_000);
    },
  };
}

module.exports = { createWindowsAutomation };
