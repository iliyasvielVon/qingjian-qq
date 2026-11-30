// A tiny landscape is drawn once per scene in logical pixels. The activity
// landmarks use the same coordinate system as the door, window and reading bench.
(() => {
  'use strict';
  const images = new Map();

  function draw(scene) {
    if (images.has(scene)) return images.get(scene);
    const night = scene === 'clubroom-rain';
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext('2d', {alpha:false});
    const color = (day, dark) => night ? dark : day;
    const rect = (x,y,w,h,c) => { ctx.fillStyle=c; ctx.fillRect(x,y,w,h); };
    const timber = color('#926950','#514551');
    const trim = color('#644b42','#3d3849');
    const gleam = color('#dfb88c','#848094');

    rect(0,0,320,180,color('#ead7ad','#8a8190'));
    for (let y=7; y<99; y+=12) rect(0,y,320,1,color('#e3cfa9','#847b8b'));
    rect(0,83,320,22,timber);
    for (let x=0; x<320; x+=10) {
      rect(x,84,1,19,trim);
      rect(x+1,85,1,17,color('#b08869','#645767'));
    }
    rect(0,81,320,4,gleam);
    rect(0,101,320,3,trim);
    rect(0,104,320,76,color('#bc916f','#766271'));

    // Alternating boards and sparse nail heads give the empty floor a readable depth.
    for (let row=0,y=104; y<180; row++) {
      const height=5+Math.floor(row*1.7);
      rect(0,y,320,1,color('#a87e61','#695965'));
      for (let x=-(row%2)*28; x<320; x+=58) {
        rect(x,y+1,1,height-1,color('#a87e61','#675865'));
        rect(x+4,y+2,1,1,gleam);
        rect(x+18,y+height-2,20,1,color('#c29874','#7d6877'));
      }
      y+=height;
    }

    // Entrance with a glazed panel, raised stile and brass handle.
    rect(16,15,41,98,trim); rect(18,17,37,94,gleam); rect(20,19,33,91,timber);
    rect(24,23,25,42,trim); rect(26,25,21,38,color('#accbc4','#70869b'));
    rect(27,26,9,33,color('#c7ded1','#8390a1'));
    rect(26,45,21,2,timber); rect(36,25,2,38,timber);
    rect(24,72,24,29,trim); rect(25,73,22,27,timber);
    rect(46,66,4,2,color('#ffda8d','#b8a27f')); rect(14,110,45,3,trim);

    // Recessed courtyard window. Mountain ridges are stepped by construction.
    rect(126,6,86,56,trim); rect(128,8,82,52,gleam);
    rect(131,11,76,46,color('#9eced0','#475776'));
    for (let i=0; i<76; i++) {
      const y=35+Math.round(4*Math.sin(i*.11)-3*Math.sin(i*.25));
      rect(131+i,y,1,57-y,color('#88aaa0','#536981'));
      const foreground=43+Math.round(4*Math.sin(i*.085+2));
      rect(131+i,foreground,1,57-foreground,color('#648b79','#4b6270'));
    }
    if (night) {
      [[137,16],[147,21],[153,14],[183,18],[198,15]].forEach(([x,y])=>rect(x,y,1,1,'#d7d8d2'));
      rect(186,16,4,4,'#ddd8be'); rect(188,15,3,3,'#475776');
    } else {
      rect(143,18,11,2,'#f4efd8'); rect(148,16,7,3,'#f4efd8');
      rect(181,24,16,2,'#e6edda');
    }
    rect(154,10,3,48,timber); rect(182,10,3,48,timber);
    rect(130,37,78,2,timber); rect(123,59,92,4,trim); rect(124,59,90,1,gleam);
    rect(128,7,3,46,color('#e4c998','#8d8091')); rect(207,8,3,46,color('#d6b88f','#7d7186'));

    // Bookcase, framed noticeboard, paper lantern and potted plants.
    rect(69,43,41,57,trim); rect(71,46,37,50,color('#88654e','#54485a'));
    const spines=['#9e635a','#6e8e80','#bfb17e','#7591a0','#c68e67'];
    for (let shelf=0; shelf<3; shelf++) {
      const y=49+shelf*16;
      for (let book=0; book<7; book++) {
        const h=7+(book*3+shelf)%6, x=74+book*4;
        rect(x,y+12-h,3,h,spines[(book+shelf*2)%spines.length]);
        if (h>8) rect(x,y+14-h,2,1,gleam);
      }
      rect(71,y+12,37,2,gleam); rect(71,y+14,37,1,trim);
    }
    rect(68,23,37,14,trim); rect(70,25,33,10,color('#637f6e','#52626d'));
    rect(74,28,9,1,'#d5d9bf'); rect(74,31,16,1,'#bdc9ad');
    rect(224,21,34,24,trim); rect(226,23,30,20,color('#ba9574','#817388'));
    rect(228,25,10,10,'#e4d8b9'); rect(241,27,11,12,'#d3cbaa'); rect(230,28,6,1,timber);
    rect(277,5,1,12,trim); rect(273,17,9,2,trim); rect(271,19,13,6,color('#f0cd92','#eec688')); rect(272,25,11,2,trim);

    const plant = (x,y) => {
      rect(x,y-13,2,13,'#65795b'); rect(x-4,y-12,5,3,'#72916b');
      rect(x+2,y-9,6,3,'#537b67'); rect(x-5,y-6,6,3,'#849e73');
      rect(x+2,y-15,4,3,'#849e73'); rect(x-4,y,10,2,'#bb846e');
      rect(x-3,y+2,8,6,'#a77460'); rect(x-2,y+7,6,1,trim);
    };
    plant(116,87); plant(298,88);
    rect(221,84,51,5,trim); rect(222,83,49,2,gleam);
    rect(224,89,3,12,timber); rect(266,89,3,12,timber);
    rect(225,77,44,6,color('#78988a','#736f82')); rect(226,76,42,2,color('#a1b5a1','#868394'));
    rect(0,1,320,4,timber); rect(0,5,320,2,trim);
    images.set(scene,canvas);
    return canvas;
  }

  // Devices without WebGL still display a coloured silhouette anchored to the
  // same spot as the skeleton. Message and activity state use the shared clock.
  function drawFallback(ctx, person, time) {
    const palette=person.palette;
    if (!palette || !Number.isFinite(person.x) || !Number.isFinite(person.height)) return;
    ctx.save();
    ctx.translate(Math.round(person.x),Math.round(person.y));
    const scale=Math.max(1,Math.round(person.height/29));
    ctx.scale(scale*(person.direction < 0 ? -1 : 1),scale);
    const box=(x,y,w,h,c)=>{ctx.fillStyle=c;ctx.fillRect(x,y,w,h);};
    const stride=person.walk ? Math.round(Math.sin(time/120)) : 0;
    box(-5,-1,11,1,'#765e56'); box(-3,-6-stride,2,6,'#554956'); box(1,-6+stride,2,6,'#554956');
    box(-4,-14,8,9,palette.coat); box(-1,-14,2,6,palette.accent);
    box(-6,-13,2,6,palette.coat); box(4,-13,2,person.lineActive?4:6,palette.coat);
    box(-5,-21,10,7,'#eabf9d'); box(-5,-24,10,5,palette.hair);
    box(-6,-22,2,7,palette.hair); box(4,-20,2,3,palette.hair);
    box(-2,-18,1,1,'#3b323b'); box(2,-18,1,1,'#3b323b');
    if (person.lineActive) box(1,-16,2,1,'#a56968');
    ctx.restore();
  }
  window.QingjianRoomArt={draw,drawFallback};
})();