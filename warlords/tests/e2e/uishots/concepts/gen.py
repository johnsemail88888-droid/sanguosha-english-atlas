#!/usr/bin/env python3
"""Writes the key-frame pages (static HTML) for the three interface directions. Round 3."""
import os
HERE=os.path.dirname(os.path.abspath(__file__)); P='/public/assets/'; X='/concepts/art/'
HEAD='''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>{t}</title>
<link rel="stylesheet" href="/fonts/noto-serif-sc/600.css"><link rel="stylesheet" href="/fonts/noto-serif-sc/500.css"><link rel="stylesheet" href="/fonts/noto-sans-sc/500.css"><link rel="stylesheet" href="/fonts/noto-sans-sc/600.css">
<link rel="stylesheet" href="/fonts/ma-shan-zheng/400.css"><link rel="stylesheet" href="/fonts/zcool-xiaowei/400.css"><link rel="stylesheet" href="/concepts/common.css"><script src="/concepts/icons.js"></script><style>{css}</style><body>'''
def page(name,css,body):
    open(f'{HERE}/{name}.html','w').write(HEAD.format(t=name,css=css)+body+'<script>document.querySelectorAll("[data-i]").forEach(e=>{e.insertAdjacentHTML("afterbegin",ic(e.dataset.i,+e.dataset.s||24))})</script></body></html>')
def btn(cls,x,y,d,icon,s): return f'<div class="c b {cls}" style="left:{x}px;top:{y}px;width:{d}px;height:{d}px" data-i="{icon}" data-s="{s}"></div>'
CTRL=''.join([btn('fire',778,316,92,'fire',46),btn('ads',862,226,58,'ads',32),btn('sm',866,304,50,'jump',26),btn('sm dodge',862,378,54,'dodge',28),btn('sm',774,398,46,'reload',24),
 btn('firel',100,196,60,'fire',28),btn('xs',163,206,44,'order',22),btn('xs',215,206,44,'mark',22),btn('xs',724,160,44,'eye',24),
 btn('xs',84,96,44,'horn',22),btn('xs',136,96,44,'chat',22),btn('xs',188,96,44,'menu',22)])
def skill(x,y,d,img,cd=None):
    return f'<div class="c sk {"cool" if cd else ""}" style="left:{x}px;top:{y}px;width:{d}px;height:{d}px"><span><img src="{P}icons/abilities/{img}.webp"></span>{f"<b class=num>{cd}</b>" if cd else ""}</div>'
SK=skill(690,346,60,'zhaoyun_qijin')+skill(706,268,56,'zhaoyun_jiuzhu','11')
STICK='<div class="c stick" style="left:166px;top:322px;width:124px;height:124px"><i></i></div>'
XH='<svg class="a" style="left:458px;top:200px" width="40" height="40" viewBox="0 0 40 40"><g stroke="#17130f" stroke-opacity=".5" stroke-width="3.6"><path d="M20 5v9M20 26v9M5 20h9M26 20h9"/></g><g stroke="#fff" stroke-width="2"><path d="M20 6v7M20 27v7M6 20h7M27 20h7"/></g><circle cx="20" cy="20" r="1.500" fill="#fff"/></svg>'
def dots(x,y,n,of): return f'<div class="a dots" style="left:{x}px;top:{y}px">'+''.join(f'<i class="{"" if k<n else "off"}"></i>' for k in range(of))+'</div>'
PIPS=dots(845,408,2,3)+dots(677,379,2,3)
GUN=lambda g:f'{P}weapons/{g}.webp'
ITEM=lambda i:f'{P}cards/items/{i}.webp'
PORT=lambda h:f'{P}portraits/{h}.webp'
ARROW=lambda c,s:f'<svg class="a" style="left:828px;top:63px" width="16" height="18" viewBox="0 0 16 18"><path d="M8 1l6.500 15.500-6.500-4L1.500 16.500z" fill="{c}" stroke="{s}" stroke-width="1.200"/></svg>'
BASE='''
.dots{display:flex;gap:4px}.dots i{width:6px;height:6px;border-radius:50%;background:var(--on);box-shadow:0 0 0 1px rgba(0,0,0,.35)}.dots i.off{background:rgba(0,0,0,.45)}
.sk span{position:absolute;inset:0;border-radius:50%;overflow:hidden;display:block}.sk img{width:112%;height:112%;margin:-6%}
.sk.cool img{filter:grayscale(1) brightness(.32)}.sk b{position:relative;font:600 22px "Noto Sans SC"}
.stick i{width:52px;height:52px;border-radius:50%}
.pl{position:absolute;border-radius:4px}
.gun .g{position:absolute;object-fit:contain}.gun .m{position:absolute;right:8px;bottom:3px;font:600 22px/24px "Noto Sans SC"}.gun .r{position:absolute;right:8px;top:3px;font:500 13px/15px "Noto Sans SC"}
.it{position:absolute;top:334px;width:44px;height:48px;text-align:center}.it img{position:absolute;left:8px;top:3px;width:28px;height:28px;border-radius:50%}.it u{position:absolute;left:0;right:0;bottom:1px;text-decoration:none;font:500 13px/15px "Noto Sans SC"}.it b{position:absolute;right:2px;top:2px;min-width:15px;padding:0 3px;border-radius:3px;font:600 12px/15px "Noto Sans SC"}
.hp{position:absolute;left:254px;top:388px;width:352px;height:10px;overflow:hidden}.hp i{position:absolute;inset:0 18% 0 0}.hp s{position:absolute;top:0;bottom:0;width:2px}
.hpn{position:absolute;left:614px;top:381px;font:600 20px/24px "Noto Sans SC"}
'''
def lower(paper):
    items=''.join(f'<div class="it pl k" style="left:{x}px"><img src="{ITEM(i)}"><u>{n}</u>{"<b>2</b>" if q else ""}</div>' for x,i,n,q in [(446,'tao','桃',1),(494,'jiu','酒',0),(542,'wuxie','无懈',0)])+'<div class="it pl e" style="left:590px"></div>'
    return f'''<div class="gun pl {paper}" style="left:254px;top:334px;width:118px;height:48px"><img class="g" style="left:6px;top:7px;width:74px;height:36px" src="{X}gun-longdan.png"><span class="r num">120</span><span class="m num">24</span></div>
<div class="gun pl k" style="left:376px;top:334px;width:66px;height:48px"><img class="g" style="left:4px;top:2px;width:40px;height:30px;mix-blend-mode:screen;filter:brightness(1.7)" src="{GUN('pistol')}"><span class="m num" style="font-size:16px;line-height:20px">12</span></div>
{items}<div class="hp"><i></i><s style="left:25%"></s><s style="left:50%"></s><s style="left:75%"></s></div><div class="hpn sh num">328</div>'''
# the table: every player's face, and what they have publicly claimed to be
SEATS=[(317,'liubei','主','lord',0),(347,'zhangfei','','',0),(377,'sunshangxiang','忠','loyal',0),(407,'huangzhong','','',0),(549,'zhouyu','','',0),(579,'xiahouyuan','反','rebel',0),(609,'zhugeliang','','',0),(639,'zhangliao','','',1)]
def roster(): return ''.join(f'<div class="c seat {"dead" if d else ""}" style="left:{x}px;top:27px;width:27px;height:27px"><span><img src="{PORT(h)}"></span>{f"<em class={r}>{c}</em>" if c else ""}</div>' for x,h,c,r,d in SEATS)
SEAT='''.seat span{position:absolute;inset:0;border-radius:50%;overflow:hidden}.seat img{position:absolute;width:66px;left:-19px;top:-3px}
.seat em{position:absolute;left:5px;top:20px;width:17px;height:17px;border-radius:3px;font:600 12px/17px "Noto Sans SC";text-align:center;color:#17130f;background:#e0c060}.seat em.rebel{background:#e4604f}.seat em.lord{background:#e8b64a}
.seat.dead img{filter:grayscale(1) brightness(.5)}'''
# ───────────────────────── A 虎符 ─────────────────────────
A=BASE+SEAT+'''
:root{--ink:#17130f;--iv:#ece6d6;--iv2:#c9c1ae;--gold:#dba94a;--on:#dba94a}
body{color:var(--iv)}
.sh{text-shadow:0 0 3px rgba(0,0,0,.6),0 1px 2px rgba(0,0,0,.8)}
.b{color:var(--iv);background:rgba(23,19,15,.60);box-shadow:inset 0 0 0 1px rgba(219,169,74,.42)}
.fire{background:#241d13 url(/concepts/art/bz-ring.png) center/100% 100%;box-shadow:none;color:#f0c468}
.sk{background:#15150f;box-shadow:0 0 0 2px var(--gold)}.sk.cool{box-shadow:0 0 0 1px rgba(236,230,214,.4)}
.stick{background:rgba(23,19,15,.26);box-shadow:inset 0 0 0 1px rgba(219,169,74,.5)}.stick i{background:rgba(236,230,214,.7)}
.pl.k,.pl.on{background:rgba(23,19,15,.72)}.pl.on{box-shadow:inset 0 0 0 1.5px var(--gold)}.pl.e{box-shadow:inset 0 0 0 1px rgba(236,230,214,.3);background:rgba(23,19,15,.3)}.it b{background:var(--gold);color:var(--ink)}
.hp{background:rgba(23,19,15,.8)}.hp i{background:var(--iv)}.hp s{background:var(--ink)}
.seat{box-shadow:0 0 0 1px var(--gold)}.seat.dead{box-shadow:0 0 0 1px #777}
.fd{position:absolute;right:192px;font:500 13px/22px "Noto Sans SC";padding:0 8px;background:rgba(23,19,15,.62);border-radius:4px}
'''
hudA=f'''<img class="bg" src="/scene.jpg">
<img class="a" src="{X}bz-half.png" style="left:60px;top:11px;height:52px">
<div class="a pl k" style="left:122px;top:13px;padding:3px 10px 4px"><div style="font:600 16px/22px 'Noto Serif SC'">保护主公</div><div style="font-size:13px;line-height:18px;color:var(--iv2)">刘备 <span class="num">260</span></div></div>
<div class="a pl k" style="left:432px;top:12px;width:92px;height:34px;text-align:center"><span style="font-size:13px;color:var(--iv2)">缩圈</span> <span style="font:600 20px/33px 'Noto Sans SC'" class="num">1:28</span></div>{roster()}
<img class="a" src="/map.svg" style="left:784px;top:18px;width:104px;height:104px;border-radius:50%">{ARROW('#ece6d6','#17130f')}
<img class="a" src="{X}bz-mirror.png" style="left:774px;top:8px;width:124px">
<div class="fd" style="top:52px">张飞 击倒 张辽</div><div class="fd" style="top:78px">孙尚香 自称 忠臣</div>
'''+XH+STICK+CTRL+SK+PIPS+lower('on')
page('A-hud',A,hudA)
SKL=[('zhaoyun_longdan','龙胆','被动','能连闪 3 次，每次闪避后 2.5 秒内伤害加 40%'),('zhaoyun_qijin','七进七出','冷却 14 秒','无敌冲刺 7 米，穿过的敌人受 40 伤害，可存 3 次'),('zhaoyun_jiuzhu','长坂救主','冷却 24 秒','冲到 20 米内的武将身边，两人各得 120 护盾')]
CAND=[('zhaoyun','赵云'),('zhouyu','周瑜'),('zhangliao','张辽'),('huangzhong','黄忠'),('diaochan','貂蝉')]
FACE='''.cd{position:relative;width:52px}.cd span{display:block;width:52px;height:66px;overflow:hidden;position:relative}.cd img{position:absolute;width:118px;left:-33px;top:-6px}.cd p{font:500 13px/20px "Noto Sans SC";text-align:center}.cd.x img{filter:grayscale(1) brightness(.62)}'''
def cands(CAND=CAND): return ''.join(f'<div class="cd {"on" if i==0 else "x" if i==2 else ""}"><span><img src="{PORT(h)}"></span><p>{"已选" if i==2 else n}</p></div>' for i,(h,n) in enumerate(CAND))
selA=f'''<style>{FACE}
.row{{display:grid;grid-template-columns:40px 1fr;gap:12px;margin-bottom:11px}}.row .im{{width:40px;height:40px;border-radius:50%;overflow:hidden;box-shadow:0 0 0 1.5px var(--gold)}}.row img{{width:112%;margin:-6%}}
.row h4{{font:600 16px/21px "Noto Serif SC";display:flex;justify-content:space-between}}.row h4 em{{font:500 13px/21px "Noto Sans SC";color:var(--iv2)}}.row p{{font-size:13px;line-height:18px;color:var(--iv2)}}
.cd.on span{{box-shadow:0 0 0 2px var(--gold)}}.cd.on p{{color:var(--gold)}}</style>
<div class="a" style="inset:0;background:#14140f"></div>
<div class="a" style="left:372px;right:0;top:0;bottom:0;overflow:hidden;-webkit-mask:linear-gradient(90deg,transparent,#000 30%)"><img src="{PORT('zhaoyun')}" style="position:absolute;left:0;top:-52px;width:584px;filter:saturate(.72) brightness(.92)"></div>
<div class="a" style="left:372px;right:0;bottom:0;height:150px;background:linear-gradient(0deg,#14140f,transparent)"></div>
<div class="a num" style="right:62px;top:20px;font:600 22px 'Noto Sans SC'" >18</div>
<div class="a" style="left:58px;top:14px;font:600 88px/96px 'Noto Serif SC';color:var(--gold)">赵云</div>
<div class="a" style="left:256px;top:44px;font:500 16px/24px 'Noto Serif SC'">蜀国少年将军<br><span style="font:500 13px/20px 'Noto Sans SC';color:var(--iv2)">体力 400</span></div>
<div class="a" style="left:62px;top:120px;width:346px">'''+''.join(f'<div class="row"><div class="im"><img src="{P}icons/abilities/{i}.webp"></div><div><h4>{n}<em>{c}</em></h4><p>{t}</p></div></div>' for i,n,c,t in SKL)+f'''</div>
<div class="a" style="left:62px;top:326px;display:flex;gap:10px">{cands()}</div>
<img class="a" src="{X}bz-ok.png" style="right:58px;bottom:24px;width:260px">'''
page('A-sel',A,selA)
# ───────────────────────── B 檄文 ─────────────────────────
B=BASE+SEAT+'''
:root{--ink:#17130f;--pp:#f1e9d8;--pp2:#d3c9b6;--red:#c92a1b;--on:#f1e9d8}
body{color:var(--pp)}
.sh{text-shadow:0 1px 2px rgba(0,0,0,.8),0 0 4px rgba(0,0,0,.5)}
.b{color:var(--pp);isolation:isolate}.b::before{content:"";position:absolute;inset:-2px;z-index:-1;background:rgba(23,19,15,.64);-webkit-mask:url(/concepts/art/seal-c.png) center/106% 106%}
.fire::before{inset:0;background:var(--red)}.fire::after{content:"";position:absolute;inset:-4px;z-index:-2;background:var(--pp);-webkit-mask:url(/concepts/art/seal-c.png) center/106% 106%;rotate:40deg}
.firel{color:var(--pp)}.firel::before{background:rgba(201,42,27,.86);rotate:70deg}
.sk{background:var(--ink);box-shadow:0 0 0 2.5px var(--pp)}.sk.cool{box-shadow:none}
.stick{background:rgba(23,19,15,.28);box-shadow:inset 0 0 0 1.5px rgba(241,233,216,.45)}.stick i{background:rgba(241,233,216,.82)}
.br{font-family:"Ma Shan Zheng"}
.pl.k{background:rgba(23,19,15,.66)}.pl.on{background:var(--pp) url(/concepts/art/paper.jpg) center/300px;color:var(--ink)}.pl.e{background:rgba(23,19,15,.3)}.it b{background:var(--pp);color:var(--ink)}
.hp{background:rgba(23,19,15,.78)}.hp i{background:var(--pp)}.hp s{background:var(--ink)}
.seat{box-shadow:0 0 0 1.5px var(--pp)}.seat.dead{box-shadow:0 0 0 1.5px #8d857a}.seat.dead::after{content:"";position:absolute;left:-8px;right:-8px;top:8px;height:11px;rotate:-38deg;background:var(--red);-webkit-mask:url(/concepts/art/br-strike.png) center/100% 100%}
.fd{position:absolute;right:192px;font:500 13px/22px "Noto Sans SC";padding:0 8px;background:rgba(23,19,15,.66);border-radius:4px}
.seal{position:relative;display:grid;place-items:center;font-family:"Ma Shan Zheng";color:var(--ink);isolation:isolate}.seal::before{content:"";position:absolute;inset:0;z-index:-1;background:var(--c);-webkit-mask:url(/concepts/art/seal-sq.png) center/108% 108%}
.zhu{--c:#e8b64a}.zhong{--c:#e0c060}.fan{--c:#d94a3a}.nei{--c:#5aa0e0}
.paper{background:var(--pp) url(/concepts/art/paper.jpg) center/900px;color:var(--ink)}
'''
hudB=f'''<img class="bg" src="/scene.jpg">
<div class="a" style="left:88px;top:9px;width:176px;height:54px;background:rgba(23,19,15,.78);-webkit-mask:url({X}br-plate.png) center/100% 100%"></div>
<div class="a seal zhong" style="left:61px;top:10px;width:52px;height:52px;font-size:40px">忠</div>
<div class="a" style="left:121px;top:12px"><div class="br" style="font-size:24px;line-height:27px">保护主公</div><div style="display:flex;gap:6px;align-items:center;font-size:13px;line-height:18px">刘备<div style="width:58px;height:5px;background:rgba(241,233,216,.28)"><div style="width:52%;height:100%;background:var(--pp)"></div></div></div></div>
<div class="a pl k" style="left:432px;top:12px;width:92px;height:34px;text-align:center"><span style="font-size:13px;color:var(--pp2)">缩圈</span> <span style="font:600 20px/33px 'Noto Sans SC'" class="num">1:28</span></div>{roster()}
<div class="a paper" style="left:774px;top:10px;width:124px;height:124px;-webkit-mask:url({X}print-sq.png) center/107% 107%"></div>
<img class="a" src="/map.svg" style="left:779px;top:15px;width:114px;height:114px">{ARROW('#f1e9d8','#17130f')}
<div class="fd" style="top:52px">张飞 击倒 张辽</div><div class="fd" style="top:78px">孙尚香 自称 忠臣</div>
'''+XH+STICK+CTRL+SK+PIPS+lower('on')
page('B-hud',B,hudB)
def bsel(hero,name,field,meta,SKL,gun,CAND,size,top,dx=0,gy=296,gw=196,gr=-4): return f'''<style>{FACE}
.sk2{{display:grid;grid-template-columns:36px 1fr;gap:11px;margin-bottom:11px}}.sk2 .im{{width:36px;height:36px;margin-top:3px;border-radius:50%;overflow:hidden}}.sk2 .im img{{width:112%;margin:-6%}}.sk2 h4{{font:400 23px/25px "Ma Shan Zheng";display:flex;justify-content:space-between;align-items:baseline}}.sk2 em{{font:500 13px/20px "Noto Sans SC";color:#6b6053}}.sk2 p{{font-size:13px;line-height:18px;color:#3d352c}}
.cd span{{background:var(--ink)}}.cd.on span{{box-shadow:0 0 0 3px var(--pp)}}.cd p{{margin-top:3px;background:rgba(23,19,15,.66)}}.cd.on p{{background:var(--pp);color:var(--ink);margin-left:-3px;margin-right:-3px;}}
.cd.x::after{{content:"";position:absolute;left:-7px;right:-7px;top:24px;height:15px;rotate:-42deg;background:var(--red);-webkit-mask:url({X}br-strike.png) center/100% 100%}}
.edge{{position:absolute;top:0;bottom:0;right:0}}</style>
<div class="a" style="inset:0;background:{field}"></div>
<div class="a" style="left:128px;top:0;width:520px;height:440px;overflow:hidden;-webkit-mask:linear-gradient(90deg,transparent,#000 24%)"><img src="{PORT(hero)}" style="position:absolute;left:{dx}px;top:-14px;width:520px"></div>
<div class="a br" style="left:44px;top:{top}px;width:206px;font-size:{size}px;line-height:206px;writing-mode:vertical-rl;white-space:nowrap">{name}</div>
<div class="edge" style="width:358px;background:#d9ccb3;-webkit-mask:linear-gradient(#000,#000) right/309px 100% no-repeat,url({X}edge-lip.png) left/50px 100% no-repeat"></div>
<div class="edge paper" style="width:358px;-webkit-mask:linear-gradient(#000,#000) right/309px 100% no-repeat,url({X}edge-top.png) left/50px 100% no-repeat"></div>
<div class="a" style="left:640px;top:20px;width:254px;color:var(--ink)">
<div style="display:flex;justify-content:space-between;align-items:baseline;height:32px;margin-bottom:8px"><span style="font-size:13px">{meta}</span><span class="num" style="font:600 22px/32px 'Noto Sans SC'">18</span></div>'''+''.join(f'<div class="sk2"><div class="im"><img src="{P}icons/abilities/{i}.webp"></div><div><h4>{n}<em>{c}</em></h4><p>{t}</p></div></div>' for i,n,c,t in SKL)+f'''</div>
<img class="a" src="{X}gun-{gun}.png" style="left:640px;top:{gy}px;width:{gw}px;rotate:{gr}deg">
<div class="a" style="right:58px;bottom:21px;width:176px;height:48px;background:var(--red);-webkit-mask:url({X}print-btn.png) center/104% 108%"></div><div class="a br" style="right:58px;bottom:21px;width:176px;height:48px;display:grid;place-items:center;font-size:30px">选定</div>
<div class="a" style="left:286px;bottom:21px;display:flex;gap:9px">{cands(CAND)}</div>'''
SSX=[('sunshangxiang_xiaoji','枭姬','被动','掉甲、掉马或残血时，加速 3 秒，弹药全满，得 1 张锦囊'),('sunshangxiang_jieyin','结姻','冷却 16 秒','你和准星处的男武将各回 100 体力'),('sunshangxiang_gongyao','弓腰姬','冷却 14 秒','扇形射出 5 支爆炸箭，每支 30 伤害')]
page('B-sel',B,bsel('zhaoyun','赵云','#7f1a12','蜀，体力 400',SKL,'longdan',CAND,212,-6))
page('B-sel2',B,bsel('sunshangxiang','孙尚香','#1f4a3a','吴，体力 300',SSX,'xiaoji',[('sunshangxiang','孙尚香'),('xuchu','许褚'),('liubei','刘备'),('lubu','吕布'),('zhenji','甄姬')],142,4,gy=244,gw=112,gr=0))
OV=[('liubei','刘备','主','主','zhu','zhu',1,0),('zhaoyun','赵云','','忠','','zhong',3,0),('zhangfei','张飞','','忠','','zhong',2,0),('sunshangxiang','孙尚香','忠','反','zhong','fan',2,1),('huangzhong','黄忠','','反','','fan',1,0),('zhouyu','周瑜','忠','内','zhong','nei',1,1),('zhugeliang','诸葛亮','','反','','fan',0,0),('zhangliao','张辽','反','反','fan','fan',0,0)]
def slip(h,n,claim,true,cc,tc,k,lie):
    c=f'<div class="seal {cc}" style="width:28px;height:28px;font-size:21px">{claim}</div>' if claim else '<div style="font-size:13px;line-height:28px;color:#8b7f70">没说</div>'
    return f'<div class="sl {"me" if h=="zhaoyun" else ""}"><span class="f"><img src="{PORT(h)}"></span><h5 class="br">{n}</h5><div class="cl {"lie" if lie else ""}">{c}</div><div class="seal {tc}" style="width:38px;height:38px;font-size:30px;margin:7px auto 0">{true}</div><p class="num">{k}</p></div>'
over=f'''<style>.sl{{width:64px;text-align:center}}.f{{display:block;position:relative;width:50px;height:58px;margin:0 auto;overflow:hidden}}.f img{{position:absolute;width:112px;left:-31px;top:-5px}}.sl h5{{font-weight:400;font-size:22px;line-height:30px;white-space:nowrap}}.sl.me h5{{color:var(--red)}}
.cl{{position:relative;height:28px;display:grid;place-items:center;margin-top:4px}}.cl.lie::after{{content:"";position:absolute;left:4px;right:4px;top:8px;height:13px;rotate:-24deg;background:var(--red);-webkit-mask:url({X}br-strike.png) center/100% 100%}}.sl p{{font:600 16px/24px "Noto Sans SC";margin-top:6px}}
.lb{{position:absolute;left:62px;font-size:13px;line-height:20px;color:#6b6053}}</style>
<div class="a paper" style="inset:0"></div>
<div class="a" style="left:714px;right:0;top:0;bottom:0;background:#7f1a12;-webkit-mask:linear-gradient(#000,#000) right/200px 100% no-repeat,url({X}edge-top.png) left/50px 100% no-repeat"></div>
<div class="a br" style="right:66px;top:22px;writing-mode:vertical-rl;font-size:44px;line-height:52px;letter-spacing:.03em;height:380px">孙尚香假扮忠臣<br>赵子龙救主长坂</div>
<div class="a br" style="left:62px;top:14px;font-size:38px;line-height:46px;color:var(--ink)">第七回，主公得胜</div>
<div class="lb" style="top:167px">自称</div><div class="lb" style="top:207px">真身</div><div class="lb" style="top:246px">击倒</div>
<div class="a" style="left:100px;top:72px;display:flex;gap:11px;color:var(--ink)">{''.join(slip(*o) for o in OV)}</div>
<div class="a" style="left:62px;top:304px;width:600px;color:#3d352c;font-size:13px;line-height:22px">这一局骗得最久的是孙尚香，装了 6 分 12 秒忠臣，被张飞揭穿。<br>你救起主公 1 次，造成 1240 伤害。</div>
<div class="a" style="left:62px;bottom:24px;width:176px;height:48px;background:var(--red);-webkit-mask:url({X}print-btn.png) center/104% 108%"></div><div class="a br" style="left:62px;bottom:24px;width:176px;height:48px;display:grid;place-items:center;font-size:28px">再来一局</div>
<div class="a" style="left:264px;bottom:24px;height:48px;line-height:48px;color:var(--ink);font-size:16px">回大厅</div>'''
page('B-over',B,over)
# ───────────────────────── C 青绿 ─────────────────────────
Cc=BASE+SEAT+'''
:root{--silk:#f2ebd9;--az:#17485c;--mal:#4fb08e;--gold:#c79a48;--ink:#17323c;--on:#f2ebd9}
body{color:var(--ink)}
.sh{text-shadow:0 1px 2px rgba(8,30,38,.9),0 0 4px rgba(8,30,38,.6);color:var(--silk)}
.b{color:var(--silk);background:rgba(16,50,64,.72)}
.fire{background:var(--az);box-shadow:0 0 0 4px var(--silk),0 0 0 5px var(--gold)}.firel{background:var(--az);box-shadow:0 0 0 2px var(--silk)}
.sk{background:var(--az);box-shadow:0 0 0 2.5px var(--silk);color:var(--silk)}.sk.cool{box-shadow:none}
.stick{background:rgba(16,50,64,.28);box-shadow:inset 0 0 0 1.5px rgba(242,235,217,.55)}.stick i{background:rgba(242,235,217,.85)}
.xw{font-family:"ZCOOL XiaoWei"}
.silk{background:var(--silk) url(/concepts/art/silk.jpg) center/600px}
.pl.k{background:rgba(16,50,64,.76);color:var(--silk)}.pl.on{background:var(--silk) url(/concepts/art/silk.jpg) center/600px}.pl.e{background:rgba(16,50,64,.34)}.it b{background:var(--silk);color:var(--ink)}
.hp{background:rgba(16,50,64,.82);border-radius:5px}.hp i{background:var(--mal)}.hp s{background:#103240}
.seat{box-shadow:0 0 0 1.5px var(--silk)}.seat.dead{box-shadow:0 0 0 1.5px #6d8086}
.fd{position:absolute;right:192px;font:500 13px/22px "Noto Sans SC";padding:0 8px;background:rgba(16,50,64,.76);color:var(--silk);border-radius:4px}
'''
hudC=f'''<img class="bg" src="/scene.jpg">
<div class="a silk" style="left:62px;top:0;width:44px;height:64px;box-shadow:inset 0 0 0 3px var(--silk),inset 0 0 0 4px var(--gold)"><div style="font:600 28px/70px 'Noto Serif SC';text-align:center">忠</div></div>
<div class="a pl k" style="left:114px;top:12px;padding:3px 10px 4px"><div class="xw" style="font-size:20px;line-height:23px">保护主公</div><div style="font-size:13px;line-height:18px">刘备 <span class="num">260</span></div></div>
<div class="a pl on" style="left:432px;top:12px;width:92px;height:34px;text-align:center"><span style="font-size:13px">缩圈</span> <span style="font:600 20px/33px 'Noto Sans SC'" class="num">1:28</span></div>{roster()}
<div class="a silk" style="left:774px;top:10px;width:124px;height:124px;border-radius:50%"></div><img class="a" src="/map.svg" style="left:780px;top:16px;width:112px;height:112px;border-radius:50%;box-shadow:0 0 0 1px var(--gold)">{ARROW('#f2ebd9','#17323c')}
<div class="fd" style="top:52px">张飞 击倒 张辽</div><div class="fd" style="top:78px">孙尚香 自称 忠臣</div>
'''+XH+STICK+CTRL+SK+PIPS+lower('on')
page('C-hud',Cc,hudC)
selC=f'''<style>{FACE}
.row{{margin-bottom:14px}}.row h4{{font:400 21px/25px "ZCOOL XiaoWei";display:flex;justify-content:space-between;align-items:baseline}}.row em{{font:500 13px/20px "Noto Sans SC";color:#4d666d}}.row p{{font-size:13px;line-height:19px;color:#2f4a52}}
.cd span{{box-shadow:0 0 0 3px var(--silk)}}.cd.on span{{box-shadow:0 0 0 3px var(--az)}}.cd p{{margin-top:5px;background:var(--silk)}}.cd.on p{{background:var(--az);color:var(--silk);margin-left:-3px;margin-right:-3px}}</style>
<img class="bg" src="{X}shan.jpg" style="object-position:50% 60%">
<div class="a" style="left:244px;top:0;width:350px;height:440px;overflow:hidden;box-shadow:0 0 0 5px var(--silk),0 0 0 6px var(--gold)"><img src="{PORT('zhaoyun')}" style="width:350px;position:absolute;left:0;top:-10px"></div>
<div class="a silk" style="left:62px;top:0;width:150px;height:318px;box-shadow:inset 0 0 0 4px var(--silk),inset 0 0 0 5px var(--gold)"></div>
<div class="a xw" style="left:86px;top:26px;writing-mode:vertical-rl;font-size:98px;line-height:102px">赵云</div>
<div class="a" style="left:62px;top:240px;width:150px;text-align:center;font-size:13px;line-height:20px"><span class="xw" style="font-size:18px;line-height:26px">蜀国少年将军</span><br>体力 400</div>
<div class="a silk" style="left:626px;top:20px;width:276px;height:318px;padding:14px 20px 0;border-radius:4px"><div style="display:flex;justify-content:space-between;align-items:baseline;font-size:13px;margin-bottom:12px"><span>选一名武将</span><span class="num" style="font:600 22px/28px 'Noto Sans SC'">18</span></div>'''+''.join(f'<div class="row"><h4>{n}<em>{c}</em></h4><p>{t}</p></div>' for i,n,c,t in SKL)+f'''</div>
<div class="a" style="left:264px;bottom:20px;display:flex;gap:12px">{cands()}</div>
<div class="a xw" style="left:626px;bottom:24px;width:276px;height:54px;border-radius:4px;background:var(--az);color:var(--silk);display:grid;place-items:center;font-size:26px">选定</div>'''
page('C-sel',Cc,selC)
