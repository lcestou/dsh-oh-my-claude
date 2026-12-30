/** The command that names a box's system in a POSIX shell. */
export declare const SYSTEM_SCRIPT = "uname -s";
/** Whether `uname -s` came from Git Bash, MSYS2 or Cygwin on Windows (`MINGW64_NT-10.0-26100`).
 *  Matched on any line, since a login shell may print a greeting first. WSL answers `Linux` and
 *  counts as Linux: Claude Code runs there as it does on Linux. */
export declare const unameIsWindows: (out: string) => boolean;
/** A command with an answer in every Windows login shell: cmd fills in `%OS%`, PowerShell
 *  `$env:OS`, and a POSIX shell neither. No error text is read, which Windows translates. */
export declare const NATIVE_SHELL_SCRIPT = "echo %OS% $env:OS";
/** Whether `NATIVE_SHELL_SCRIPT` was answered by cmd or PowerShell. */
export declare const isNativeWindowsShell: (out: string) => boolean;
/** Makes Git Bash the shell Windows' ssh server starts, at Git for Windows' default folder. For
 *  PowerShell as administrator; the next connection gets it, with no restart. */
export declare const GIT_BASH_COMMAND: string;
