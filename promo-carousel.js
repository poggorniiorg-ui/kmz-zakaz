(function () {
  'use strict';

  var carousel = document.querySelector('.promo-carousel');
  if (!carousel) return;

  var panel = carousel.closest('.news-panel');
  var area = carousel.closest('.showcase');
  var toggle = panel.querySelector('.news-toggle');
  if (window.KMZPhone) {
    var install = area.querySelector('.app-install');
    if (install) install.remove();
    area.classList.add('no-app');
  }
  var slides = carousel.querySelectorAll('.cheese-promo');
  if (!slides.length) return;

  var dots = carousel.querySelector('.news-dots');
  var compact = false;
  // A slide change is instant. Motion effects stay off in reduced-motion mode.
  var paused = false;
  var play = document.createElement('button');
  var key = 'kmz_news_folded';
  var loaded = [];
  var current = 0;
  var navigation = 0;
  var keyboardFocus = false;
  var timer;
  var touchStart;
  var discardClick = false;

  function loadSlide(index) {
    if (loaded[index]) return loaded[index];

    var slide = slides[index];
    var img = slide.querySelector('img');
    var source = slide.querySelector('source');
    loaded[index] = new Promise(function (resolve) {
      function finish(ready) {
        img.removeEventListener('load', loadedImage);
        img.removeEventListener('error', failedImage);
        if (ready && typeof img.decode === 'function') {
          img.decode().then(function () { resolve(true); }, function () {
            resolve(img.complete && img.naturalWidth > 0);
          });
        } else {
          resolve(ready);
        }
      }

      function loadedImage() { finish(img.naturalWidth > 0); }

      function failedImage() {
        if (source && source.hasAttribute('srcset')) {
          source.removeAttribute('srcset');
          return;
        }
        finish(false);
      }

      img.addEventListener('load', loadedImage);
      img.addEventListener('error', failedImage);
      var deferredSrc = img.getAttribute('data-src');
      if (deferredSrc) {
        if (source) source.setAttribute('srcset', source.getAttribute('data-srcset'));
        img.setAttribute('src', deferredSrc);
        img.removeAttribute('data-src');
      } else if (img.complete) {
        if (img.naturalWidth) loadedImage();
        else failedImage();
      }
    });

    return loaded[index];
  }

  function schedule() {
    window.clearTimeout(timer);
    if (compact || paused || document.hidden || keyboardFocus || touchStart || slides.length < 2) return;
    var duration = Number(slides[current].getAttribute('data-duration-ms')) || 3000;
    timer = window.setTimeout(function () { move(1, false); }, duration);
  }

  function show(index, focus) {
    current = index;
    for (var i = 0; i < slides.length; i++) slides[i].hidden = i !== current;
    for (var j=0; j<slides.length; j++) dots.children[j].setAttribute('aria-pressed', String(j===current));
    if (focus) slides[current].focus();
    if (!compact && !document.hidden && slides.length > 1) loadSlide((current + 1) % slides.length);
    schedule();
  }

  function move(direction, focus) {
    window.clearTimeout(timer);
    var request = ++navigation;

    function tryNext(offset) {
      if (request !== navigation) return;
      if (offset >= slides.length) {
        schedule();
        return;
      }
      var index = (current + direction * offset + slides.length) % slides.length;
      loadSlide(index).then(function (ready) {
        if (request !== navigation) return;
        if (ready) show(index, focus);
        else tryNext(offset + 1);
      });
    }

    tryNext(1);
  }

  carousel.addEventListener('focusin', function (event) {
    if (window.CSS && CSS.supports('selector(:focus-visible)')) {
      keyboardFocus = event.target !== play && event.target.matches(':focus-visible');
      if (keyboardFocus) navigation++;
      schedule();
    }
  });
  carousel.addEventListener('focusout', function () { keyboardFocus = false; schedule(); });
  carousel.addEventListener('keydown', function (event) {
    if (compact) return;
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    move(event.key === 'ArrowRight' ? 1 : -1, true);
  });
  carousel.addEventListener('touchstart', function (event) {
    touchStart = event.touches.length === 1 ? event.touches[0] : null;
    discardClick = false;
    if (touchStart) {
      navigation++;
      window.clearTimeout(timer);
    }
  }, {passive:true});
  carousel.addEventListener('touchcancel', function () { touchStart = null; schedule(); });
  carousel.addEventListener('touchend', function (event) {
    if (!touchStart) return;
    var end = event.changedTouches[0];
    var dx = end.clientX - touchStart.clientX;
    var dy = end.clientY - touchStart.clientY;
    touchStart = null;
    if (Math.abs(dx) >= 45 && Math.abs(dx) > 1.5 * Math.abs(dy)) {
      discardClick = true;
      move(dx < 0 ? 1 : -1, false);
      window.setTimeout(function () { discardClick = false; }, 500);
    } else schedule();
  }, {passive:true});
  carousel.addEventListener('click', function (event) {
    if (discardClick) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) navigation++;
    schedule();
  });

  function fold(value, save) {
    compact = value;
    carousel.hidden = compact;
    area.classList.toggle('news-folded', compact);
    var label = compact ? 'Показать новинки' : 'Свернуть новинки';
    toggle.setAttribute('aria-expanded', String(!compact));
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    if (save) {
      try { localStorage.setItem(key, compact ? '1' : '0'); } catch (_) {}
      navigation++;
    }
    if (!compact) show(current, false);
    else window.clearTimeout(timer);
  }
  toggle.addEventListener('click', function(){ fold(!compact, true); });
  // Mouse hover must not stop rotation. The slide remains stable during a press.
  var pressing = false;
  carousel.addEventListener('mousedown',function(){pressing=true;window.clearTimeout(timer);});
  function release(){if(pressing){pressing=false;schedule();}}
  window.addEventListener('mouseup',release);
  window.addEventListener('blur',release);
  Array.prototype.forEach.call(slides,function(slide,n){
    var dot = document.createElement('button');
    dot.type='button';
    dot.setAttribute('aria-label',slide.querySelector('.news-title').textContent);
    dot.setAttribute('aria-pressed', String(n===0));
    dot.addEventListener('click',function(){
      window.clearTimeout(timer);
      var token=++navigation;
      loadSlide(n).then(function(ok){
        if (token!==navigation) return;
        if (ok) show(n,false);
        else move(1,false);
      });
    });
    dots.appendChild(dot);
  });
  function updatePlay(){
    var label=paused?'Включить автолистание':'Приостановить автолистание';
    play.setAttribute('aria-label',label);
    play.setAttribute('data-paused',String(paused));
    play.title=label;
  }
  if(slides.length>1){
    play.type='button';
    play.className='news-play';
    updatePlay();
    play.addEventListener('click',function(){
      paused=!paused;
      navigation++;
      updatePlay();
      schedule();
    });
    dots.appendChild(play);
  }
  var stored=false;
  try { stored=localStorage.getItem(key)==='1'; } catch (_) {}
  fold(stored,false);
  loadSlide(0).then(function (ready) {
    if (navigation) return;
    if (ready) show(0, false);
    else move(1, false);
  });
})();
