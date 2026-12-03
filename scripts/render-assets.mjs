import { Resvg } from '@resvg/resvg-js';
import fs from 'fs';
const fonts = [
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf',
];
const fontOpts = { fontFiles: fonts, defaultFontFamily: 'DejaVu Sans', loadSystemFonts: false };
function render(svgPath, outPath, width) {
  const svg = fs.readFileSync(svgPath, 'utf8');
  const r = new Resvg(svg, { fitTo: { mode: 'width', value: width }, font: fontOpts });
  fs.writeFileSync(outPath, r.render().asPng());
  console.log('rendered', outPath, width + 'px');
}
render('public/og-banner.svg', 'public/og-banner.png', 1200);
render('public/logo.svg', 'public/apple-touch-icon.png', 180);
render('public/favicon.svg', '/tmp/fav48.png', 48);
render('public/favicon.svg', '/tmp/fav32.png', 32);
render('public/favicon.svg', '/tmp/fav16.png', 16);
