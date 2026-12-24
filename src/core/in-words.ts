/** What went wrong, for people. The system's own words, such as `EACCES: permission denied, rename`, say little to most of them. */
export function inWords(error: unknown): string {
  const { message, code, syscall, path, dest } = error as NodeJS.ErrnoException & { dest?: string };
  if (!syscall) return message; // Sienna's own words.
  const place = [path, dest].filter(Boolean).join(' or ') || 'one of the files';
  switch (code) {
    case 'EACCES':
    case 'EPERM':
      // Windows also says so when something in a folder is open.
      if (process.platform === 'win32') return `${place} can’t be changed. Another program may be using it, or Sienna is not allowed to change it. Close programs that have it open, then try again.`;
      return `Sienna is not allowed to open or change ${place}. Look at its permissions, then try again.`;
    case 'EROFS':
      return `${place} is on a drive that can only be read.`;
    case 'EBUSY':
      return `Another program is using ${place}. Close it, then try again.`;
    case 'ENOENT':
      return `${place} is no longer there, or the folder it belongs in is gone.`;
    case 'ENOSPC':
      return 'The drive is full. Make some room, then try again.';
    default:
      return message;
  }
}
