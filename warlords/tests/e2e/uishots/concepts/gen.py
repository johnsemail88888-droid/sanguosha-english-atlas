#!/usr/bin/env python3
"""Writes the key-frame pages (static HTML) for the three interface directions."""
import os
HERE=os.path.dirname(os.path.abspath(__file__))
P='/public/assets/'
HEAD='''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>{t}</title>
<link rel="stylesheet" href="/fonts/noto-serif-sc/600.css"><link rel="stylesheet" href="/fonts/noto-serif-sc/500.css"><link rel="stylesheet" href="/fonts/noto-sans-sc/500.css"><link rel="stylesheet" href="/fonts/noto-sans-sc/600.css">
<link rel="stylesheet" href="/fonts/ma-shan-zheng/400.css"><link rel="stylesheet" href="/fonts/zcool-xiaowei/400.css"><link rel="stylesheet" href="/concepts/common.css"><script src="/concepts/icons.js"></script><style>{css}</style><body>'''
def page(name,css,body):
    open(f'{HERE}/{name}.html','w').write(HEAD.format(t=name,css=css)+body+'<script>document.querySelectorAll("[data-i]").forEach(e=>{e.insertAdjacentHTML("afterbegin",ic(e.dataset.i,+e.dataset.s||24))})</script></body></html>')
# thumb positions: the phone-control branch's 和平精英 arrangement, on a 956x440 screen with 62 pt side insets
def btn(cls,x,y,d,icon,s): return f'<div class="c b {cls}" style="left:{x}px;top:{y}px;width:{d}px;height:{d}px" data-i="{icon}" data-s="{s}"></div>'
CTRL=''.join([btn('fire',778,316,92,'fire',46),btn('ads',862,226,58,'ads',32),btn('sm',866,304,50,'jump',26),btn('sm dodge',862,378,54,'dodge',28),btn('sm',774,398,46,'reload',24),
 btn('firel',100,196,58,'fire',28),btn('xs',158,206,38,'order',20),btn('xs',204,206,38,'mark',20),btn('xs',724,156,38,'eye',21)])
def skill(x,y,d,img,cd=None,extra=''):
    return f'<div class="c sk {"cool" if cd else ""}" style="left:{x}px;top:{y}px;width:{d}px;height:{d}px"><img src="{P}icons/abilities/{img}.webp">{f"<b class=num>{cd}</b>" if cd else ""}{extra}</div>'
SK=skill(692,346,58,'zhaoyun_qijin')+skill(708,270,56,'zhaoyun_jiuzhu','11')
STICK='<div class="c stick" style="left:166px;top:322px;width:124px;height:124px"><i></i></div>'
XH='<svg class="a xh" style="left:458px;top:200px" width="40" height="40" viewBox="0 0 40 40"><g stroke="#fff" stroke-width="2"><path d="M20 6v7M20 27v7M6 20h7M27 20h7"/></g><circle cx="20" cy="20" r="1.4" fill="#fff"/></svg>'
GUN=lambda g:f'{P}weapons/{g}.webp'
ITEM=lambda i:f'{P}cards/items/{i}.webp'
# ───────────────────────── A 虎符 ─────────────────────────
A='''
:root{--ink:#0f100d;--iv:#ece6d6;--iv2:rgba(236,230,214,.66);--gold:#dba94a}
body{color:var(--iv)}
.sh{text-shadow:0 0 3px rgba(0,0,0,.55),0 1px 2px rgba(0,0,0,.7)}
.b{color:var(--iv);background:rgba(15,16,13,.40);box-shadow:inset 0 0 0 1px rgba(236,230,214,.22)}
.fire{background:rgba(15,16,13,.62) url(/concepts/art/bz-ring.png) center/100% 100%;box-shadow:none;color:var(--gold)}
.sk{overflow:hidden;background:#15150f;box-shadow:0 0 0 1.5px rgba(219,169,74,.85)}
.sk img{width:112%;height:112%;filter:grayscale(1) contrast(1.25) brightness(1.15) sepia(.75) saturate(1.7)}
.sk.cool{box-shadow:0 0 0 1px rgba(236,230,214,.25)}.sk.cool img{filter:grayscale(1) brightness(.42)}
.sk b{position:absolute;font:600 22px "Noto Sans SC";}
.stick{background:rgba(15,16,13,.22);box-shadow:inset 0 0 0 1px rgba(236,230,214,.28)}.stick i{width:52px;height:52px;border-radius:50%;background:rgba(236,230,214,.62)}
'''
hudA='''<img class="bg" src="/scene.jpg">
<div class="a" style="inset:0;background:linear-gradient(rgba(8,9,7,.42),transparent 17%,transparent 70%,rgba(8,9,7,.46))"></div>
<img class="a" src="/concepts/art/bz-tiger-s.png" style="left:62px;top:13px;width:88px;filter:drop-shadow(0 2px 4px rgba(0,0,0,.6))">
<div class="a sh" style="left:160px;top:15px"><div style="font:600 18px/22px 'Noto Serif SC'">忠臣</div><div style="font-size:12px;line-height:18px;color:var(--iv2)">守住主公刘备</div></div>
<div class="a sh" style="left:378px;top:12px;width:200px;text-align:center"><div style="font:600 20px/24px 'Noto Sans SC'" class="num">1:28</div><div style="font-size:12px;line-height:16px;color:var(--iv2)">后缩圈，往东北走</div></div>
<div class="a" style="left:776px;top:10px;width:122px;height:122px;border-radius:50%;overflow:hidden;clip-path:circle(50px at 61px 61px)"><img src="/map.jpg" style="width:122px;height:122px;object-fit:cover;filter:saturate(.62) brightness(.86)"></div>
<svg class="a" style="left:829px;top:62px" width="16" height="18" viewBox="0 0 16 18"><path d="M8 0l7 17-7-4.500L1 17z" fill="#ece6d6"/></svg>
<img class="a" src="/concepts/art/bz-mirror.png" style="left:776px;top:10px;width:122px;filter:drop-shadow(0 2px 5px rgba(0,0,0,.55))">
<div class="a sh" style="right:192px;top:14px;text-align:right"><span style="font-size:12px;color:var(--iv2)">存活 </span><span class="num" style="font:600 18px 'Noto Sans SC'">7</span></div>
<div class="a sh" style="right:192px;top:44px;text-align:right;font-size:12px;line-height:20px;color:var(--iv2)"><div><b style="color:var(--iv);font-weight:500">张飞</b> 击倒 夏侯惇</div><div>孙尚香 自称 <b style="color:var(--gold);font-weight:500">忠臣</b></div></div>
<div class="a" style="left:62px;top:86px;display:flex;gap:10px;color:var(--iv2)"><span data-i="horn" data-s="22"></span><span data-i="chat" data-s="22"></span><span data-i="menu" data-s="22"></span></div>
'''+XH+STICK+CTRL+SK+'''
<div class="a dpips" style="left:850px;top:409px;display:flex;gap:4px"><i></i><i></i><i class="off"></i></div>
<style>.dpips i{width:6px;height:6px;rotate:45deg;background:var(--gold)}.dpips i.off{background:rgba(236,230,214,.3)}
.w{position:absolute;top:338px;height:46px;width:112px;}.w img{position:absolute;left:0;top:2px;width:78px;height:44px;object-fit:contain;mix-blend-mode:screen}
.w .m{position:absolute;right:0;bottom:4px;font:600 22px/24px "Noto Sans SC"}.w .r{position:absolute;right:0;top:0;font-size:12px;color:var(--iv2)}
.it{position:absolute;top:342px;width:38px;height:42px}.it img{width:38px;height:38px;border-radius:50%}.it b{position:absolute;right:-3px;bottom:-1px;font:600 14px/16px "Noto Sans SC"}
.it.e{border-radius:50%;height:38px;box-shadow:inset 0 0 0 1px rgba(236,230,214,.28)}
.seg{height:9px;flex:1;background:rgba(15,16,13,.62);position:relative;overflow:hidden}.seg i{position:absolute;inset:0;background:var(--iv)}
</style>
<div class="w sh" style="left:284px"><img src="'''+GUN('longdan')+'''"><span class="r">120</span><span class="m num">24</span></div>
<div class="a" style="left:284px;top:386px;width:112px;height:2px;background:var(--gold)"></div>
<div class="w sh" style="left:408px;width:84px;opacity:.62"><img src="'''+GUN('pistol')+'''" style="width:52px"><span class="m num" style="font-size:16px">12</span></div>
<div class="it sh" style="left:506px"><img src="'''+ITEM('tao')+'''"><b>2</b></div><div class="it sh" style="left:550px"><img src="'''+ITEM('jiu')+'''"></div><div class="it sh" style="left:594px"><img src="'''+ITEM('wuxie')+'''"></div><div class="it e" style="left:638px;width:34px;height:34px;top:344px"></div>
<div class="a" style="left:284px;top:397px;width:340px;display:flex;gap:3px"><div class="seg"><i></i></div><div class="seg"><i></i></div><div class="seg"><i></i></div><div class="seg"><i style="right:72%"></i></div></div>
<div class="a sh num" style="left:634px;top:390px;font:600 18px/22px 'Noto Sans SC'">328</div>
'''
page('A-hud',A,hudA)
selA='''
<style>.nm{font:600 104px/108px "Noto Serif SC";letter-spacing:.04em;color:var(--gold)}
.row{display:grid;grid-template-columns:40px 1fr;gap:12px;align-items:start;margin-bottom:12px}.row .im{width:40px;height:40px;border-radius:50%;overflow:hidden;box-shadow:0 0 0 1px rgba(219,169,74,.6)}.row img{width:100%;filter:grayscale(1) contrast(1.25) brightness(1.15) sepia(.75) saturate(1.7)}
.row h4{font:600 16px/20px "Noto Serif SC"}.row p{font-size:12px;line-height:17px;color:var(--iv2)}
.card{width:62px;height:82px;overflow:hidden;position:relative;opacity:.62}.card img{width:100%;height:100%;object-fit:cover;object-position:50% 12%;filter:saturate(.7)}.card.on{opacity:1;box-shadow:0 0 0 2px var(--gold)}.card.on img{filter:none}
</style>
<div class="a" style="inset:0;background:#14140f"></div>
<div class="a" style="left:330px;right:0;top:0;bottom:0;overflow:hidden;-webkit-mask:linear-gradient(90deg,transparent,#000 34%)"><img src="'''+P+'''portraits/zhaoyun.webp" style="position:absolute;left:0;top:-70px;width:626px;filter:saturate(.62) brightness(.80) contrast(1.05)"></div>
<div class="a" style="inset:0;background:linear-gradient(90deg,#14140f 34%,transparent 62%),linear-gradient(0deg,rgba(15,15,11,.94),transparent 34%)"></div>
<div class="a" style="left:62px;top:20px;font-size:13px;color:var(--iv2)">选一名武将</div>
<div class="a num" style="left:0;right:0;top:16px;text-align:center;font:600 22px 'Noto Sans SC'">0:18</div>
<div class="a nm" style="left:58px;top:42px">赵云</div>
<div class="a" style="left:300px;top:66px;font:500 14px/22px 'Noto Serif SC';color:var(--iv)">蜀<br>少年将军<br><span style="color:var(--iv2)">体力 400</span></div>
<div class="a" style="left:62px;top:168px;width:372px">
<div class="row"><div class="im"><img src="'''+P+'''icons/abilities/zhaoyun_longdan.webp"></div><div><h4>龙胆</h4><p>能连闪 3 次，每次闪完 2.5 秒内伤害加 40%</p></div></div>
<div class="row"><div class="im"><img src="'''+P+'''icons/abilities/zhaoyun_qijin.webp"></div><div><h4>七进七出</h4><p>无敌冲刺 7 米，穿过的敌人受 40 伤害，存 3 次</p></div></div>
<div class="row"><div class="im"><img src="'''+P+'''icons/abilities/zhaoyun_jiuzhu.webp"></div><div><h4>长坂救主</h4><p>冲到 20 米内的武将身边，两人各得 120 护盾</p></div></div></div>
<div class="a" style="left:62px;top:336px;display:flex;gap:8px">'''+''.join(f'<div class="card {"on" if i==0 else ""}"><img src="{P}portraits/{h}.webp"></div>' for i,h in enumerate(['zhaoyun','zhouyu','xiahoudun','huangzhong','diaochan']))+'''</div>
<img class="a" src="/concepts/art/bz-tiger-s.png" style="left:618px;top:300px;width:200px;filter:drop-shadow(0 8px 14px rgba(0,0,0,.75))">
<div class="a" style="right:62px;top:334px;width:0"></div>
<div class="a" style="right:62px;top:352px;width:66px;text-align:center;font:600 22px/28px 'Noto Serif SC';color:#14140f;background:var(--gold);padding:8px 0;height:44px">选定</div>
'''
page('A-sel',A,selA)
# ───────────────────────── B 檄文 ─────────────────────────
B='''
:root{--ink:#17130f;--pp:#f1e9d8;--pp2:rgba(241,233,216,.72);--red:#c92a1b}
body{color:var(--pp)}
.sh{text-shadow:0 1px 2px rgba(0,0,0,.75),0 0 4px rgba(0,0,0,.45)}
.b{color:var(--pp);background:rgba(23,19,15,.58)}
.fire{background:none;color:var(--pp)}.fire::before{content:"";position:absolute;inset:-4px;background:var(--red);-webkit-mask:url(/concepts/art/seal-c.png) center/100% 100%;z-index:-1}
.firel{background:none}.firel::before{content:"";position:absolute;inset:-2px;background:rgba(201,42,27,.62);-webkit-mask:url(/concepts/art/seal-c.png) center/100% 100%;z-index:-1;rotate:70deg}
.sk{overflow:hidden;background:var(--pp)}.sk img{width:118%;height:118%;filter:grayscale(1) invert(1) contrast(1.5) brightness(1.12);mix-blend-mode:multiply}
.sk.cool{background:rgba(23,19,15,.72)}.sk.cool img{filter:grayscale(1) brightness(.5);mix-blend-mode:normal;opacity:.6}.sk b{position:absolute;font:600 22px "Noto Sans SC"}
.stick{background:rgba(23,19,15,.26)}.stick i{width:52px;height:52px;border-radius:50%;background:rgba(241,233,216,.78)}
.br{font-family:"Ma Shan Zheng"}
.strike{position:relative;display:inline-block}.strike::after{content:"";position:absolute;left:-6px;right:-8px;top:42%;height:9px;background:var(--red);-webkit-mask:url(/concepts/art/br-strike.png) center/100% 100%}
'''
hudB='''<img class="bg" src="/scene.jpg">
<div class="a" style="left:62px;top:12px;width:52px;height:52px"><div style="position:absolute;inset:0;background:var(--red);-webkit-mask:url(/concepts/art/seal-sq.png) center/100% 100%"></div><div class="br" style="position:absolute;inset:0;display:grid;place-items:center;font-size:40px;color:var(--pp)">忠</div></div>
<div class="a sh" style="left:122px;top:16px"><div class="br" style="font-size:22px;line-height:24px">守住主公</div><div style="font-size:12px;line-height:18px;color:var(--pp2)">刘备还剩 260</div></div>
<div class="a" style="left:372px;top:6px;width:226px;height:42px;background:rgba(23,19,15,.80);-webkit-mask:url(/concepts/art/br-plate.png) center/100% 100%"></div>
<div class="a" style="left:384px;top:13px;width:190px;text-align:center"><span class="num" style="font:600 20px/26px 'Noto Sans SC'">1:28</span><span style="font-size:13px;color:var(--pp2);margin-left:8px">后缩圈</span></div>
<div class="a" style="left:776px;top:12px;width:120px;height:120px;-webkit-mask:url(/concepts/art/seal-sq.png) center/108% 108%"><img src="/map.jpg" style="width:120px;height:120px;object-fit:cover;filter:grayscale(1) sepia(.35) contrast(1.15) brightness(1.18)"><div style="position:absolute;inset:0;background:#efe2c6;mix-blend-mode:multiply"></div></div>
<svg class="a" style="left:828px;top:63px" width="16" height="18" viewBox="0 0 16 18"><path d="M8 0l7 17-7-4.500L1 17z" fill="#c92a1b"/></svg>
<div class="a sh" style="right:192px;top:14px;text-align:right;font-size:13px;line-height:22px"><div>存活 <b class="num" style="font:600 18px 'Noto Sans SC'">7</b></div><div style="margin-top:6px">张飞 <span class="strike" style="margin-left:10px">夏侯惇</span></div><div style="color:var(--pp2)">孙尚香自称忠臣</div></div>
<div class="a sh" style="left:62px;top:86px;display:flex;gap:10px;color:var(--pp)"><span data-i="horn" data-s="22"></span><span data-i="chat" data-s="22"></span><span data-i="menu" data-s="22"></span></div>
'''+XH+STICK+CTRL+SK+'''
<div class="a dp" style="left:851px;top:409px;display:flex;gap:4px"><i></i><i></i><i class="off"></i></div>
<style>.dp i{width:6px;height:6px;border-radius:50%;background:var(--pp)}.dp i.off{background:rgba(241,233,216,.32)}
.slip{position:absolute;top:336px;height:44px;background:var(--pp) url(/concepts/art/paper.jpg) center/300px;color:var(--ink)}.slip.k{background:rgba(23,19,15,.62);color:var(--pp)}
.slip .g{position:absolute;left:4px;top:3px;width:74px;height:38px;object-fit:contain}.slip .m{position:absolute;right:8px;bottom:3px;font:600 22px/24px "Noto Sans SC"}.slip .r{position:absolute;right:8px;top:2px;font-size:12px;opacity:.7}
.cd{position:absolute;top:336px;width:38px;height:44px;background:var(--pp) url(/concepts/art/paper.jpg) center/300px;color:var(--ink);text-align:center}.cd .br{font-size:28px;line-height:40px}.cd .n{position:absolute;right:3px;bottom:1px;font:600 12px "Noto Sans SC"}.cd.e{background:rgba(23,19,15,.34)}
</style>
<div class="slip" style="left:284px;width:118px"><img class="g" style="filter:invert(1) grayscale(1) contrast(1.4);mix-blend-mode:multiply" src="'''+GUN('longdan')+'''"><span class="r num">120</span><span class="m num">24</span></div>
<div class="slip k" style="left:408px;width:88px"><img class="g" style="width:46px;filter:grayscale(1);mix-blend-mode:screen" src="'''+GUN('pistol')+'''"><span class="m num" style="font-size:16px">12</span></div>
<div class="cd" style="left:506px"><div class="br" style="color:var(--red)">桃</div><span class="n">2</span></div><div class="cd" style="left:548px"><div class="br">酒</div></div><div class="cd" style="left:590px"><div class="br">懈</div></div><div class="cd e" style="left:632px"></div>
<div class="a" style="left:280px;top:386px;width:352px;height:24px;background:rgba(23,19,15,.72);-webkit-mask:url(/concepts/art/br-bar.png) center/100% 100%"></div>
<div class="a" style="left:280px;top:386px;width:352px;height:24px;-webkit-mask:url(/concepts/art/br-bar.png) center/100% 100%"><div style="position:absolute;inset:3px 21% 3px 2px;background:var(--pp)"></div></div>
<div class="a sh num" style="left:636px;top:386px;font:600 18px/24px 'Noto Sans SC'">328</div>
'''
page('B-hud',B,hudB)
names=['赵云','周瑜','夏侯惇','黄忠','貂蝉']
selB='''
<style>.tag{position:relative;width:46px;height:132px;background:var(--pp) url(/concepts/art/paper.jpg) center/400px;color:var(--ink);display:grid;place-items:center;writing-mode:vertical-rl;font:400 27px/46px "Ma Shan Zheng";letter-spacing:.06em}
.tag.on{background:var(--ink);color:var(--pp);height:150px}.tag.x{opacity:.72}.tag.x::after{content:"";position:absolute;left:50%;top:50%;width:130px;height:20px;translate:-50% -50%;rotate:78deg;background:var(--red);-webkit-mask:url(/concepts/art/br-strike.png) center/100% 100%}
.sk2{margin-bottom:12px}.sk2 h4{font:400 23px/26px "Ma Shan Zheng"}.sk2 p{font-size:13px;line-height:19px;color:#4b4238}
</style>
<div class="a" style="inset:0;background:#7f1a12"></div>
<div class="a" style="left:120px;top:0;width:470px;height:440px;overflow:hidden;-webkit-mask:linear-gradient(90deg,transparent,#000 22%,#000 80%,transparent)"><img src="'''+P+'''portraits/zhaoyun.webp" style="position:absolute;left:-14px;top:-14px;width:500px"></div>
<div class="a br" style="left:50px;top:-8px;font-size:216px;line-height:206px;writing-mode:vertical-rl;color:var(--pp)">赵云</div>
<div class="a" style="right:0;top:0;bottom:0;width:372px;background:var(--pp) url(/concepts/art/paper.jpg) center/900px;-webkit-mask:linear-gradient(#000,#000) right/352px 100% no-repeat,url(/concepts/art/br-edge.png) left/40px 100% no-repeat"></div>
<div class="a" style="left:622px;top:24px;width:270px;color:var(--ink)">
<div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:14px"><span style="font-size:13px">蜀，体力 400</span><span class="num" style="font:600 24px 'Noto Sans SC';color:var(--red)">18</span></div>
<div class="sk2"><h4>龙胆</h4><p>能连闪 3 次，每次闪完 2.5 秒内伤害加 40%</p></div><div class="sk2"><h4>七进七出</h4><p>无敌冲刺 7 米，穿过的敌人受 40 伤害，存 3 次</p></div><div class="sk2"><h4>长坂救主</h4><p>冲到 20 米内的武将身边，两人各得 120 护盾</p></div></div>
<div class="a" style="left:300px;top:'''+'262px'+'''"></div>
<div class="a" style="left:318px;bottom:21px;display:flex;gap:6px;align-items:flex-end">'''+''.join(f'<div class="tag {"on" if i==0 else "x" if i==2 else ""}">{n}</div>' for i,n in enumerate(names))+'''</div>
<div class="a" style="right:62px;bottom:21px;width:210px;height:62px;background:var(--red);-webkit-mask:url(/concepts/art/br-plate.png) center/100% 100%"></div><div class="a br" style="right:62px;bottom:21px;width:190px;height:62px;display:grid;place-items:center;font-size:34px">出战</div>
'''
page('B-sel',B,selB)
# ───────────────────────── C 青绿 ─────────────────────────
Cc='''
:root{--silk:#f2ebd9;--az:#17485c;--az2:#2b7082;--mal:#3f8d74;--gold:#c79a48;--ink:#17323c}
body{color:var(--ink)}
.sh{text-shadow:0 1px 2px rgba(8,30,38,.8),0 0 4px rgba(8,30,38,.5);color:var(--silk)}
.b{color:var(--az);background:rgba(242,235,217,.80)}
.fire{background:var(--az);color:var(--silk);box-shadow:0 0 0 3px var(--silk),0 0 0 4px var(--gold)}.firel{background:rgba(23,72,92,.78);color:var(--silk)}
.sk{overflow:hidden;background:var(--az);box-shadow:0 0 0 2.5px var(--silk)}.sk img{width:112%;height:112%;filter:grayscale(1) contrast(1.2) brightness(1.3) sepia(1) hue-rotate(135deg) saturate(1.3)}
.sk.cool{background:var(--az)}.sk.cool img{opacity:.22}.sk b{position:absolute;font:600 22px "Noto Sans SC";color:var(--silk)}
.stick{background:rgba(242,235,217,.24);box-shadow:inset 0 0 0 1.5px rgba(242,235,217,.6)}.stick i{width:52px;height:52px;border-radius:50%;background:rgba(242,235,217,.88)}
.xw{font-family:"ZCOOL XiaoWei"}
.silk{background:var(--silk) url(/concepts/art/silk.jpg) center/600px}
'''
hudC='''<img class="bg" src="/scene.jpg">
<div class="a silk" style="left:62px;top:0;width:34px;height:78px;box-shadow:inset 0 0 0 3px var(--silk),inset 0 0 0 4px var(--gold)"><div class="xw" style="writing-mode:vertical-rl;font-size:23px;line-height:34px;letter-spacing:.04em;height:78px;text-align:center;padding-top:6px">忠臣</div></div>
<div class="a sh" style="left:106px;top:14px"><div class="xw" style="font-size:20px;line-height:24px">守住主公</div><div style="font-size:12px;line-height:18px;opacity:.85">刘备还剩 260</div></div>
<div class="a silk" style="left:404px;top:12px;width:148px;height:32px;display:flex;align-items:center;justify-content:center;gap:8px;border-radius:4px"><span class="num" style="font:600 19px 'Noto Sans SC'">1:28</span><span style="font-size:13px">后缩圈</span></div>
<div class="a" style="left:833px;top:128px;width:6px;height:40px;background:linear-gradient(90deg,#6b4a2b,#a57b4c,#5a3c22);border-radius:0 0 3px 3px"></div>
<div class="a silk" style="left:776px;top:12px;width:120px;height:120px;border-radius:50%"></div>
<img class="a" src="/map.jpg" style="left:782px;top:18px;width:108px;height:108px;border-radius:50%;object-fit:cover;box-shadow:0 0 0 1px var(--gold)">
<svg class="a" style="left:828px;top:63px" width="16" height="18" viewBox="0 0 16 18"><path d="M8 0l7 17-7-4.500L1 17z" fill="#f2ebd9" stroke="#17323c"/></svg>
<div class="a sh" style="right:192px;top:14px;text-align:right;font-size:13px;line-height:22px"><div>存活 <b class="num" style="font:600 18px 'Noto Sans SC'">7</b></div><div style="margin-top:4px">张飞 击倒 夏侯惇</div><div style="opacity:.85">孙尚香 自称忠臣</div></div>
<div class="a sh" style="left:62px;top:90px;display:flex;gap:10px"><span data-i="horn" data-s="22"></span><span data-i="chat" data-s="22"></span><span data-i="menu" data-s="22"></span></div>
'''+XH+STICK+CTRL+SK+'''
<style>.ws{position:absolute;top:336px;height:44px;border-radius:4px}.ws .g{position:absolute;left:4px;top:3px;width:74px;height:38px;object-fit:contain;filter:invert(1) grayscale(1) contrast(1.4) brightness(1.1);mix-blend-mode:multiply}.ws .m{position:absolute;right:8px;bottom:2px;font:600 22px/24px "Noto Sans SC"}.ws .r{position:absolute;right:8px;top:2px;font-size:12px;opacity:.7}
.ci{position:absolute;top:338px;width:38px;height:38px}.ci img{width:38px;height:38px;border-radius:50%;box-shadow:0 0 0 2px var(--silk)}.ci b{position:absolute;right:-4px;bottom:-3px;min-width:16px;text-align:center;font:600 12px/16px "Noto Sans SC";background:var(--silk);border-radius:8px}</style>
<div class="ws silk" style="left:284px;width:118px;box-shadow:inset 0 -3px 0 var(--mal)"><img class="g" src="'''+GUN('longdan')+'''"><span class="r num">120</span><span class="m num">24</span></div>
<div class="ws silk" style="left:408px;width:88px;opacity:.72"><img class="g" style="width:46px" src="'''+GUN('pistol')+'''"><span class="m num" style="font-size:16px">12</span></div>
<div class="ci" style="left:508px"><img src="'''+ITEM('tao')+'''"><b>2</b></div><div class="ci" style="left:552px"><img src="'''+ITEM('jiu')+'''"></div><div class="ci" style="left:596px"><img src="'''+ITEM('wuxie')+'''"></div><div class="ci" style="left:640px;border-radius:50%;box-shadow:inset 0 0 0 2px rgba(242,235,217,.6)"></div>
<div class="a silk" style="left:284px;top:389px;width:350px;height:16px;border-radius:8px;padding:3px"><div style="height:10px;border-radius:5px;background:rgba(23,72,92,.22);position:relative;overflow:hidden"><div style="position:absolute;inset:0 18% 0 0;background:var(--mal)"></div><i style="position:absolute;left:25%;top:0;bottom:0;width:2px;background:var(--silk)"></i><i style="position:absolute;left:50%;top:0;bottom:0;width:2px;background:var(--silk)"></i><i style="position:absolute;left:75%;top:0;bottom:0;width:2px;background:var(--silk)"></i></div></div>
<div class="a sh num" style="left:642px;top:386px;font:600 18px/22px 'Noto Sans SC'">328</div>
'''
page('C-hud',Cc,hudC)
selC='''
<style>.row{margin-bottom:12px}.row h4{font:400 20px/24px "ZCOOL XiaoWei"}.row p{font-size:13px;line-height:19px;color:#3c5257}
.leaf{width:60px;height:84px;padding:3px;border-radius:2px}.leaf img{width:100%;height:100%;object-fit:cover;object-position:50% 12%}.leaf.on{translate:0 -8px;box-shadow:0 0 0 2px var(--az)}</style>
<img class="bg" src="/concepts/art/shan.jpg" style="object-position:50% 60%">
<div class="a" style="left:0;right:0;top:0;height:14px;background:var(--az)"></div><div class="a" style="left:0;right:0;top:14px;height:1px;background:var(--gold)"></div>
<div class="a" style="left:0;right:0;bottom:0;height:14px;background:var(--az)"></div><div class="a" style="left:0;right:0;bottom:14px;height:1px;background:var(--gold)"></div>
<div class="a" style="left:300px;top:34px;width:300px;height:372px;border-radius:150px 150px 4px 4px;overflow:hidden;box-shadow:0 0 0 6px var(--silk),0 0 0 7px var(--gold)"><img src="'''+P+'''portraits/zhaoyun.webp" style="width:330px;position:absolute;left:-15px;top:-12px"></div>
<div class="a xw" style="left:206px;top:44px;writing-mode:vertical-rl;font-size:76px;line-height:78px">赵云</div>
<div class="a xw" style="left:176px;top:52px;writing-mode:vertical-rl;font-size:18px;line-height:24px">蜀国少年将军</div>
<div class="a" style="left:62px;top:28px;width:92px;font-size:13px;line-height:20px">选一名武将<div class="num" style="font:600 30px/40px 'Noto Sans SC'">0:18</div></div>
<div class="a silk" style="left:628px;top:34px;width:266px;height:260px;padding:18px 18px 0;border-radius:4px"><div class="row"><h4>龙胆</h4><p>能连闪 3 次，每次闪完 2.5 秒内伤害加 40%</p></div><div class="row"><h4>七进七出</h4><p>无敌冲刺 7 米，穿过的敌人受 40 伤害，存 3 次</p></div><div class="row"><h4>长坂救主</h4><p>冲到 20 米内的武将身边，两人各得 120 护盾</p></div></div>
<div class="a" style="left:628px;top:'''+'318px'+'''"></div>
<div class="a" style="left:62px;top:318px;display:flex;gap:6px">'''+''.join(f'<div class="leaf silk {"on" if i==0 else ""}"><img src="{P}portraits/{h}.webp"></div>' for i,h in enumerate(['zhaoyun','zhouyu','huangzhong']))+'''</div>
<div class="a xw" style="right:62px;top:330px;width:266px;height:56px;border-radius:4px;background:var(--az);color:var(--silk);display:grid;place-items:center;font-size:26px">选定赵云</div>
'''
page('C-sel',Cc,selC)
