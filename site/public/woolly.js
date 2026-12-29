var ye=`:host {
  --size: min(98vw, 84dvh, 610px);
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 40;
}
* {
  box-sizing: border-box;
}
button {
  cursor: pointer;
}
[hidden] {
  display: none !important;
}
#scene,
#toy {
  position: fixed;
  pointer-events: none;
  inset: 0;
  margin: auto;
  width: var(--size);
  height: var(--size);
  color: #171933;
  z-index: 3;
}
#toy {
  pointer-events: auto;
  background: none;
  padding: 0;
  border: 0;
  border-radius: 48%;
  touch-action: none;
  -webkit-tap-highlight-color: transparent;
  user-select: none;
  -webkit-user-select: none;
}
#toy:focus-visible {
  outline: 3px dashed #ec522f;
  outline-offset: 4px;
}
#toy.lure {
  inset: auto;
  margin: 0;
  width: 52px;
  height: 52px;
  left: calc(var(--anchor) - 26px);
  top: var(--rest);
}
#toy.lure.one {
  left: calc(42% - 26px);
  top: min(26vh, 165px);
}
#toy.lure.two {
  left: calc(78% - 26px);
  top: min(33vh, 226px);
}
#toy.caught {
  width: calc(var(--size) * 0.47);
  height: calc(var(--size) * 0.44);
}
.rope {
  position: absolute;
  bottom: 50%;
  left: calc(50% - 4px);
  width: 8px;
  height: 110vh;
  border: 2px solid #171933;
  background: repeating-linear-gradient(125deg, #fa4222 0 4px, #ffab50 4px 6px, #be2118 6px 9px);
  pointer-events: none;
  box-shadow: 0 0 0 2px white;
}
.caught .rope {
  bottom: 87%;
}
svg {
  overflow: visible;
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.sticker {
  filter: drop-shadow(0 0 2px white) drop-shadow(0 0 2px white) drop-shadow(0 4px 2px #16173226);
}
.lure svg {
  animation: twitch 5s infinite;
  transform-origin: 50% 0;
}
.lure[data-dodging] svg {
  animation-play-state: paused;
}
@keyframes twitch {
  0%,
  80%,
  100% {
    transform: none;
  }
  84%,
  92% {
    transform: rotate(18deg);
  }
  88%,
  96% {
    transform: rotate(-16deg);
  }
}
#peek {
  position: fixed;
  top: 0;
  left: 6%;
  width: min(31vw, 150px);
  height: auto;
}
#status {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
#hint {
  position: absolute;
  top: 78%;
  left: 50%;
  transform: translateX(-50%);
  white-space: nowrap;
  background: #fff9ea;
  padding: 4px 12px;
  border: 2px solid;
  border-radius: 20px;
  font: bold 14px system-ui;
}
@media (prefers-reduced-motion: reduce) {
  #toy.lure,
  .lure svg {
    transition: none;
    animation: none;
  }
}
#skyline {
  position: fixed;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  z-index: 2;
}
#skyline svg {
  position: absolute;
  top: 50%;
  left: 50%;
  translate: -50% -50%;
  width: var(--diameter);
  height: var(--diameter);
}
/* The shell viewBox runs from -110 to 110 on each axis. */
#skyline svg > g {
  transform-box: view-box;
  transform-origin: 0 0;
  opacity: 0;
}
#wash {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 1;
  background-color: rgba(255, 248, 233, 0.94);
  background-image: radial-gradient(
    ellipse 52vw calc(var(--size) * 0.56) at 50% calc(50% - var(--size) * 0.27),
    #fff9ed 0%,
    #fff9edeb 30%,
    #fff9ed00 94%
  );
  backdrop-filter: blur(13px);
  mask-image: radial-gradient(
    ellipse max(64vw, var(--size) * 0.92) max(58dvh, var(--size) * 0.88) at 50% 47%,
    black 0%,
    black 39%,
    #000e 52%,
    #0007 70%,
    #0002 86%,
    transparent 100%
  );
}
`;var we={en:{catch:"Catch the wool pompom",again:"Catch the pompom again",pull:"Tap or pull the pompom to catch the sheep",charge:"Press repeatedly or hold to make fireworks",hint:"Tap or hold",replay:"Play with the sheep again",greeting:"Happy New Year!",announcement:"Happy New Year 2027!"},ja:{catch:"\u6BDB\u7CF8\u306E\u30DD\u30F3\u30DD\u30F3\u3092\u3064\u304B\u307E\u3048\u308B",again:"\u3082\u3046\u4E00\u5EA6\u30DD\u30F3\u30DD\u30F3\u3092\u3064\u304B\u307E\u3048\u308B",pull:"\u30DD\u30F3\u30DD\u30F3\u3092\u30BF\u30C3\u30D7\u3059\u308B\u304B\u5F15\u3063\u3071\u308B\u3068\u3001\u3072\u3064\u3058\u304C\u51FA\u3066\u304F\u308B\u3088",charge:"\u4F55\u5EA6\u304B\u62BC\u3059\u304B\u3001\u62BC\u3057\u7D9A\u3051\u3066\u82B1\u706B\u3092\u4E0A\u3052\u3088\u3046",hint:"\u30BF\u30C3\u30D7\u304B\u9577\u62BC\u3057",replay:"\u3072\u3064\u3058\u3068\u3082\u3046\u4E00\u5EA6\u904A\u3076",greeting:"\u3042\u3051\u307E\u3057\u3066\u304A\u3081\u3067\u3068\u3046\uFF01",announcement:"2027\u5E74\u3001\u3042\u3051\u307E\u3057\u3066\u304A\u3081\u3067\u3068\u3046\uFF01"},"zh-Hans":{catch:"\u6293\u4F4F\u6BDB\u7EBF\u7403",again:"\u518D\u6293\u4E00\u6B21\u6BDB\u7EBF\u7403",pull:"\u8F7B\u70B9\u6216\u62C9\u52A8\u6BDB\u7EBF\u7403\uFF0C\u6293\u4F4F\u5C0F\u7F8A",charge:"\u8FDE\u7EED\u8F7B\u70B9\u6216\u957F\u6309\uFF0C\u653E\u70DF\u82B1",hint:"\u8F7B\u70B9\u6216\u957F\u6309",replay:"\u518D\u548C\u5C0F\u7F8A\u73A9\u4E00\u6B21",greeting:"\u65B0\u5E74\u5FEB\u4E50\uFF01",announcement:"2027 \u5E74\u65B0\u5E74\u5FEB\u4E50\uFF01"}};function We(){let w=document.documentElement.lang,b=w==="ja"||w==="zh-Hans"?we[w]:we.en,oe="openmimi:woolly:2027",re=new AbortController,{signal:R}=re,z=document.querySelector("header"),d=document.createElement("button");d.id="woolly-replay",d.type="button",d.hidden=!0,d.ariaLabel=b.replay,z.querySelector(".language").before(d);let{greeting:be}=b,Z=document.createElement("div");Z.lang=w;let M=Z.attachShadow({mode:"open"});M.innerHTML=`<style>${ye}</style><div id="skyline" aria-hidden="true"></div>
<div id="scene" aria-hidden="true"></div><button type="button" id="toy" hidden></button><div role="status" id="status"></div>`,document.body.appendChild(Z);let D=()=>{let e=z.querySelector(".mobile"),t=e?.offsetWidth?e:z.querySelector(".git"),o=t?.offsetWidth?t.getBoundingClientRect().left-8:z.getBoundingClientRect().right-30;Z.style.setProperty("--anchor",o+"px"),Z.style.setProperty("--rest",z.offsetHeight+"px")};D();let ae=new ResizeObserver(D);ae.observe(z),window.addEventListener("resize",D,{signal:R});let n=M.querySelector("#toy"),s=M.querySelector("#scene"),K=M.querySelector("#status");n.lang=K.lang=w;let A=matchMedia("(prefers-reduced-motion: reduce)"),I="#171933",q="#fff6da",Y="#454158",x="#ff533c",f="#ffbb12",L=(e,t,o="")=>`<svg viewBox="${e}" fill="${q}" stroke="${I}" stroke-linejoin="round" stroke-linecap="round" stroke-width="5" aria-hidden="true" ${o}>${t}</svg>`,a=(e,t=q,o="")=>`<path d="${e}" fill="${t}" ${o}/>`,g=(e,t=240)=>e+`<g transform="translate(${t} 0) scale(-1 1)">${e}</g>`,ie="M120 22 Q146 4 160 29 Q189 22 192 49 Q219 49 215 80 Q240 92 224 114 Q239 139 214 150 Q218 176 192 177 Q187 202 161 195 Q142 218 121 201 Q99 218 81 197 Q51 204 48 179 Q20 179 25 154 Q1 145 15 120 Q-1 100 24 81 Q16 57 46 51 Q48 26 76 31 Q94 5 120 22Z",se="M43 61 Q34 39 56 34 Q58 13 81 19 Q92 -1 111 11 Q129 -3 142 13 Q162 4 170 25 Q193 22 194 43 Q211 57 193 68 Q179 75 164 60 Q149 73 135 60 Q114 80 96 60 Q78 73 69 59 Q54 72 43 61Z";function P(e){let t=e==="joy",o=e==="squeeze",r=t?a("M80 83 Q88 65 97 83","none"):o?a("M79 75 L98 84 L79 89","none",'stroke="white"'):'<circle cx="88" cy="82" r="15" fill="white"/><circle cx="88" cy="82" r="9" stroke="none" fill="#171933"/>',c=t?a("M110 91 Q120 94 131 91 Q130 119 120 115 Q111 113 110 91","#ff7660",'stroke-width="3"'):o?a("M108 94 Q113 104 120 96 Q127 104 132 94","none",'stroke="white" stroke-width="4"'):'<ellipse cx="120" cy="103" rx="9" ry="13" stroke-width="3" fill="#ff9e89"/>';return`<g class="sticker">
    ${g(a("M65 176 C34 222 83 230 88 186Z",Y))}
    ${a(ie)}
    ${a("M28 142 Q40 153 51 147 Q46 177 79 169 Q89 193 113 185 Q141 203 157 180 Q190 188 190 162 Q207 162 210 147 Q213 174 187 173 Q180 197 160 189 Q144 211 121 195 Q99 212 82 190 Q54 197 53 173 Q27 174 28 142","#ffe2a7",'stroke="none"')}
    ${g(a("M68 105 Q69 137 120 143 L120 149 Q63 139 68 105","#e73015",'stroke="#9f1b0e" stroke-width="2"'))}
    ${g(a("M64 51 C-7 19 -12 100 42 81 L70 59Z",Y)+a("M14 65 Q33 76 57 53 Q26 95 14 65","#302c45",'stroke="none"'))}
    ${a("M65 46 Q33 89 53 108 C76 133 168 133 188 105 Q202 86 172 45Z",t?"#fff8ea":Y)}
    ${g(r+'<ellipse cx="67" cy="103" rx="14" ry="9" fill="#ff9e91" stroke="none"/>')}
    ${c}${a(se)}
    ${g(a(t?"M50 121 C24 93 14 133 44 140 Q62 140 50 121Z":"M62 135 C45 121 26 150 48 155 Q69 155 62 135Z",Y))}
    <g stroke="#981a0d" stroke-width="2.4" fill="#ef3616">
    ${g('<path d="M119 145 C79 129 84 179 112 155 L103 171 Q93 174 96 184 L109 186 Q114 180 108 172 L121 150Z"/><path fill="#fff4cf" d="M113 148 Q94 141 98 155 Q103 158 113 148"/>')}
    <circle cx="120" cy="148" r="7"/></g></g>`}let xe=L("0 0 60 60",`<g class="sticker" transform="translate(3 5) scale(.225)">${a(ie,q,'stroke-width="17"')}</g>`),ke=L("0 0 240 118",`<g transform="translate(0 119) scale(1 -1)" class="sticker">
  ${a("M45 105 Q42 7 120 20 Q200 7 195 105Z")}
  ${g(a("M57 52 C-12 28 -2 109 57 68Z",Y)+a("M76 74 L95 84 L78 87","none",'stroke-width="8"')+'<ellipse cx="62" cy="93" rx="12" ry="7" fill="#ff927f" stroke="none"/><ellipse cx="65" cy="105" rx="18" ry="11" fill="#575267"/>')}
  ${a(se)}${a("M113 94 Q122 101 129 91","none",'stroke-width="4"')}</g>`,'id="peek"'),p=a("M0 -16 Q3 -3 12 0 Q3 3 0 16 Q-3 3 -12 0 Q-3 -3 0 -16","#fff78c",'stroke="#ff9900" stroke-width="3"');function Qe(e){return Array.from({length:e},(t,o)=>`<g transform="rotate(${o*137} 250 250) translate(250 ${90-o%3*14})">${p}</g>`).join("")}function $e(){return Array.from({length:16},(e,t)=>{let o=[f,"#ff8b00",x,f][t%4],r=t%2?"M0 -97 Q-26 -170 0 -187 C23 -209 50 -169 26 -154 Q32 -134 12 -137 Q4 -135 0 -153Z":"M0 -92 C-62 -161 -49 -231 2 -230 C59 -230 51 -157 12 -171 Q-9 -182 6 -198 Q-16 -184 2 -162 Q-19 -163 0 -92Z";return`<g transform="rotate(${t*22.5})">${a(r,t%4===2?"#ff9982":q,`stroke="${o}"`)}
    ${a("M-31 -122 Q-82 -191 -61 -198 Q-51 -203 -31 -122",o,'stroke="none"')}
    <g transform="translate(48 -198) scale(.7)">${p}</g></g>`}).join("")}function ve(){let e=Array.from({length:17},(o,r)=>`<path transform="rotate(${r*11-88} 250 324)" d="M245 173 L241 121 Q250 113 259 121 L255 173Z" fill="${f}" stroke="white" stroke-width="3"/>`).join(""),t=[0,1,2,3,4].map(o=>`<ellipse transform="rotate(${72*o})" cy="-10" rx="10" ry="12" fill="#ff7c6a" stroke="#ea3624" stroke-width="3"/>`).join("");return`<g><clipPath id="sky"><rect width="500" height="445"/></clipPath><g clip-path="url(#sky)"><g id="sun">${e}<circle cx="250" cy="324" r="144" fill="${x}" stroke="white"/></g></g>
  ${g(a("M15 339 H101 C63 301 158 302 142 332 H185 Q204 345 184 350 H95 Q98 371 67 371 H27 Q3 367 27 357 H60 H15 Q0 347 15 339Z",q,'stroke="#ffb32a" stroke-width="4"'),500)}
  ${a("M32 457 Q126 391 199 321 Q206 315 218 315 H282 Q294 315 301 321 Q374 391 468 457Z","#5077d0",'stroke="#3152a7"')}
  ${a("M116 393 L203 319 H297 L384 393 L323 367 L340 400 L275 363 L283 388 L251 365 L216 410 L221 365 L159 402 L180 370Z","#fffdfa",'stroke="none"')}
  ${g(`<path d="M13 461 Q47 405 105 426 M58 430 L66 384" stroke="#512c32" stroke-width="10" fill="none"/>
  <g transform="translate(65 389)">${t}<circle r="6" fill="${f}" stroke="white" stroke-width="2"/></g>
  <g transform="translate(110 428) scale(1.15)">${t}<circle r="6" fill="${f}" stroke="white" stroke-width="2"/></g>
  <g transform="translate(42 237)">${p}</g><g transform="translate(86 210) scale(.68)">${p}</g>`,500)}
  <g id="greeting" lang="${w}" text-anchor="middle" stroke="none" font-family="Zen Maru Gothic, Hiragino Maru Gothic ProN, system-ui, sans-serif" font-weight="800">
    <defs>
      <linearGradient id="bullion" x2="0" y2="1">
        <stop stop-color="#fff4aa"/><stop offset=".29" stop-color="#ffb314"/>
        <stop offset=".44" stop-color="#fff99c"/><stop offset=".48" stop-color="#fffde4"/>
        <stop offset=".51" stop-color="#ffcf32"/><stop offset=".8" stop-color="#ff9400"/>
        <stop offset="1" stop-color="#ffe65a"/>
      </linearGradient>
      <path id="arc" d="M19 207 Q250 109 481 207"/>
      <text id="year" x="253" y="97" font-family="system-ui" font-size="114" font-weight="1000" letter-spacing="6">2027</text>
    </defs>
    <use href="#year" y="3" stroke="white" stroke-width="21"/>
    <use href="#year" y="4" stroke="${I}" stroke-width="12" fill="${I}"/>
    <use href="#year" stroke="${I}" stroke-width="11"/>
    <use href="#year" stroke="#fff2a0" stroke-width="3" fill="url(#bullion)" paint-order="stroke"/>
    <g transform="translate(87 26)"><g id="glint">${p}</g></g>
    <g transform="translate(430 81) scale(.8)">${p}</g>
    <path d="M46 181 Q250 104 454 181" fill="none" stroke="white" stroke-width="76"/>
    <path d="M46 181 Q250 104 454 181" fill="none" stroke="#e53624" stroke-width="65"/>
    <text fill="white" font-size="${w!=="en"?36:45}" letter-spacing="1"><textPath href="#arc" startOffset="${w!=="en"?"51.5%":"50%"}">${be}</textPath></text>
  </g></g>`}let i=0,j=0,H,k,le,T=null,X=[],l=null;function h(e,t,o,r={}){A.matches||X.push(e.animate(t,{duration:o,easing:"ease-out",...r}))}function Q(){clearInterval(le),T=null}function B(e=!1){if(d.hidden=!0,C.remove(),N.replaceChildren(),l?.cancel(),l=null,delete n.dataset.dodging,clearTimeout(H),clearTimeout(k),Q(),X.forEach(t=>t.cancel()),X=[],i=j=0,s.replaceChildren(),n.className="lure",n.innerHTML='<span class="rope"></span>'+xe,n.ariaLabel=b.catch,K.textContent="",e&&!A.matches){n.dataset.dodging="down";let t=n.animate([{transform:"translateY(calc(-1 * var(--rest) - 76px))",easing:"cubic-bezier(.32,.04,.42,1)"},{transform:"translateY(7px)",offset:.68,easing:"ease-out"},{transform:"translateY(-2px)",offset:.86,easing:"ease-in-out"},{transform:"translateY(0)"}],{delay:60,duration:820,fill:"backwards"});l=t,t.onfinish=()=>{l===t&&(l=null,delete n.dataset.dodging)}}n.hidden=!1}function U(){return l?n.dataset.dodging==="down"&&n.getBoundingClientRect().bottom>5:!0}async function Me(){let e=A.matches,t=n.getBoundingClientRect().top;l?.cancel(),n.dataset.dodging="up",i++,clearTimeout(H),H=window.setTimeout(B,15e3),clearTimeout(k),s.innerHTML=i===3?"":ke,i<3&&(h(s.firstElementChild,[{transform:"translateY(-110%)"},{transform:"none",offset:.22},{transform:"none",offset:.8},{transform:"translateY(-110%)"}],1450),k=window.setTimeout(()=>s.replaceChildren(),1450));let o=r=>({transform:"translateY("+r+"px)"});try{let r=o(-n.offsetTop-80);l=n.animate(e?[{opacity:0},{opacity:0}]:[{...o(t-n.offsetTop),easing:"cubic-bezier(.3,0,.55,1)"},{...r,offset:.52},r],{duration:e?90:265,fill:"forwards"}),await l.finished,l.cancel(),i===3?(n.className="caught",n.ariaLabel=b.charge,n.innerHTML='<span class="rope"></span>'+L("0 0 240 220",P("oh"))):(n.className="lure "+(i===1?"one":"two"),n.ariaLabel=i===1?b.again:b.pull),n.dataset.dodging="down";let c=o(-n.offsetTop-n.offsetHeight-15),y=i===2,_=750,E=1150+(y?_:0),u=(J,ee)=>({transform:`translate(${ee}px, ${12-n.offsetTop}px)`,offset:J/E,easing:"ease-in-out"}),G=y?[{...c,easing:"ease-out"},u(150,0),u(263,-5),u(394,5),u(517,-3),u(630,0),u(_,0)]:[c];G.at(-1).easing="cubic-bezier(.25,.48,.42,1)",l=n.animate(e?[{opacity:0},{opacity:1}]:[...G,{...o(9),offset:1-253/E,easing:"ease-out"},{...o(-3),offset:1-104/E,easing:"ease-in-out"},o(0)],{duration:e?70:E,fill:"backwards"}),await l.finished,l=null,delete n.dataset.dodging,i===3&&!j&&(s.innerHTML=`<span id="hint">${b.hint}</span>`,k=window.setTimeout(()=>s.replaceChildren(),2500))}catch(r){if(!(r instanceof DOMException&&r.name==="AbortError"))throw r}}function F(){if(i!==3)return;if(clearTimeout(k),clearTimeout(H),H=window.setTimeout(B,15e3),++j>=8)return He();n.lastElementChild.innerHTML=P("squeeze"),s.innerHTML=L("0 0 500 500",Qe(j*2));let e=j*1.3;h(n.lastElementChild,[-1,1,-1,1,0].map(t=>({transform:`translateX(${e*t}px) rotate(${t*e}deg) scale(${1+e*.018},${1+e*.01})`})),350),k=window.setTimeout(()=>{j=0,s.replaceChildren(),n.lastElementChild.innerHTML=P("oh")},950)}let N=M.querySelector("#skyline"),C=document.createElement("div");C.id="wash",C.setAttribute("aria-hidden","true");function Le(){if(A.matches)return 0;let e=s.offsetWidth,t=(innerWidth-e)/2,o=(innerHeight-e)/2,r=t>=125,c=r?Math.min(145,t*.36,innerHeight*.15):Math.min(51,(o-60)*.44,innerWidth*.14);if(c<15)return 0;let y=60+c-innerHeight/2,_=r?[[-e/2-t*.49,-innerHeight*.19,120,1,f],[e/2+t*.51,-innerHeight*.13,310,.95,x],[-e/2-t*.63,innerHeight*.17,620,.73,x],[e/2+t*.38,innerHeight*.21,830,.8,f]]:[[-innerWidth*.31,y,160,1,f],[innerWidth*.3,y+6,425,.94,x]],E=r?[[-e/2-t*.61,-innerHeight*.12,1480,.85,x],[e/2+t*.4,-innerHeight*.22,1770,1,f],[e/2+t*.61,innerHeight*.12,2100,.8,x],[-e/2-t*.38,innerHeight*.22,2460,.92,f]]:[[-innerWidth*.25,y+5,1300,.9,x],[innerWidth*.28,y,1890,1,f]],u=0;for(let G of[..._,...E]){let[J,ee,Te,Ce,de]=G,te=E.includes(G),pe=r?14:10,Ee=Array.from({length:pe},(ge,v)=>{let m=v%2,W=m?de===f?"#ff8c16":"#ff9874":de;return`<g transform="rotate(${v*360/pe})">
        ${a(m?"M0 -21 Q-17 -66 0 -63 Q13 -60 0 -21Z":"M0 -25 C-9 -54 -16 -91 0 -92 Q16 -90 0 -25Z",W,'stroke="white" stroke-width="3"')}
        ${m?'<circle cy="-79" r="5" fill="'+W+'" stroke="white" stroke-width="2"/>':""}
      </g>`}).join("");N.insertAdjacentHTML("beforeend",L("-110 -110 220 220",`<g>${Ee}</g><g>${p}</g>`,`style="--diameter:${2*c*Ce}px"`));let S=N.lastElementChild,he=S.children[0],Se=S.children[1];r&&he.insertAdjacentHTML("beforeend",`<g transform="translate(-73 -66) scale(.72)">${p}</g><g transform="translate(82 44) scale(.58)">${p}</g>`);let $=r?667:567,O=Math.max(0,Te+(r?480:360)-$),ue=te?2860:r?1630:1440,me=O+$+ue;u=Math.max(u,me+(te?800:0));let ze=Array.from({length:25},(ge,v)=>{let m=v/24,W=4*m*(1-m),qe=J*(r?m:m-.12*W),Ye=ee*m-(r?36:8)*W;return{transform:`translate(${qe}px,${Ye}px)`,opacity:Math.min(1,m*3)}});S.animate(ze,{delay:O,duration:$,fill:"both",easing:"cubic-bezier(.32,.31,.67,.97)"});let ne="cubic-bezier(.2,.62,.45,1)";Se.animate([{transform:"scale(.025)",opacity:0,easing:ne},{opacity:1,offset:60/($+260)},{transform:"scale(1.65)",opacity:1,offset:$/($+260),easing:"ease-out"},{transform:"scale(0)",opacity:0}],{delay:O,duration:$+260,fill:"both"});let Ze=he.animate([{transform:"scale(.015)",opacity:0,easing:ne},{opacity:1,offset:.08},{transform:"scale(1)",opacity:1,offset:.63},{transform:"translateY(10px) scale(1.08)",opacity:0}],{delay:O+$,duration:ue,easing:"linear",fill:"both"});if(!te){Ze.onfinish=()=>S.remove();continue}let je=Array.from({length:r?8:5},(ge,v)=>`<g transform="rotate(${v*137}) translate(0 ${v%2?64:90}) scale(${v%2?.57:.78})">${p}</g>`).join("");S.insertAdjacentHTML("beforeend",`<g>${je}</g>`);let Ae=S.lastElementChild.animate([{opacity:0,transform:"scale(.02)",easing:ne},{opacity:1,offset:.075},{opacity:.72,transform:"translateY(6px) scale(1)",offset:.55},{opacity:1,transform:"translateY(10px) scale(1.04)",offset:.7},{opacity:0,transform:"translateY(18px) scale(1.07)"}],{delay:me-1580,duration:2380,fill:"both"});Ae.onfinish=()=>S.remove()}return u}function He(){i=4,M.insertBefore(C,N),clearTimeout(H),Q(),n.hidden=!0;try{localStorage.setItem(oe,"done")}catch{}s.innerHTML=L("0 0 500 500",`<g id="dawn">${ve()}</g><g transform="translate(250 250)"><g id="pop">${$e()}</g></g>
  <g id="jump"><g transform="translate(-120 -110)">${P("joy")}</g></g>`);let e=s.querySelector("#dawn"),t=s.querySelector("#pop"),o=s.querySelector("#jump"),r="translate(250px, 265px) scale(.48)";o.style.transform=r,h(s.querySelector("#glint"),[{transform:"scale(1)"},{transform:"scale(1.45)"},{transform:"scale(1)"}],540,{delay:1650});let c=4650;if(A.matches)t.remove();else{c=Math.max(c,Le()+250),h(t,[{transform:"scale(.015)"},{transform:"scale(1)",offset:.46},{transform:"scale(1.06)",opacity:1,offset:.7},{transform:"scale(1.14)",opacity:0}],1150,{fill:"forwards"}),h(s.querySelector("#greeting"),[{opacity:0},{opacity:1}],250,{delay:1270,fill:"backwards"}),h(C,[{opacity:0},{opacity:1}],650,{fill:"backwards"}),h(e,[{opacity:0},{opacity:1}],450,{delay:800,fill:"backwards"}),h(s.querySelector("#sun"),[{transform:"translateY(84px)"},{transform:"none"}],700,{delay:800,fill:"backwards"}),h(o,[{transform:"translate(250px,250px)"},{transform:"translate(250px,205px) rotate(-12deg) scale(.88)",offset:.42},{transform:"translate(250px,130px) rotate(9deg) scale(.6)",offset:.65},{transform:"translate(250px,278px) scale(.55,.36)",offset:.84},{transform:"translate(250px,250px) scale(.48)",offset:.92},{transform:r}],1550,{easing:"ease-in-out"});for(let y of[C,s])h(y,[{opacity:1},{opacity:0}],600,{delay:c,fill:"forwards"})}K.textContent=b.announcement,k=window.setTimeout(()=>{C.remove(),s.replaceChildren(),d.hidden=!1},c+600)}function V(){U()&&(i<3?Me():i===3&&F())}function ce(){F(),i===3&&(le=window.setInterval(F,180))}n.onpointerdown=e=>{!U()||!e.isPrimary||e.button!==0||(T={id:e.pointerId,y:e.clientY,phase:i},n.setPointerCapture(e.pointerId),i===3&&ce())},n.onpointermove=e=>{T?.id===e.pointerId&&T.phase===2&&i===2&&e.clientY-T.y>24&&V()},n.onpointerup=e=>{T?.id===e.pointerId&&(T.phase===i&&i<3&&V(),Q())},n.onpointercancel=n.onlostpointercapture=Q,window.addEventListener("blur",Q,{signal:R}),n.onkeydown=e=>{["Enter"," "].includes(e.key)&&(e.preventDefault(),!e.repeat&&U()&&(i===3?ce():V()))},n.onkeyup=e=>{["Enter"," "].includes(e.key)&&(e.preventDefault(),Q())},n.onblur=Q,window.addEventListener("keydown",e=>{e.key==="Escape"&&!n.hidden&&B()},{signal:R}),n.onclick=e=>{e.detail===0&&V()},d.innerHTML=L("0 0 240 220",P("joy")),d.onclick=()=>{B(!0),n.focus({preventScroll:!0})};let fe=!1;try{fe=localStorage.getItem(oe)==="done"}catch{}return fe?d.hidden=!1:B(!0),()=>{re.abort(),ae.disconnect(),clearTimeout(H),clearTimeout(k),Q(),l?.cancel();for(let e of M.getAnimations())e.cancel();Z.remove(),d.remove()}}export{We as mount};
