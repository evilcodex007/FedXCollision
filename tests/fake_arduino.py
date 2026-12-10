"""Test helpers: a pure-Python fake serial port and a pty-backed run of the
real sketch compiled for the PC. Used only by tests; no hardware needed."""
import os
import subprocess
import tempfile
import time


class FakeSerial:
    """Minimal pyserial stand-in: tests push Arduino lines in, read PC writes out."""

    def __init__(self, port, baud):
        self.port, self.baud = port, baud
        self.rx = b""
        self.written = []
        self.closed = False
        self.fail_next_io = False

    # test side
    def feed(self, text):
        self.rx += text.encode("ascii", errors="replace")

    # pyserial side
    @property
    def in_waiting(self):
        if self.fail_next_io:
            raise OSError("device unplugged")
        return len(self.rx)

    def read(self, n):
        out, self.rx = self.rx[:n], self.rx[n:]
        return out

    def write(self, data):
        if self.fail_next_io:
            raise OSError("device unplugged")
        self.written.append(data.decode("ascii").strip())
        return len(data)

    def flush(self):
        pass

    def close(self):
        self.closed = True


class PtyArduino:
    """Runs tests/firmware_host harness (the real .ino logic) on a pseudo-terminal.

    The bridge opens self.port (e.g. /dev/pts/7) exactly like it opens COM3.
    set_distance_cm() changes what the simulated HC-SR04 measures.
    """

    def __init__(self, harness_bin):
        import pty
        import tty

        self.master, self.slave = pty.openpty()
        tty.setraw(self.slave)
        self.port = os.ttyname(self.slave)
        fd, self.echo_file = tempfile.mkstemp(prefix="fx_echo_")
        os.close(fd)
        self.set_distance_cm(50)
        self.proc = subprocess.Popen([harness_bin, "--realtime", self.echo_file], stdin=self.master, stdout=self.master)

    def set_distance_cm(self, cm):
        us = 0 if cm is None else int(cm * 58.3)
        with open(self.echo_file + ".tmp", "w") as f:
            f.write(str(us))
        os.replace(self.echo_file + ".tmp", self.echo_file)

    def close(self):
        self.proc.kill()
        self.proc.wait(timeout=5)
        for fd in (self.master, self.slave):
            try:
                os.close(fd)
            except OSError:
                pass
        os.unlink(self.echo_file)


def wait_for(pred, timeout=8.0, step=0.05):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        v = pred()
        if v:
            return v
        time.sleep(step)
    return pred()
