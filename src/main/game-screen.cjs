'use strict';
// What is on the screen while a game runs, asked before Nexus puts a window over it.
//
//   exclusive  the game owns the screen (exclusive full screen). Any window shown over
//              it makes Windows throw the player out of the game, as Alt+Tab does, even
//              one that never takes the focus.
//   inGame     the player is in the game now: the game's window is in front, or something
//              fills the screen. A notice must not catch the game's clicks.
//
// Windows only; elsewhere, and when Windows does not answer, both are false.

const { execFile } = require('node:child_process');

const FRESH_MS = 3000;
// SHQueryUserNotificationState: 2 = a full-screen window, 3 = exclusive full screen.
const SCRIPT = `
Add-Type -Namespace Nexus -Name Screen -MemberDefinition @'
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint p);
[DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int s);
'@
$s = 0; $p = 0
[void][Nexus.Screen]::SHQueryUserNotificationState([ref]$s)
[void][Nexus.Screen]::GetWindowThreadProcessId([Nexus.Screen]::GetForegroundWindow(), [ref]$p)
"$s $p"`;

function ask() {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', SCRIPT],
      { windowsHide: true, timeout: 6000 },
      (err, stdout) => (err ? reject(err) : resolve(stdout))
    );
  });
}

class GameScreen {
  constructor(ctx, { query = ask, platform = process.platform } = {}) {
    this.ctx = ctx;
    this.query = query;
    this.platform = platform;
    this.last = null; // { at, answer: Promise }
  }
  playing() {
    return Object.values(this.ctx.running?.snapshot() || {}).length > 0;
  }
  // The answer may be this old: notices often come in bursts.
  state(maxAge = FRESH_MS) {
    if (this.platform !== 'win32' || !this.playing())
      return Promise.resolve({ exclusive: false, inGame: false });
    if (!this.last || Date.now() - this.last.at >= maxAge) this.last = { at: Date.now(), answer: this.read() };
    return this.last.answer;
  }
  async read() {
    try {
      const m = /^(\d+) (\d+)$/.exec(String(await this.query()).trim());
      if (!m) throw Error('no answer');
      const [screen, pid] = [Number(m[1]), Number(m[2])];
      const games = Object.values(this.ctx.running?.running || {}).flatMap(r => r.pids || []);
      return { exclusive: screen === 3, inGame: screen === 2 || screen === 3 || games.includes(pid) };
    } catch (e) {
      this.ctx.log?.warn('game-screen', e.message);
      return { exclusive: false, inGame: false };
    }
  }
}

module.exports = { GameScreen };
