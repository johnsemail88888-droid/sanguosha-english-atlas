# single-file build → warlords-trial/index.html
import sys
src=open(sys.argv[1],encoding='utf8').read(); out=sys.argv[2]
t='<title>三国杀·枪火乱世</title>'; assert src.count(t)==1
meta='<title>三国杀·枪火乱世 手机操作试玩</title>\n    <meta name="claude:search" content="A playable single-player build of a third-person shooter with hidden roles and Three Kingdoms heroes. Pick a hero, then run, aim and fire with on-screen buttons made for phones held sideways; keyboard and mouse work too. Dark, painted battlefield look.">'
open(out+'/index.html','w',encoding='utf8').write(src.replace(t,meta))
