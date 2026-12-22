# single-file build → warlords-trial/{index.html, game.html}: held upright (rotation lock, an app that
# does not turn), index.html shows the game turned by a quarter in a frame; held sideways it is the game itself
import sys
src=open(sys.argv[1],encoding='utf8').read(); out=sys.argv[2]
t='<title>三国杀·枪火乱世</title>'; assert src.count(t)==1
meta='<title>三国杀·枪火乱世 手机操作试玩</title>\n    <meta name="claude:search" content="A playable single-player build of a third-person shooter with hidden roles and Three Kingdoms heroes. Pick a hero, then run, aim and fire with on-screen buttons made for phones held sideways; keyboard and mouse work too. Dark, painted battlefield look.">'
boot='''
    <script>
      (function () {
        var up = function () { return innerHeight > innerWidth; };
        if (!up() || innerWidth > 820 || !matchMedia('(pointer: coarse)').matches) return;
        window.stop();
        document.documentElement.innerHTML = '<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover"><title>三国杀·枪火乱世 手机操作试玩</title><style>html,body{margin:0;height:100%;background:#0e0906;overflow:hidden;touch-action:none}iframe{position:fixed;border:0;transform-origin:0 0}#p{position:fixed;visibility:hidden;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)}</style></head><body><div id="p"></div></body>';
        var f = document.createElement('iframe');
        f.allow = 'fullscreen; gyroscope; accelerometer; autoplay';
        var fit = function () {
          var W = innerWidth, H = innerHeight, t = up(), c = getComputedStyle(document.getElementById('p'));
          f.style.cssText = t ? 'width:' + H + 'px;height:' + W + 'px;top:0;left:' + W + 'px;transform:rotate(90deg)' : 'width:' + W + 'px;height:' + H + 'px;top:0;left:0';
          // the screen's top edge is the game's left edge now
          var i = t ? { l: c.paddingTop, r: c.paddingBottom, t: c.paddingRight, b: c.paddingLeft } : { l: c.paddingLeft, r: c.paddingRight, t: c.paddingTop, b: c.paddingBottom };
          if (f.contentWindow) f.contentWindow.postMessage({ sgInsets: i }, '*');
        };
        f.onload = fit;
        f.src = 'game.html';
        document.body.appendChild(f);
        addEventListener('resize', fit);
        fit();
      })();
    </script>'''
inner='''
    <style>.sg-root { --sal: var(--fl, 0px) !important; --sar: var(--fr, 0px) !important; --sat: var(--ft, 0px) !important; --sab: var(--fb, 0px) !important; }</style>
    <script>
      addEventListener('message', function (e) {
        var i = e.source === parent && e.data && e.data.sgInsets;
        if (i) ['l', 'r', 't', 'b'].forEach(function (k) { if (/^[0-9.]+px$/.test(i[k])) document.documentElement.style.setProperty('--f' + k, i[k]); });
      });
    </script>'''
open(out+'/index.html','w',encoding='utf8').write(src.replace(t,meta+boot))
open(out+'/game.html','w',encoding='utf8').write(src.replace(t,meta+inner))
