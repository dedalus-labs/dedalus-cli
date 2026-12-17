"""Drive the installed CLI through resize, SSH and return on a real terminal."""
import fcntl
import os
import pty
import select
import signal
import struct
import subprocess
import sys
import termios
import time

master, slave = pty.openpty()
deadline = time.monotonic() + 12


def size(rows, columns):
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', rows, columns, 0, 0))


pending = b''


def expect(marker):
    global pending
    data = pending
    while marker not in data:
        if time.monotonic() >= deadline or process.poll() is not None:
            raise AssertionError((marker, data))
        if select.select([master], [], [], 0.1)[0]:
            data += os.read(master, 65536)
    before, _, pending = data.partition(marker)
    return before


size(24, 90)
process = subprocess.Popen(sys.argv[1:], stdin=slave, stdout=slave, stderr=slave)
try:
    assert b'VCPU' in expect(b'Enter details')
    size(9, 43)
    process.send_signal(signal.SIGWINCH)
    assert b'VCPU' not in expect(b'Enter details')
    os.write(master, b'\x1b[B\r')
    assert b'4096 MiB' in expect(b'Esc back')
    os.write(master, b's')
    assert b'\x1b[?1049l' in expect(b'attached shell')
    assert b'> beta' in expect(b'Enter details')
    os.write(master, b'q')
    assert process.wait(timeout=3) == 0
    assert termios.tcgetattr(slave)[3] & termios.ICANON
finally:
    if process.poll() is None:
        process.kill()
        process.wait()
    os.close(master)
    os.close(slave)
