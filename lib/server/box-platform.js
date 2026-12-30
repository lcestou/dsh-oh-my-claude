// Whether an SSH box is a Windows PC, told by what its login shell answers. The client imports it for
// the command below, so nothing here may import a Node module.
/** The command that names a box's system in a POSIX shell. */
export const SYSTEM_SCRIPT = "uname -s";
/** Whether `uname -s` came from Git Bash, MSYS2 or Cygwin on Windows (`MINGW64_NT-10.0-26100`).
 *  Matched on any line, since a login shell may print a greeting first. WSL answers `Linux` and
 *  counts as Linux: Claude Code runs there as it does on Linux. */
export const unameIsWindows = (out) => /^(MINGW|MSYS|CYGWIN)/m.test(out);
/** A command with an answer in every Windows login shell: cmd fills in `%OS%`, PowerShell
 *  `$env:OS`, and a POSIX shell neither. No error text is read, which Windows translates. */
export const NATIVE_SHELL_SCRIPT = "echo %OS% $env:OS";
/** Whether `NATIVE_SHELL_SCRIPT` was answered by cmd or PowerShell. */
export const isNativeWindowsShell = (out) => out.includes("Windows_NT");
/** Makes Git Bash the shell Windows' ssh server starts, at Git for Windows' default folder. For
 *  PowerShell as administrator; the next connection gets it, with no restart. */
export const GIT_BASH_COMMAND = String.raw `New-ItemProperty -Path HKLM:\SOFTWARE\OpenSSH -Name DefaultShell -Value 'C:\Program Files\Git\bin\bash.exe' -Force`;
//# sourceMappingURL=box-platform.js.map