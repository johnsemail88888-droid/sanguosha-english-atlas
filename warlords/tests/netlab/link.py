#!/usr/bin/env python3
"""A bad network for the netlab: real kernel TCP / UDP between two network namespaces,
through two TUN devices and this program in the middle (no netem module needed; root only).

  link.py NS_SERVER NS_CLIENT SUBNET --delay 30 --jitter 8 --loss 0.5 [--burst 3]
          [--rate 8000] [--spike-every 6 --spike-ms 250] [--seed 1] [--control FILE]

SUBNET n: server 10.77.n.1, client 10.77.n.2. delay = one way (ms); jitter = mean of an exponential
extra delay that changes slowly (order is kept: queues do not reorder); loss in percent, in bursts of
mean length `burst`; rate kbit/s per direction (tail drop at 200 ms of queue); a spike holds everything
for spike-ms. CONTROL file: containing "down" ⇒ every packet is lost while it says so (a dead link).
"""
import argparse, ctypes, fcntl, heapq, os, random, select, struct, subprocess, time

TUNSETIFF, IFF_TUN, IFF_NO_PI = 0x400454CA, 1, 0x1000
libc = ctypes.CDLL(None, use_errno=True)


def setns(path):
    fd = os.open(path, os.O_RDONLY)
    if libc.setns(fd, 0x40000000) != 0:
        raise OSError(ctypes.get_errno(), 'setns')
    os.close(fd)


def tun_in(ns, name, addr, peer):
    home = os.open('/proc/self/ns/net', os.O_RDONLY)
    setns(f'/var/run/netns/{ns}')
    fd = os.open('/dev/net/tun', os.O_RDWR | os.O_NONBLOCK)
    fcntl.ioctl(fd, TUNSETIFF, struct.pack('16sH', name.encode(), IFF_TUN | IFF_NO_PI))
    libc.setns(home, 0x40000000)
    os.close(home)
    for c in (['addr', 'add', addr, 'peer', peer, 'dev', name], ['link', 'set', name, 'mtu', '1400', 'up'], ['link', 'set', 'lo', 'up']):
        subprocess.run(['ip', '-n', ns, *c], check=True)
    return fd


class Dir:
    """One direction of the link."""

    def __init__(self, a, rng):
        self.a, self.rng = a, rng
        self.last_out = 0.0
        self.wire_free = 0.0
        self.bad = False
        self.jit, self.jit_until = 0.0, 0.0
        self.n = self.lost = self.bytes = 0

    def lose(self):
        p = self.a.loss / 100
        if p <= 0:
            return False
        if self.bad:
            self.bad = self.rng.random() >= 1 / self.a.burst
        else:
            self.bad = self.rng.random() < p / self.a.burst / max(1e-9, 1 - p)
        return self.bad

    def out_at(self, now, size, t0):
        a = self.a
        self.n += 1
        self.bytes += size
        if self.lose():
            self.lost += 1
            return None
        t = now
        if a.rate > 0:
            start = max(now, self.wire_free)
            if start - now > 0.2:
                self.lost += 1
                return None
            self.wire_free = start + size * 8 / (a.rate * 1000)
            t = self.wire_free
        if now >= self.jit_until:
            self.jit = self.rng.expovariate(1000 / a.jitter) if a.jitter > 0 else 0.0
            self.jit_until = now + self.rng.uniform(0.01, 0.06)
        t += a.delay / 1000 + self.jit
        if a.spike_every > 0:
            ph = (now - t0) % a.spike_every
            hold = a.spike_ms / 1000
            if ph < hold:
                t += hold - ph
        self.last_out = max(self.last_out, t)
        return self.last_out


def main():
    p = argparse.ArgumentParser()
    p.add_argument('server'); p.add_argument('client'); p.add_argument('subnet', type=int)
    for n, d in (('delay', 30), ('jitter', 0), ('loss', 0), ('burst', 1), ('rate', 0), ('spike-every', 0), ('spike-ms', 0)):
        p.add_argument('--' + n, type=float, default=d)
    p.add_argument('--seed', type=int, default=1)
    p.add_argument('--control', default='')
    a = p.parse_args()
    n = a.subnet
    s = tun_in(a.server, f'lab{n}', f'10.77.{n}.1', f'10.77.{n}.2')
    c = tun_in(a.client, f'lab{n}', f'10.77.{n}.2', f'10.77.{n}.1')
    dirs = {s: (c, Dir(a, random.Random(a.seed * 2))), c: (s, Dir(a, random.Random(a.seed * 2 + 1)))}
    q, k = [], 0
    t0 = time.monotonic()
    down, down_at = False, 0.0
    print('ready', flush=True)
    while True:
        now = time.monotonic()
        wait = 0.05 if not q else max(0.0, min(0.05, q[0][0] - now))
        r, _, _ = select.select([s, c], [], [], wait)
        now = time.monotonic()
        if a.control and now - down_at > 0.03:
            down_at = now
            try:
                with open(a.control) as f:
                    down = 'down' in f.read()
            except OSError:
                down = False
        for fd in r:
            to, d = dirs[fd]
            for _ in range(64):
                try:
                    pkt = os.read(fd, 65536)
                except BlockingIOError:
                    break
                if down:
                    continue
                t = d.out_at(now, len(pkt), t0)
                if t is not None:
                    k += 1
                    heapq.heappush(q, (t, k, to, pkt))
        while q and q[0][0] <= time.monotonic():
            _, _, to, pkt = heapq.heappop(q)
            try:
                os.write(to, pkt)
            except OSError:
                pass


main()
