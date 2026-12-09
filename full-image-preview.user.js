// ==UserScript==
// @name         Full Image Preview
// @namespace    kaser.full-image-preview
// @version      0.1.6
// @description  Hover image thumbnails to preview the largest available image. Initial support: IMDb.
// @match        https://imdb.com/*
// @match        https://*.imdb.com/*
// @updateURL    https://raw.githubusercontent.com/kaser4/full-image-preview/main/full-image-preview.meta.js
// @downloadURL  https://raw.githubusercontent.com/kaser4/full-image-preview/refs/heads/main/full-image-preview.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @noframes
// ==/UserScript==

(() => {
  'use strict';

  let target;
  let timer;
  let preview;
  let x = 0;
  let y = 0;

  GM_registerMenuCommand('Hover delay', () => {
    const input = window.prompt(
      'Enter the preview delay in seconds, from 0 to 10 (for example, 0.5 or 1).',
      String(GM_getValue('hoverDelaySeconds', 0.3)),
    );
    if (input === null) return;

    const normalized = input.trim()
      .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
      .replace(/[\u066B,]/g, '.');
    const seconds = Number(normalized);
    if (!normalized || !Number.isFinite(seconds) || seconds < 0 || seconds > 10) {
      window.alert('Enter a delay between 0 and 10 seconds.');
      return;
    }
    GM_setValue('hoverDelaySeconds', seconds);
  });

  function imageCandidates(img) {
    const sources = [img.currentSrc, img.getAttribute('src'), img.getAttribute('data-src')];
    const urls = [];
    for (const source of sources) {
      if (!source) continue;
      const url = new URL(source, document.baseURI);
      if (url.protocol !== 'https:' ||
          !/(^|\.)(media-amazon\.com|media-imdb\.com|ssl-images-amazon\.com)$/.test(url.hostname) ||
          !/^\/images\/[MI]\//.test(url.pathname) ||
          /nopicture|no-poster|placeholder|sprite/i.test(url.pathname)) continue;

      const original = new URL(url);
      original.pathname = original.pathname.replace(/\._[^/]+\.(?:jpeg|jpg|png|webp|avif|gif)$/i, '._V1_.jpg');
      if (original.pathname !== url.pathname) {
        original.search = '';
        original.hash = '';
      }
      urls.push(original.href, url.href);
    }
    return [...new Set(urls)];
  }

  function position() {
    if (!preview?.image.naturalWidth) return;
    const { image, scale } = preview;
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    const left = width > innerWidth
      ? (innerWidth - width) * Math.min(1, Math.max(0, x / innerWidth))
      : (innerWidth - width) / 2;
    const top = height > innerHeight
      ? (innerHeight - height) * Math.min(1, Math.max(0, y / innerHeight))
      : (innerHeight - height) / 2;
    Object.assign(image.style, {
      width: width + 'px', height: height + 'px', left: left + 'px', top: top + 'px',
    });
  }

  function close() {
    clearTimeout(timer);
    preview?.host.remove();
    preview = undefined;
  }

  function show(img, urls) {
    const host = document.createElement('div');
    host.setAttribute('popover', 'manual');
    host.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;margin:0;padding:0;border:0;background:transparent;overflow:visible;pointer-events:none;z-index:2147483647;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const image = document.createElement('img');
    image.alt = img.alt || 'IMDb image preview';
    image.style.cssText = 'position:fixed;display:none;max-width:none;max-height:none;pointer-events:auto;cursor:zoom-out;box-shadow:0 4px 30px #0009;';
    let index = 0;
    preview = { host, image, scale: 1 };
    image.addEventListener('load', () => {
      if (preview?.image !== image) return;
      position();
      image.style.display = 'block';
    });
    image.addEventListener('error', () => {
      if (preview?.image !== image) return;
      index += 1;
      if (index < urls.length) image.src = urls[index];
      else close();
    });
    image.addEventListener('wheel', (event) => {
      if (preview?.image !== image || !image.naturalWidth) return;
      event.preventDefault();
      const fit = Math.min(innerWidth / image.naturalWidth, innerHeight / image.naturalHeight, 1);
      preview.scale = Math.min(4, Math.max(fit, preview.scale * (event.deltaY < 0 ? 1.15 : 1 / 1.15)));
      position();
    }, { passive: false });

    shadow.append(image);
    document.body.append(host);
    if (typeof host.showPopover === 'function') host.showPopover();
    image.src = urls[index];
  }

  document.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse') return;
    x = event.clientX;
    y = event.clientY;
    if (preview) {
      position();
      return;
    }
    const img = document.elementsFromPoint(x, y).find((element) =>
      element instanceof HTMLImageElement && element.width >= 48 && element.height >= 48);
    if (img === target) return;
    clearTimeout(timer);
    target = img;
    if (!img) return;
    timer = setTimeout(() => {
      if (!img.isConnected || !document.elementsFromPoint(x, y).includes(img)) return;
      const urls = imageCandidates(img);
      if (urls.length) show(img, urls);
    }, Math.round(GM_getValue('hoverDelaySeconds', 0.3) * 1000));
  }, { passive: true });

  document.addEventListener('click', (event) => {
    if (!preview) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
  }, true);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });
  document.addEventListener('pointerleave', () => {
    if (preview) return;
    clearTimeout(timer);
    target = undefined;
  });
  window.addEventListener('resize', position);
})();
