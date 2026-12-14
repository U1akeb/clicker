#!/usr/bin/python3
"""Runs a login shell inside a real terminal (PTY) and relays it over stdin/stdout.

stdin  -> keystrokes for the shell
stdout <- everything the shell prints
fd 3   <- control lines from the server, e.g. {"cols": 80, "rows": 24} to resize
"""
import fcntl
import json
import os
import pty
import select
import signal
import struct
import sys
import termios


def resize(fd, cols, rows):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def main():
    shell = os.environ.get("SHELL") or "/bin/bash"
    pid, master = pty.fork()
    if pid == 0:
        os.chdir(os.path.expanduser("~"))
        env = dict(os.environ, TERM="xterm-256color", COLORTERM="truecolor")
        os.execvpe(shell, [shell, "-l"], env)

    resize(master, 80, 24)
    control = 3
    control_buf = b""
    fds = [0, master, control]
    try:
        while True:
            ready, _, _ = select.select(fds, [], [])
            if master in ready:
                try:
                    data = os.read(master, 65536)
                except OSError:
                    break
                if not data:
                    break
                os.write(1, data)
            if 0 in ready:
                data = os.read(0, 65536)
                if not data:
                    break
                os.write(master, data)
            if control in ready:
                data = os.read(control, 4096)
                if not data:
                    fds.remove(control)
                    continue
                control_buf += data
                while b"\n" in control_buf:
                    line, control_buf = control_buf.split(b"\n", 1)
                    try:
                        msg = json.loads(line)
                        resize(master, max(2, int(msg["cols"])), max(2, int(msg["rows"])))
                        os.kill(pid, signal.SIGWINCH)
                    except (ValueError, KeyError, OSError):
                        pass
    finally:
        try:
            os.kill(pid, signal.SIGHUP)
        except OSError:
            pass


if __name__ == "__main__":
    main()
    sys.exit(0)
