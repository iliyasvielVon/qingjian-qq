(() => {
  'use strict';
  let library;
  const rigRequests = new Map();
  function loadRig(source) {
    const url = new URL(source, location.href);
    if (url.origin !== location.origin || !/\/portraits\/[a-z0-9-]+-rig\.json$/.test(url.pathname)) throw Error('Invalid rig URL');
    if (!rigRequests.has(url.href)) {
      const pending = fetch(url, {mode:'same-origin', redirect:'error', signal:AbortSignal.timeout(5000)})
        .then(response => {
          if (!response.ok) throw Error('Rig unavailable');
          return response.json();
        }).catch(error => { rigRequests.delete(url.href); throw error; });
      rigRequests.set(url.href, pending);
    }
    return rigRequests.get(url.href);
  }

  function registerCels(image, sprite, rig) {
    if (!rig || image.width % 3 || image.height % 2 || !Array.isArray(rig.eyes) || rig.eyes.length !== 2) return null;
    const {width, height} = rig;
    if (![width, height].every(v => Number.isFinite(v) && v > 0)) return null;
    const aspect = (sprite.naturalWidth || sprite.width) / (sprite.naturalHeight || sprite.height);
    if (Math.abs((width/height)/aspect - 1) > .01 || Math.abs((image.width/3)/(image.height/2)/aspect - 1) > .01) return null;
    const regions = [rig.face, ...rig.eyes, rig.mouth];
    for (const box of regions) {
      if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)) return null;
      const [x, y, rx, ry] = box;
      if (x < 0 || x > width || y < 0 || y > height || rx <= 0 || rx > width || ry <= 0 || ry > height) return null;
    }
    // Source artwork has a top-left origin, while Three textures use bottom-left UVs.
    const [face, leftEye, rightEye, mouth] = regions.map(([x,y,rx,ry]) => [x/width, 1-y/height, rx/width, ry/height]);
    return {columns:3, face, leftEye, rightEye, mouth, poses:Array(6).fill({x:0,y:0,scale:1})};
  }
  const moodTile = {neutral:0, happy:3, surprised:4, sad:5};
  function messageMood(text) {
    if (/[😢😞😥😔😟😭😠😡💔😩😫]|不(?:太|怎么|是很|大)?(?:开心|高兴|舒服|好受|喜欢|爽)|[好很]累|难过|难受|伤心|失落|沮丧|生气|烦死|讨厌|委屈|气死|郁闷|呜呜/u.test(text)) return 'sad';
    if (/[😲😳😮😧🤔⁉❓?？]|怎么会|为什么|真的假的|居然|竟然|没想到|[吗嘛][呀啊呢~～。！!]*$/u.test(text)) return 'surprised';
    if (/[😀😃😄😁😂😊🥰😍🥳🎉❤♥👍]|哈[哈]+|嘿嘿|嘻嘻|开心|高兴|好耶|太棒|太好[啦了]|喜欢|谢谢|好棒|真棒|笑死/u.test(text)) return 'happy';
    return 'neutral';
  }
  const vertexShader = `
    varying vec2 field;
    uniform float breath, sway, speech, nod;
    void main() {
      field = uv;
      float upper = smoothstep(.12, .95, uv.y);
      float chest = sin(uv.y * 3.14159);
      vec3 p = position;
      p.x += sway * upper * .004 + breath * p.x * chest * .007;
      p.y += breath * (.0018 + .0033 * upper) + nod * upper * .009
             + speech * chest * .0022;
      p.z += chest * (.016 + breath * .003) + upper * nod * .009;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
    }`;
  const fragmentShader = `
    varying vec2 field;
    uniform sampler2D neutral, atlas;
    uniform vec2 cell, shift, tileSize;
    uniform vec4 face, leftEye, rightEye, mouth;
    uniform float expression, frameScale, eyeClosed, mouthOpen, restEyes, restMouth;
    void main() {
      vec4 base = texture2D(neutral, field);
      vec3 resting = base.rgb;
      if (expression > .001 && base.a > .001) {
        vec2 at = (field - face.xy) * frameScale + face.xy + shift;
        vec4 pose = texture2D(atlas, cell + tileSize * clamp(at, .0005, .9995));
        float radius = length((field - face.xy) / face.zw);
        float weight = expression * (1. - smoothstep(.70, 1., radius)) * pose.a;
        base.rgb = mix(base.rgb, pose.rgb, weight);
      }
      // Registered cels share a drawing. The eyelids and lips can move independently
      // while the surrounding face retains its current expression.
      if (base.a > .001 && (eyeClosed > .5 || mouthOpen > .5 || restEyes > .5 || restMouth > .5)) {
        vec2 uv = tileSize * clamp(field, .0005, .9995);
        if (eyeClosed > .5 || restEyes > .5) {
          float left = length((field - leftEye.xy) / leftEye.zw);
          float right = length((field - rightEye.xy) / rightEye.zw);
          float eyes = 1. - smoothstep(.78, 1., min(left, right));
          vec3 lids = eyeClosed > .5 ? texture2D(atlas, vec2(tileSize.x, .5) + uv).rgb : resting;
          base.rgb = mix(base.rgb, lids, eyes);
        }
        if (mouthOpen > .5 || restMouth > .5) {
          float distanceToMouth = length((field - mouth.xy) / mouth.zw);
          vec3 lips = mouthOpen > .5 ? texture2D(atlas, vec2(2. * tileSize.x, .5) + uv).rgb : resting;
          base.rgb = mix(base.rgb, lips, 1. - smoothstep(.78, 1., distanceToMouth));
        }
      }
      gl_FragColor = base;
      #include <colorspace_fragment>
    }`;

  // Align the expression tiles once, using the opaque upper part of the neutral
  // drawing. Only the feathered face region is exchanged; clothing stays still.
  function registerAtlas(image, neutral, flipped) {
    if (image.width % 2 || image.height % 2) return null;
    const w = 56, h = 72;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', {willReadFrequently:true});
    const tiles = [];
    for (let n = 0; n < 4; n++) {
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(image, (n % 2) * image.width / 2, Math.floor(n / 2) * image.height / 2,
        image.width / 2, image.height / 2, 0, 0, w, h);
      tiles.push(ctx.getImageData(0, 0, w, h).data);
    }
    ctx.clearRect(0,0,w,h);
    ctx.save();
    if (flipped) { ctx.translate(0,h); ctx.scale(1,-1); }
    ctx.drawImage(neutral,0,0,w,h);
    ctx.restore();
    const base = ctx.getImageData(0,0,w,h).data;
    let top = h, bottom = 0;
    for (let y = 0; y < h; y++) {
      let count = 0;
      for (let x = 0; x < w; x++) if (base[(y * w + x) * 4 + 3] > 100) count++;
      if (count >= 3) { top = Math.min(top, y); bottom = y; }
    }
    if (bottom - top < 6) return null;
    const height = bottom - top + 1;
    const cy = top + height * .23;
    let sum = 0, count = 0, minX = w, maxX = -1;
    for (let y = Math.max(0, Math.floor(cy - height * .10)); y < cy + height * .04; y++) {
      for (let x = 0; x < w; x++) if (base[(y * w + x) * 4 + 3] > 150) {
        sum += x; count++; minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      }
    }
    if (count < 4) return null;
    const cx = sum / count, rx = Math.max(4, Math.min(w * .30, (maxX - minX + 1) * .46));
    const ry = Math.max(4, height * .19), points = [];
    for (let y = Math.max(1, Math.floor(cy - ry)); y < Math.min(h - 1, cy + ry); y += 2) {
      for (let x = Math.max(1, Math.floor(cx - rx)); x < Math.min(w - 1, cx + rx); x += 2) {
        const i = (y * w + x) * 4;
        if (base[i+3] > 160) points.push([x, y, i]);
      }
    }
    if (points.length < 12) return null;
    const poses = [null];
    for (const tile of tiles.slice(1)) {
      let best = {error:Infinity, dx:0, dy:0, scale:1};
      for (const scale of [.94, 1, 1.06]) {
        for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) {
          let cost = 0;
          for (const [x, y, i] of points) {
            const xx = Math.round((x-cx)*scale + cx + dx), yy = Math.round((y-cy)*scale + cy + dy);
            if (xx<0 || xx>=w || yy<0 || yy>=h) { cost += 255; continue; }
            const j = (yy*w+xx)*4;
            cost += (Math.abs(base[i] - tile[j]) + Math.abs(base[i+1] - tile[j+1])
                   + Math.abs(base[i+2] - tile[j+2]))/3 + Math.abs(base[i+3] - tile[j+3])*.6;
          }
          const error = cost / points.length + (Math.abs(dx)+Math.abs(dy))*.18 + Math.abs(scale-1)*4;
          if (error < best.error) best = {error, dx, dy, scale};
        }
      }
      poses.push(best.error < 76 ? {x:best.dx/w, y:-best.dy/h, scale:best.scale} : null);
    }
    canvas.width = canvas.height = 1;
    return {columns:2, face:[cx/w, 1-cy/h, rx/w, ry/h], poses};
  }

  function attach(figure, sprite) {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let active = false, visible = true, unavailable = false, suspended = false;
    let version = 0, key = '', running = 0, runtime = null, previousFrame = 0;
    let lastId = '', spokenAt = -Infinity, mood = 'neutral', blinkAt = 0;
    let phraseStart = null, mouthOpen = false;
    let sizeDirty = true, owner;
    function eligible() {
      return owner !== null && active && visible && !suspended && !document.hidden && !reduced.matches && !unavailable &&
        !sprite.hidden && sprite.hasAttribute('src') && figure.clientWidth > 0 && figure.clientHeight > 0;
    }
    function stopFrames() {
      cancelAnimationFrame(running); running = 0;
      figure.classList.remove('vn-motion-ready');
    }
    function dispose() {
      stopFrames();
      if (!runtime) return;
      const r = runtime;
      runtime = null;
      r.renderer.domElement.removeEventListener('webglcontextlost', lost);
      r.renderer.domElement.remove();
      for (const item of r.portraits.values()) releasePortrait(item);
      r.portraits.clear(); r.bound=null;
      r.geometry.dispose(); r.material.dispose();
      r.renderer.dispose(); r.renderer.forceContextLoss();
    }
    function lost(e) {
      e.preventDefault();
      unavailable = true;
      version++; key = ''; dispose();
    }
    function makeRuntime(T) {
      const canvas = document.createElement('canvas');
      canvas.className = 'vn-motion-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      const renderer = new T.WebGLRenderer({canvas, alpha:true, antialias:false, depth:false,
        stencil:false, powerPreference:'low-power'});
      renderer.setClearColor(0, 0);
      renderer.outputColorSpace = T.SRGBColorSpace;
      const scene = new T.Scene();
      const camera = new T.OrthographicCamera(-1, 1, 1, -1, .1, 10);
      camera.position.z = 2;
      const geometry = new T.PlaneGeometry(1, 1, 18, 28);
      const uniforms = {
        neutral:{value:null}, atlas:{value:null}, cell:{value:new T.Vector2()},
        shift:{value:new T.Vector2()}, face:{value:new T.Vector4(.5,.75,.2,.18)},
        leftEye:{value:new T.Vector4()}, rightEye:{value:new T.Vector4()}, mouth:{value:new T.Vector4()},
        expression:{value:0}, frameScale:{value:1}, tileSize:{value:new T.Vector2(.5, .5)},
        eyeClosed:{value:0}, mouthOpen:{value:0}, restEyes:{value:0}, restMouth:{value:0},
        breath:{value:0}, sway:{value:0}, speech:{value:0}, nod:{value:0}
      };
      const material = new T.ShaderMaterial({uniforms, vertexShader, fragmentShader,
        transparent:true, depthTest:false, depthWrite:false, toneMapped:false});
      const mesh = new T.Mesh(geometry, material);
      mesh.frustumCulled = false;
      scene.add(mesh);
      const r = {T,renderer,scene,camera,mesh,geometry,material,uniforms,shaderFailed:false,
        portraits:new Map(),bound:null,registration:null};
      renderer.debug.onShaderError = () => { r.shaderFailed = true; };
      canvas.addEventListener('webglcontextlost', lost);
      figure.append(canvas);
      return r;
    }
    function texture(r, image) {
      const tex = new r.T.Texture(image);
      tex.colorSpace = r.T.SRGBColorSpace;
      tex.generateMipmaps = false;
      tex.minFilter = tex.magFilter = r.T.LinearFilter;
      tex.needsUpdate = true;
      return tex;
    }
    function resize(r) {
      const box = figure.getBoundingClientRect(), imgBox = sprite.getBoundingClientRect();
      const still = r.bound?.still;
      if (box.width < 1 || box.height < 1 || !still) return;
      const width = box.width, height = box.height;
      const density = Math.min(window.devicePixelRatio || 1, 1.75, 2200 / Math.max(width,height));
      if (r.density!==density) {
        r.renderer.setPixelRatio(density); r.density=density;
      }
      if (r.viewportWidth!==width || r.viewportHeight!==height) {
        r.renderer.setSize(Math.round(width),Math.round(height),false);
        Object.assign(r.camera,{left:-width/2,right:width/2,top:height/2,bottom:-height/2});
        r.camera.updateProjectionMatrix();
        r.viewportWidth=width; r.viewportHeight=height;
      }
      const k = Math.min(imgBox.width/still.width,imgBox.height/still.height);
      const dw = still.width*k, dh = still.height*k;
      r.mesh.scale.set(dw,dh,1);
      r.mesh.position.set(imgBox.left-box.left+imgBox.width/2-width/2,
        height/2-(imgBox.bottom-box.top)+dh/2,0);
      sizeDirty = false;
    }
    function targetKey() {
      return [sprite.dataset.vpTarget || '',sprite.dataset.vpPreset || '',sprite.dataset.vpVariant || '',
        sprite.getAttribute('src'),sprite.dataset.motionAtlas || '',sprite.dataset.motionRig || ''].join('|');
    }
    function draw(now) {
      running = 0;
      if (!runtime || !eligible()) { reconcile(); return; }
      if (now-previousFrame >= 1000 / 30 - 1) {
        const r = runtime, u = r.uniforms;
        if (r.sourceKey !== targetKey()) { reconcile(); return; }
        try {
          if (sizeDirty) resize(r);
          const t = now / 1000, age = (now - spokenAt) / 1000;
          u.breath.value = Math.sin(t*1.52);
          u.sway.value = Math.sin(t*.78);
          u.nod.value = age < 1.2 ? Math.sin(age*9)*Math.exp(-age*3.8)*(mood === 'happy' ? 1.4 : 1) : 0;
          u.speech.value = mouthOpen ? 1 : 0;
          if (now > blinkAt+140) blinkAt = now + 2700 + Math.random()*3100;
          const blink = (now-blinkAt)/140;
          const blinking = blink >= 0 && blink < 1;
          let pose = 0, weight = 0;
          const columns = r.registration?.columns || 2;
          if (columns === 3) {
            pose = moodTile[mood];
            weight = pose ? 1 : 0;
            u.eyeClosed.value = blinking && Math.sin(Math.PI*blink) >= .42 ? 1 : 0;
            u.mouthOpen.value = mouthOpen ? 1 : 0;
            u.restEyes.value = mood === 'happy' && age > 1.1 ? 1 : 0;
            u.restMouth.value = mood === 'happy' || mood === 'surprised' ? 1 : 0;
          } else if (blinking) { pose = 1; weight = Math.sin(Math.PI*blink); }
          else if (mouthOpen) { pose = 2; weight = 1; }
          else if (mood === 'happy' && age >= 0 && age < 1.25) {
            pose=3; weight=Math.min(1,age*8,(1.25-age)*6);
          }
          const aligned = r.registration?.poses[pose];
          // A cel blink is a closed eyelid, never a half-opacity overlay on an open eye.
          u.expression.value = aligned && weight >= .48 ? 1 : 0;
          if (aligned) {
            u.cell.value.set((pose % columns) / columns, pose < columns ? .5 : 0);
            u.shift.value.set(aligned.x,aligned.y);
            u.frameScale.value = aligned.scale;
          }
          r.renderer.render(r.scene,r.camera);
          if (r.shaderFailed || r.renderer.getContext().isContextLost()) throw Error('Renderer unavailable');
          r.drawnKey = r.sourceKey;
          const target = sprite.dataset.vpTarget || '';
          if (r.renderer.domElement.dataset.vpTarget !== target) r.renderer.domElement.dataset.vpTarget = target;
          if (!figure.classList.contains('vn-motion-ready')) figure.classList.add('vn-motion-ready');
          previousFrame = now;
        } catch { unavailable = true; version++; key=''; dispose(); return; }
      }
      running = requestAnimationFrame(draw);
    }
    function releasePortrait(item) {
      item.released = true;
      item.pendingImage?.removeAttribute('src');
      item.neutral.dispose(); item.atlas?.dispose();
      if (item.flipped) item.still.close();
      else item.still.width = item.still.height = 1;
    }
    function trimPortraits(r) {
      let bytes = 0;
      for (const item of r.portraits.values()) bytes += item.bytes;
      for (const [id,item] of r.portraits) {
        if (item === r.bound) continue;
        if (item.private || r.portraits.size > 3 || bytes > 48*1024*1024) {
          r.portraits.delete(id); bytes -= item.bytes; releasePortrait(item);
        }
      }
    }
    function applyAtlas(r, item) {
      const u = r.uniforms, registration = item.registration;
      u.atlas.value = item.atlas || item.neutral;
      u.expression.value = u.eyeClosed.value = u.mouthOpen.value = 0;
      u.restEyes.value = u.restMouth.value = 0;
      u.tileSize.value.set(1/(registration?.columns || 2), .5);
      if (registration) {
        u.face.value.fromArray(registration.face);
        if (registration.columns === 3) {
          for (const name of ['leftEye','rightEye','mouth']) u[name].value.fromArray(registration[name]);
        }
      }
      r.registration = registration;
    }
    function bindPortrait(r, item, nextKey) {
      r.portraits.delete(item.id); r.portraits.set(item.id, item);
      r.bound = item; r.sourceKey = nextKey;
      r.uniforms.neutral.value = item.neutral;
      applyAtlas(r,item);
      trimPortraits(r);
      sizeDirty = true; previousFrame = 0; draw(performance.now());
    }
    function atlasFor(r, item, source, rigSource, preset) {
      if (!r || r!==runtime || item.released || !source || item.pending || item.atlas || item.retryAfter > Date.now()) return;
      item.pending = true;
      (async () => {
        const url = new URL(source, location.href);
        if (url.origin !== location.origin || !['blob:', 'http:', 'https:'].includes(url.protocol)) return;
        const image = new Image();
        item.pendingImage=image; image.src = url.href;
        const [rig] = await Promise.all([rigSource ? loadRig(rigSource) : null, image.decode()]);
        if (runtime!==r || item.released || image.width > r.renderer.capabilities.maxTextureSize ||
            image.height > r.renderer.capabilities.maxTextureSize) return;
        const registration = rigSource
          ? registerCels(image,item.still,rig) : registerAtlas(image,item.still,item.flipped);
        if (!registration) return;
        item.registration = registration;
        item.atlas = texture(r,image);
        item.bytes += image.naturalWidth*image.naturalHeight*4;
        // An in-flight fetch belongs to the cached portrait, never to whichever
        // speaker happens to be visible when the network request completes.
        if (r.bound===item && r.sourceKey===targetKey()) applyAtlas(r,item);
        trimPortraits(r);
      })().catch(()=>{ item.retryAfter=Date.now()+3000; }).finally(()=>{
        item.pending=false; item.pendingImage=null;
      });
    }
    function reconcile() {
      // Portrait selection publishes its identity before a cold image is ready.
      // Wait for the atomic src/atlas commit instead of freezing the preceding face.
      if (sprite.dataset.vpPending==='true' && !suspended && !reduced.matches) {
        if (key) { version++; key=''; }
        cancelAnimationFrame(running); running=0; return;
      }
      if (!eligible()) {
        if (document.hidden || reduced.matches || suspended) { phraseStart = null; mouthOpen = false; }
        if (key) { version++; key=''; stopFrames(); }
        if (runtime && (owner===null || (!active && (owner===undefined || runtime.bound?.private)) || reduced.matches || suspended || unavailable)) dispose();
        return;
      }
      const nextKey=targetKey();
      if (key===nextKey) return;
      key=nextKey;
      const ticket=++version;
      stopFrames();
      const preset=sprite.dataset.vpPreset, atlas=sprite.dataset.motionAtlas || '', rig=sprite.dataset.motionRig || '';
      const id = 'member|' + nextKey;
      const cached=runtime?.portraits.get(id);
      if (cached) {
        bindPortrait(runtime,cached,nextKey); atlasFor(runtime,cached,atlas,rig,preset); return;
      }
      const current=()=>ticket===version && eligible() && sprite.dataset.vpPending!=='true' && targetKey()===nextKey;
      (async () => {
        library ||= import('./vendor/three-r180/three.module.min.js');
        const [T]=await Promise.all([library,sprite.decode()]);
        if (!current()) return;
        runtime ||= makeRuntime(T);
        const r=runtime;
        let still, flipped=false;
        // Bitmap snapshots are immutable. WebGL ignores UNPACK_FLIP_Y for
        // ImageBitmap, so orient it once during creation. Keep a canvas fallback.
        if (typeof createImageBitmap==='function') {
          try {
            still=await createImageBitmap(sprite,{imageOrientation:'flipY',premultiplyAlpha:'none'});
            flipped=true;
          } catch { /* A WebView may not support the requested bitmap options. */ }
        }
        if (!current() || runtime!==r) { still?.close(); return; }
        if (!still) {
          still=document.createElement('canvas');
          still.width=sprite.naturalWidth; still.height=sprite.naturalHeight;
          still.getContext('2d').drawImage(sprite,0,0);
        }
        const item={id,still,flipped,neutral:texture(r,still),atlas:null,registration:null,
          bytes:still.width*still.height*4,private:true,pending:false,released:false};
        bindPortrait(r,item,nextKey); atlasFor(r,item,atlas,rig,preset);
      })().catch(() => {
        if (ticket!==version) return;
        if (sprite.complete && sprite.naturalWidth) unavailable=true;
        key='';dispose();
      });
    }
    new MutationObserver(reconcile).observe(sprite,{attributes:true,
      attributeFilter:['src','hidden','data-vp-target','data-motion-atlas','data-motion-rig','data-vp-preset','data-vp-pending','data-vp-variant']});
    new ResizeObserver(() => { sizeDirty=true; reconcile(); }).observe(figure);
    new IntersectionObserver(entries => { visible=entries[0].isIntersecting; reconcile(); }).observe(figure);
    sprite.addEventListener('load',reconcile);
    document.addEventListener('visibilitychange',reconcile);
    reduced.addEventListener('change',reconcile);
    window.addEventListener('pagehide',() => { suspended=true; reconcile(); });
    window.addEventListener('pageshow',() => { suspended=false; reconcile(); });
    return {
      setContext(nextOwner) {
        if (owner===nextOwner) return;
        owner=nextOwner; version++; key=''; unavailable=false;
        dispose();
      },
      present() {
        reconcile();
        if (runtime?.drawnKey !== targetKey()) figure.classList.remove('vn-motion-ready');
      },
      setActive(next) {
        active = Boolean(next);
        if (!active) { lastId=''; spokenAt=-Infinity; mood='neutral'; phraseStart=null; mouthOpen=false; }
        reconcile();
      },
      say(msg) {
        if (!active || !msg || lastId === msg.id) return;
        lastId = msg.id;
        const text = Array.isArray(msg.parts)
          ? msg.parts.filter(p => ['text','markdown','mface'].includes(p.type)).map(p => p.text).join('')
          : String(msg.text || '');
        mood = messageMood(text.slice(0, 1000));
        spokenAt = -Infinity;
        phraseStart = null;
        mouthOpen = false;
      },
      setSpeaking(id, speaking, index) {
        if (!active || id !== lastId) return;
        if (!speaking || reduced.matches || document.hidden || !Number.isSafeInteger(index) || index < 0) {
          phraseStart = null;
          mouthOpen = false;
          return;
        }
        if (spokenAt === -Infinity) spokenAt = performance.now();
        if (phraseStart === null || index < phraseStart) phraseStart = index;
        // Each pair of revealed graphemes alternates open and closed. Pauses and skips
        // are driven by the same timeline as the text, including its final character.
        mouthOpen = Math.floor((index - phraseStart) / 2) % 2 === 0;
      }
    };
  }
  window.qingjianMotion = {attach};
})();
