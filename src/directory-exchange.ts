import { dlopen, read, type Pointer } from "bun:ffi";
import { constants } from "node:os";

type Exchange = (first: Buffer, second: Buffer) => number;
let exchange: Exchange | null | undefined;

function nativeExchange(): Exchange | null {
  try {
    if (process.platform === "darwin") {
      const { symbols } = dlopen("/usr/lib/libSystem.B.dylib", {
        renamex_np: { args: ["ptr", "ptr", "u32"], returns: "i32" },
        __error: { args: [], returns: "ptr" },
      });
      return (first, second) => symbols.renamex_np(first, second, 2 /* RENAME_SWAP */) === 0
        ? 0 : read.i32(symbols.__error() as Pointer);
    }
    if (process.platform === "linux") {
      const { symbols } = dlopen("libc.so.6", {
        renameat2: { args: ["i32", "ptr", "i32", "ptr", "u32"], returns: "i32" },
        __errno_location: { args: [], returns: "ptr" },
      });
      const atFdcwd = -100;
      return (first, second) => symbols.renameat2(atFdcwd, first, atFdcwd, second, 2 /* RENAME_EXCHANGE */) === 0
        ? 0 : read.i32(symbols.__errno_location() as Pointer);
    }
  } catch {
    // The runtime or C library may not expose the platform's exchange API.
  }
  return null;
}

export function exchangeDirectories(first: string, second: string) {
  if (exchange === undefined) exchange = nativeExchange();
  if (!exchange) return false;
  const errno = exchange(Buffer.from(first + "\0"), Buffer.from(second + "\0"));
  if (errno === 0) return true;
  const { ENOSYS, EINVAL, ENOTSUP, EOPNOTSUPP } = constants.errno;
  if ([ENOSYS, EINVAL, ENOTSUP, EOPNOTSUPP].includes(errno)) return false;
  throw new Error(`Cannot exchange skill directories ${first} and ${second} (errno ${errno}).`);
}
