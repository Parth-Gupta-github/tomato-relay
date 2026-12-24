const path = 'M165 337 L279 300 L259 239 L393 196 L430 262 L568 217 L545 153 L647 120';
const lines = [
  'M-400 515 L-82 415 L165 337 L279 300 L441 248 L568 207 L920 90 L1300 -68',
  'M-130 367 L180 265 L259 239 L393 196 L545 153 L647 120 L1040 -9',
  'M-120 287 L228 179 L329 144 L485 87 L915 -54',
  'M-280 573 L110 446 L299 383 L467 329 L852 202 L1090 128',
  'M-200 603 L207 537 L400 473 L501 438 L943 295',
  'M-60 -164 L38 -17 L102 138 L165 337 L236 560 L292 776',
  'M122 -125 L170 -23 L259 239 L279 300 L350 529 L420 742',
  'M267 -90 L322 66 L393 196 L430 262 L488 368 L612 680',
  'M434 -188 L502 23 L545 153 L568 217 L672 540 L746 759',
  'M552 -146 L647 120 L716 330 L846 726',
  'M647 -270 L761 74 L825 278 L933 569',
  'M-87 60 L100 137 L179 120 L309 81 L459 34 L534 29 L757 68 L1094 120',
  'M-55 140 L88 194 L196 491 L302 674',
  'M417 572 L430 472 L514 403 L676 354 L712 324 L752 201 L763 80 L776 -190',
  'M-105 486 L51 504 L308 543 L480 566 L630 607 L685 622 L884 622',
  'M-10 19 L160 84 L215 53 L246 -61',
  'M365 671 L391 565 L391 509 L312 266 L274 137 L260 44 L204 -119',
  'M-200 166 L28 239 L99 292 L165 337 L340 415 L536 492 L872 552',
  'M233 619 L556 533 L804 450 L900 437',
  'M-100 17 L436 -94 L809 -192',
  'M51 347 L81 429 L177 722',
  'M618 51 L592 -29 L525 -190',
];
function blocks() {
  let seed = 173;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  let pieces = '';
  for (let y = -6; y < 16; y++)
    for (let x = -7; x < 18; x++) {
      let a = x * 74,
        b = y * 54;
      const w = 20 + random() * 30,
        h = 14 + random() * 14;
      const fill = random() > 0.95 ? '#d4e7ca' : random() > 0.6 ? '#e9e9e4' : '#e6e6e0';
      pieces += '<path d="M' + a + ' ' + b + 'h69v49h-69z" fill="' + fill + '"/>';
      if (fill !== '#d4e7ca')
        pieces +=
          '<path d="M' +
          (a + w) +
          ' ' +
          b +
          'v49M' +
          (a + w) +
          ' ' +
          (b + h) +
          'H' +
          (a + 69) +
          '" fill="none" stroke="#f4f4ef" stroke-width="3"/>';
    }
  return pieces;
}
const markerIcons = {
  pickup:
    '<path d="M3 10l2-6h14l2 6M4 13v7h16v-7M3 10a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M10 20v-5h4v5"/>',
  drop: '<path d="M2 11l10-8 10 8M5 9v12h14V9M10 21v-7h4v7"/>',
  bike: '<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M3 14l2-4h6l2 4h2l-2-9h3M3 8h6M9 17h6M18 11l-2-5"/>',
};
function marker(name, label, x, y, side) {
  const w = label.length * 7 + 26;
  return (
    '<g transform="translate(' +
    x +
    ' ' +
    y +
    ')"><g class="marker"><ellipse cy="2" rx="9" ry="3" fill="#0002"/><path d="M0 0 C-4 -7 -19 -17 -19 -31 A19 19 0 1 1 19 -31 C19 -17 4 -7 0 0Z" fill="#242a28" stroke="white" stroke-width="3"/><g transform="translate(-11 -42) scale(.92)" fill="none" stroke="white" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round">' +
    markerIcons[name] +
    '</g><g transform="translate(' +
    (side === 1 ? 24 : -w - 24) +
    ' -45)"><rect width="' +
    w +
    '" height="27" rx="7" fill="white"/><text x="' +
    w / 2 +
    '" y="18" fill="#242a28" font-size="12" font-weight="750" text-anchor="middle">' +
    label +
    '</text></g></g></g>'
  );
}

export function makeMap(el) {
  const grid = blocks();
  const roadPaths = lines.map((d) => '<path d="' + d + '"/>').join('');
  const labels = [
    ['CUBBON PARK', 135, 140, 0, 13],
    ['M.G. ROAD', 561, 357, 0, 13],
    ['SHIVAJI NAGAR', 443, 52, 0, 12],
    ['ASHOK NAGAR', 388, 433, 0, 14],
    ['CENTRAL', 99, 468, 0, 13],
    ['Church Street', 353, 303, -18, 11],
    ['Kasturba Road', 212, 267, 72, 11],
    ['Museum Road', 497, 355, 68, 11],
    ['Residency Road', 630, 389, -18, 11],
    ['Dickenson Road', 727, 288, 72, 11],
    ['Brigade Road', 591, 307, 72, 11],
    ['Queen’s Road', 345, 120, 62, 11],
    ['Cubbon Road', 480, 168, -16, 11],
    ['St. Mark’s Road', 305, 371, 72, 11],
    ['Ulsoor Lake', 788, 44, 0, 11],
  ];
  el.innerHTML =
    '<svg viewBox="0 0 800 500" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<defs><pattern id="dots" patternUnits="userSpaceOnUse" width="23" height="20"><circle cx="4" cy="7" r="2" fill="#abcfa1" opacity=".33"/></pattern><clipPath id="east"><path d="M585 -190 L548 156 L616 353 L770 920 H1530 V-190Z"/></clipPath><path id="park" d="M-81 59L72 34 169 53 212 176 178 195 191 230 110 258 77 214 17 185 -28 169Z"/></defs>' +
    '<rect x="-600" y="-500" width="2050" height="1500" fill="#f7f7f4"/><g transform="rotate(-18 400 250)">' +
    grid +
    '</g>' +
    '<g clip-path="url(#east)"><g transform="rotate(12 400 250)">' +
    grid +
    '</g></g>' +
    '<path fill="#c7e3eb" d="M754 -70 Q680 23 749 52 T822 136 L910 69 L923 -58Z"/>' +
    '<use href="#park" fill="#d0e6c9"/><use href="#park" fill="url(#dots)"/>' +
    '<path d="M25 174 Q118 133 146 63 M84 51 Q96 173 170 193 M-10 129 L156 89 L193 165 M103 125 L169 164 L137 230" fill="none" stroke="#ecf5e8" stroke-width="4"/>' +
    '<path fill="#d0e5c9" d="M518 263l42-14 18 50-49 17zM244 396l37-12 30 79-51 16zM355 86l47-16 23 49-49 14zM620 438l78-24 13 35-76 28z"/>' +
    '<g stroke="#dcded9" fill="none" stroke-width="11">' +
    roadPaths +
    '</g><g stroke="white" fill="none" stroke-width="9">' +
    roadPaths +
    '</g>' +
    '<path d="M-120 497 L165 403 299 361 480 299 667 240 1100 100" fill="none" stroke="#fff" stroke-width="18"/><path d="M-120 497 L165 403 299 361 480 299 667 240 1100 100" fill="none" stroke="#f4e8c9" stroke-width="11"/>' +
    labels
      .map(
        ([name, x, y, angle, size], i) =>
          '<text transform="translate(' +
          x +
          ' ' +
          y +
          ') rotate(' +
          angle +
          ')" font-weight="650" font-size="' +
          size +
          '" letter-spacing="' +
          (size > 11 ? 1.6 : 0) +
          '" fill="' +
          (i === 0 ? '#78a171' : '#9a9e98') +
          '" text-anchor="middle" paint-order="stroke" stroke="' +
          (i === 0 ? '#d0e6c9' : '#eeefeacf') +
          '" stroke-width="3">' +
          name +
          '</text>',
      )
      .join('') +
    '<g fill="none" stroke-linejoin="round" stroke-linecap="round"><path d="' +
    path +
    '" stroke="white" stroke-width="11"/><path id="road" d="' +
    path +
    '" stroke="#f14b35" stroke-width="6.5"/><path id="traveled" d="' +
    path +
    '" stroke="#aeaaa2" stroke-width="5"/></g>' +
    marker('pickup', 'Pickup', 165, 337, -1) +
    marker('drop', 'Drop-off', 647, 120, -1) +
    '<g id="dot" visibility="hidden"><g class="marker"><circle r="33" fill="#f94b3228"/><circle r="22" fill="#ed402b" stroke="white" stroke-width="3"/><g transform="translate(-13 -13) scale(1.09)" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    markerIcons.bike +
    '</g></g></g></svg>';
  const svg = el.firstChild,
    road = el.querySelector('#road'),
    traveled = el.querySelector('#traveled'),
    dot = el.querySelector('#dot');
  const length = road.getTotalLength();
  let zoom = 1,
    cx = 400,
    cy = 247,
    drag,
    last = 0,
    animation;
  const view = () => {
    const w = Math.max(740, (el.clientWidth / el.clientHeight) * 475) / zoom,
      h = (w * el.clientHeight) / el.clientWidth;
    svg.setAttribute('viewBox', [cx - w / 2, cy - h / 2, w, h].join(' '));
    const scale = Math.max(0.7, Math.min(1.24, w / el.clientWidth));
    for (const g of svg.querySelectorAll('.marker')) g.setAttribute('transform', 'scale(' + scale + ')');
  };
  function draw(n) {
    const pt = road.getPointAtLength(n * length);
    dot.setAttribute('transform', 'translate(' + pt.x + ' ' + pt.y + ')');
    traveled.setAttribute('stroke-dasharray', n * length + ' ' + (length + 1));
    last = n;
  }
  new ResizeObserver(view).observe(el);
  document.querySelector('#plus').onclick = () => {
    zoom = Math.min(2.5, zoom * 1.22);
    view();
  };
  document.querySelector('#minus').onclick = () => {
    zoom = Math.max(0.78, zoom / 1.22);
    view();
  };
  document.querySelector('#center').onclick = () => {
    zoom = 1;
    cx = 400;
    cy = 247;
    view();
  };
  el.onpointerdown = (e) => {
    el.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, cx, cy };
  };
  el.onpointermove = (e) => {
    if (!drag) return;
    const k = svg.viewBox.baseVal.width / el.clientWidth;
    cx = Math.max(180, Math.min(620, drag.cx - (e.clientX - drag.x) * k));
    cy = Math.max(100, Math.min(400, drag.cy - (e.clientY - drag.y) * k));
    view();
  };
  el.onlostpointercapture = () => (drag = null);
  draw(0);
  return {
    point(n) {
      const p = road.getPointAtLength(n * length);
      return {
        lat: 12.9716 + ((337 - p.y) / 217) * 0.0076,
        lng: 77.5946 + ((p.x - 165) / 482) * 0.0138,
      };
    },
    move(location, finished) {
      const n = finished ? 1 : location ? nearest(location) : 0;
      dot.setAttribute('visibility', location && !finished ? 'visible' : 'hidden');
      cancelAnimationFrame(animation);
      const start = performance.now(),
        from = last;
      if (!location || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        draw(n);
        return;
      }
      function frame(now) {
        const t = Math.min(
          1,
          (now - start) /
            Math.min(
              1250,
              1400 / Number(document.querySelector('#speed span:last-child').textContent[0]),
            ),
        );
        draw(from + (n - from) * t);
        if (t < 1) animation = requestAnimationFrame(frame);
      }
      animation = requestAnimationFrame(frame);
    },
  };
  function nearest(loc) {
    const x = ((loc.lng - 77.5946) / 0.0138) * 482 + 165,
      y = 337 - ((loc.lat - 12.9716) / 0.0076) * 217;
    let best = Infinity,
      result = 0;
    for (let i = 0; i <= 250; i++) {
      const p = road.getPointAtLength((length * i) / 250),
        d = Math.hypot(x - p.x, y - p.y);
      if (d < best) {
        best = d;
        result = i / 250;
      }
    }
    return result;
  }
}
