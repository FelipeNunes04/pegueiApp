import { png } from '../../scripts/lib/render.mjs';
const [, , src, out, size = '1024'] = process.argv;
const S = Number(size);
// Gorro desenhado em coordenadas de 1024 e escalado.
const hat = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="${S}" height="${S}" style="position:absolute;left:0;top:0">
  <g transform="${process.env.HAT_TRANSFORM ?? 'rotate(-14 360 170)'}">
    <path d="M262 168 C 280 90, 360 30, 450 40 C 530 50, 590 100, 610 175 C 560 140, 505 128, 478 150 L 478 168 Z" fill="#D7263D"/>
    <path d="M300 120 C 340 70, 400 50, 450 52" stroke="#F25C6E" stroke-width="10" fill="none" stroke-linecap="round" opacity=".6"/>
    <circle cx="612" cy="182" r="38" fill="#FFFFFF"/>
    <rect x="240" y="150" width="240" height="64" rx="32" fill="#FFFFFF"/>
  </g>
</svg>`;
const html = `<!doctype html><html><head><style>html,body{margin:0;width:${S}px;height:${S}px;overflow:hidden}
img{position:absolute;left:0;top:0;width:${S}px;height:${S}px}</style></head>
<body><img src="file://${src}">${hat}</body></html>`;
png(html, out, S, S);
