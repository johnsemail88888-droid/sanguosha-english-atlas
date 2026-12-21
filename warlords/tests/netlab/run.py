#!/usr/bin/env python3
"""netlab: play the real game over a bad network and measure what the players see.

  sudo python3 run.py --tree DIR [--tree DIR2 …] [--profile good,wifi,far,mobile,spike] [--clients 4]
                      [--seconds 40] [--runs 1] [--keep OUTDIR] [--json FILE]

Every DIR is a checkout's warlords/ (with node_modules): the lab programs are built against it, so a
"before" worktree and an "after" one meet the same players on the same network (same seeds).
Linux + root (network namespaces, /dev/net/tun). See README.md for what the numbers mean.
"""
import argparse, json, os, shutil, statistics as st, subprocess, time
from concurrent.futures import ThreadPoolExecutor
import analyze

HERE = os.path.dirname(os.path.abspath(__file__))
# one-way delay, jitter (mean, ms), loss (%), loss burst, rate (kbit/s), spike every (s) / length (ms)
PROFILES = {
    'good': dict(delay=15, jitter=2, loss=0, rate=20000),
    'wifi': dict(delay=25, jitter=8, loss=0.5, burst=1.5, rate=20000),
    'far': dict(delay=70, jitter=8, loss=1.0, burst=1.5, rate=20000),
    'mobile': dict(delay=60, jitter=25, loss=2.0, burst=2, rate=6000),
    'spike': dict(delay=25, jitter=5, loss=0.2, rate=20000, spike_every=5, spike_ms=250),
}


def sh(*c):
    subprocess.run(c, check=True)


def netns(tag, n, up):
    names = [f'{tag}srv'] + [f'{tag}c{i}' for i in range(n)]
    for x in names:
        subprocess.run(['ip', 'netns', 'del', x], stderr=subprocess.DEVNULL)
        if up:
            sh('ip', 'netns', 'add', x)
            sh('ip', '-n', x, 'link', 'set', 'lo', 'up')
            # cubic, what most machines use (a namespace may only pick what the kernel allows: best effort)
            subprocess.run(['ip', 'netns', 'exec', x, 'sysctl', '-qw', 'net.ipv4.tcp_congestion_control=cubic'], stderr=subprocess.DEVNULL)


def build(tree):
    dst = os.path.join(tree, 'tests/netlab')
    if os.path.realpath(dst) != os.path.realpath(HERE):
        shutil.rmtree(dst, ignore_errors=True)
        shutil.copytree(HERE, dst, ignore=shutil.ignore_patterns('__pycache__'))
    for e in ('host', 'client'):
        sh('env', f'LAB_ENTRY={e}', 'npx', '--prefix', tree, 'vite', 'build', '-c', os.path.join(dst, 'vite.lab.config.ts'), tree)


def run(tree, prof, clients, seconds, out, seed, players, fault=None, tag='lab'):
    os.makedirs(out, exist_ok=True)
    for f in os.listdir(out):
        os.remove(os.path.join(out, f))
    code = os.path.join(out, 'code')
    procs = []
    netns(tag, clients, True)
    try:
        links = []
        for i in range(clients):
            cmd = ['python3', os.path.join(HERE, 'link.py'), f'{tag}srv', f'{tag}c{i}', str(i + 1), '--seed', str(seed * 100 + i), '--control', os.path.join(out, f'link{i}')]
            for k, v in PROFILES[prof].items():
                cmd += ['--' + k.replace('_', '-'), str(v)]
            p = subprocess.Popen(cmd, stdout=subprocess.PIPE)
            p.stdout.readline()
            links.append(p)
            procs.append(p)
        lab = os.path.join(tree, '.netlab')
        r = subprocess.Popen(['ip', 'netns', 'exec', f'{tag}srv', 'node', os.path.join(HERE, 'relay.mjs'), os.path.join(tree, 'server/relay.mjs'), '7000'], stdout=subprocess.PIPE)
        r.stdout.readline()
        procs.append(r)

        def node(ns, prog, **cfg):
            log = open(os.path.join(out, f'{prog}{cfg.get("index", "")}.log'), 'w')
            p = subprocess.Popen(['ip', 'netns', 'exec', ns, 'node', os.path.join(lab, prog + '.mjs')],
                                 env={**os.environ, 'LAB': json.dumps({**cfg, 'codeFile': code})}, stdout=log, stderr=log)
            procs.append(p)
            return p

        h = node(f'{tag}srv', 'host', url='ws://127.0.0.1:7000/ws', clients=clients, seconds=seconds + 6, out=os.path.join(out, 'host.jsonl'), players=players)
        cs = [node(f'{tag}c{i}', 'client', url=f'ws://10.77.{i + 1}.1:7000/ws', index=i, seconds=seconds, out=os.path.join(out, f'c{i}.jsonl')) for i in range(clients)]
        if fault:
            # (once everybody has been playing for a while)
            while not os.path.exists(os.path.join(out, 'c0.live')):
                time.sleep(0.1)
            time.sleep(5)
            fault(out, tag, clients)
        for p in [*cs, h]:
            p.wait(timeout=seconds + 150)
    finally:
        for p in procs:
            if p.poll() is None:
                p.kill()
        netns(tag, clients, False)


def outage(sec):
    """every link dead for `sec` seconds, then as before"""
    def f(out, tag, clients):
        for w in ('down', ''):
            for i in range(clients):
                with open(os.path.join(out, f'link{i}'), 'w') as fh:
                    fh.write(w)
            if w:
                time.sleep(sec)
    return f


def switch(out, tag, clients):
    """the players change networks (Wi-Fi → mobile): their old connections go silent for good, new ones work"""
    for i in range(clients):
        ns = f'{tag}c{i}'
        txt = subprocess.run(['ip', 'netns', 'exec', ns, 'ss', '-Htn', 'state', 'established'], capture_output=True, text=True).stdout
        for line in txt.splitlines():
            port = line.split()[2].rsplit(':', 1)[1]
            for chain, opt in (('OUTPUT', '--sport'), ('INPUT', '--dport')):
                sh('ip', 'netns', 'exec', ns, 'iptables', '-A', chain, '-p', 'tcp', opt, port, '-j', 'DROP')


FAULTS = {'outage3': outage(3), 'outage8': outage(8), 'switch': switch}


def recovery(out, clients):
    """seconds without news (longest gap between two snapshots) of every player"""
    gaps = []
    for i in range(clients):
        at = [r[1] for r in analyze.load(os.path.join(out, f'c{i}.jsonl')) if r[0] == 'snap']
        gaps.append(max(b - a for a, b in zip(at, at[1:])) / 1000)
    return gaps


def main():
    a = argparse.ArgumentParser()
    a.add_argument('--tree', action='append', required=True)
    a.add_argument('--profile', default='good,wifi,far,mobile,spike')
    a.add_argument('--clients', type=int, default=4)
    a.add_argument('--players', type=int, default=8)
    a.add_argument('--seconds', type=int, default=40)
    a.add_argument('--runs', type=int, default=1)
    a.add_argument('--jobs', type=int, default=2)
    a.add_argument('--tag', default='l', help='namespace prefix (two runs at a time need two)')
    a.add_argument('--keep', default='/tmp/netlab')
    a.add_argument('--fault', default='', help='outage3 | outage8 | switch: seconds without news instead of the table')
    a.add_argument('--json', default='')
    a.add_argument('--no-build', action='store_true')
    o = a.parse_args()
    trees = [os.path.abspath(t) for t in o.tree]
    if not o.no_build:
        for t in trees:
            build(t)
    jobs = [(prof, ti, r) for prof in o.profile.split(',') for r in range(o.runs) for ti in range(len(trees))]

    def one(job):
        prof, ti, r = job
        out = os.path.join(o.keep, f'{prof}-{ti}-{r}')
        run(trees[ti], prof, o.clients, o.seconds, out, r + 1, o.players, FAULTS.get(o.fault), tag=f'{o.tag}{jobs.index(job)}')
        if o.fault:
            print(f'{o.fault} · {prof} · {trees[ti]}: ' + ' '.join(f'{g:.1f} s' for g in recovery(out, o.clients)), flush=True)
            return None
        return analyze.analyze(out)

    # (a few at a time: each needs about half a core, and a busy machine would add stutter of its own)
    with ThreadPoolExecutor(max(1, o.jobs)) as ex:
        got = dict(zip(jobs, ex.map(one, jobs)))
    if o.fault:
        return
    res = {}
    for prof in o.profile.split(','):
        cols = []
        for ti in range(len(trees)):
            rows = [got[(prof, ti, r)] for r in range(o.runs)]
            cols.append({k: st.mean(x[k] for x in rows) for k in rows[0]})
            res[f'{prof}/{ti}'] = cols[-1]
        print(f'\n== {prof}')
        for k in cols[0]:
            print(f'  {k:32s}' + ''.join(f'{c[k]:11.2f}' for c in cols), flush=True)
    if o.json:
        with open(o.json, 'w') as f:
            json.dump(res, f, indent=1)


if __name__ == '__main__':
    main()
