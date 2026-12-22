"""What the players saw, against what really happened (netlab logs → numbers). See README.md."""
import bisect, json, math, os, statistics as st


def pct(xs, p):
    if not xs:
        return 0.0
    s = sorted(xs)
    return s[min(len(s) - 1, int(p / 100 * len(s)))]


def load(f):
    with open(f) as fh:
        return [json.loads(x) for x in fh if x.strip()]


def analyze(out):
    host = load(os.path.join(out, 'host.jsonl'))
    ticks = {}       # tick → (wall, {id: pos})
    tick_ms = []
    applied = {}     # (pid, seq) → (wall, tick)
    aims = {}        # (pid, seq) → [(target, pos)] as the host judged it
    for r in host:
        if r[0] == 'tick':
            ticks[r[2]] = (r[1], {e[0]: e[1:] for e in r[4:]})
            tick_ms.append(r[3])
        elif r[0] == 'in':
            applied.setdefault((r[3], r[4]), (r[1], r[2]))
        elif r[0] == 'aim':
            aims.setdefault((r[2], r[3]), (r[4], r[5:8], r[1], r[8]))
    order = sorted(ticks)
    walls = [ticks[t][0] for t in order]

    def truth_speed(eid, wall):
        """the entity's real speed around that wall time (m/s), None when it teleported / is unknown"""
        i = bisect.bisect_left(walls, wall)
        if i < 3 or i + 3 >= len(order):
            return None
        a, b = ticks[order[i - 3]], ticks[order[i + 3]]
        if eid not in a[1] or eid not in b[1]:
            return None
        p, q = a[1][eid], b[1][eid]
        return math.hypot(q[0] - p[0], q[2] - p[2]) / 0.2

    m = {k: [] for k in ('age', 'indelay', 'aimerr', 'corr', 'down', 'up', 'ping')}
    freeze = jump = frames = 0
    jerk = []
    corr_n = corr_big = 0
    dry = 0
    own_jerk = []
    secs = 0.0
    lost_inputs = sent_n = 0
    for f in sorted(os.listdir(out)):
        if not (f.startswith('c') and f.endswith('.jsonl')):
            continue
        rows = load(os.path.join(out, f))
        end = next(r for r in rows if r[0] == 'end')
        pid, me = end[7], end[6]
        m['down'].append(end[2] / 1024)
        m['up'].append(end[3] / 1024)
        m['ping'].append(end[4] or 0)
        fr = [r for r in rows if r[0] == 'f']
        secs += (fr[-1][1] - fr[0][1]) / 1000
        # ── the others: how old, how smooth
        lastpos = {}
        lasterr = 0
        for r in fr:
            w = r[1]
            t = ticks.get(r[2])
            if t:
                m['age'].append(w - t[0])
            dry += r[5]
            if r[4] != lasterr:
                lasterr = r[4]
                if lasterr > 0.05:
                    corr_n += 1
                    m['corr'].append(lasterr)
                if lasterr > 0.5:
                    corr_big += 1
            for e in r[6:]:
                p = lastpos.get(e[0])
                if p and 5 < w - p[0] < 60:
                    dt = (w - p[0]) / 1000
                    vx, vz = (e[1] - p[1]) / dt, (e[3] - p[3]) / dt
                    v = math.hypot(vx, vz)
                    age_w = t[0] if t else w - 150
                    tv = truth_speed(e[0], age_w)
                    if tv is not None and tv < 14:
                        frames += 1
                        if tv > 2.5 and v < 0.2 * tv:
                            freeze += 1
                        if v > 2.0 * max(tv, 6.5) + 2:
                            jump += 1
                    lastpos[e[0]] = (w, e[1], e[2], e[3], vx, vz)
                    if p[4] is not None and tv is not None and tv < 14:
                        # change of on-screen speed from one frame to the next: stutter
                        jerk.append(math.hypot(vx - p[4], vz - p[5]))
                else:
                    lastpos[e[0]] = (w, e[1], e[2], e[3], None, None)
        # ── my own hero: speed changes on screen beyond what my keys can do
        pv = None
        for a, b in zip(fr, fr[1:]):
            if not a[3] or not b[3] or not 5 < b[1] - a[1] < 60:
                pv = None
                continue
            dt = (b[1] - a[1]) / 1000
            v = ((b[3][0] - a[3][0]) / dt, (b[3][2] - a[3][2]) / dt)
            if pv:
                own_jerk.append(math.hypot(v[0] - pv[0], v[1] - pv[1]))
            pv = v
        # ── my input: when it counts, and whether the host sees the target where I do
        for r in rows:
            if r[0] != 'send' or r[1] < walls[0] or r[1] > fr[-1][1] - 1500:
                continue
            sent_n += 1
            got = applied.get((pid, r[2]))
            if not got:
                lost_inputs += 1
                continue
            m['indelay'].append(got[0] - r[1])
            j = aims.get((pid, r[2]))
            if j and j[0] == r[4]:
                m['aimerr'].append(math.hypot(j[1][0] - r[5], j[1][1] - r[6], j[1][2] - r[7]))
    mins = secs / 60
    return {
        'others: shown age ms p50': pct(m['age'], 50),
        'others: shown age ms p95': pct(m['age'], 95),
        'others: frozen frames %': 100 * freeze / max(1, frames),
        'others: jump frames /min': jump / mins,
        'others: stutter m/s p95': pct(jerk, 95),
        'others: stutter m/s p99': pct(jerk, 99),
        'others: buffer dry %': 100 * dry / max(1, secs * 60),
        'me: corrections >5cm /min': corr_n / mins,
        'me: corrections >50cm /min': corr_big / mins,
        'me: correction cm p95': 100 * pct(m['corr'], 95),
        'me: stutter m/s p99': pct(own_jerk, 99),
        'input: takes effect ms p50': pct(m['indelay'], 50),
        'input: takes effect ms p95': pct(m['indelay'], 95),
        'input: frames lost %': 100 * lost_inputs / max(1, sent_n),
        'aim: target off by cm p50': 100 * pct(m['aimerr'], 50),
        'aim: target off by cm p95': 100 * pct(m['aimerr'], 95),
        'aim: off by >30cm %': 100 * sum(e > 0.3 for e in m['aimerr']) / max(1, len(m['aimerr'])),
        'net: down KB/s': st.mean(m['down']),
        'net: up KB/s': st.mean(m['up']),
        'net: ping ms': st.mean(m['ping']),
        'host: tick ms p50': pct(tick_ms, 50),
        'host: tick ms p99': pct(tick_ms, 99),
    }


if __name__ == '__main__':
    import sys
    for k, v in analyze(sys.argv[1]).items():
        print(f'{k:34s} {v:10.3f}')
