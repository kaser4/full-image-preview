// ==UserScript==
// @name         Full Image Preview
// @namespace    kaser.full-image-preview
// @version      0.2.4
// @description  Scan and save sites to preview larger images by hovering over thumbnails.
// @match        http://*/*
// @match        https://*/*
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
  const site = location.hostname;
  const imdb = /(^|\.)imdb\.com$/i.test(site);
  const savedSites = () => GM_getValue('savedSites', []);

  GM_registerMenuCommand('Scan this page', () => {
    const count = [...document.images].filter((img) => isThumbnail(img) && imageCandidates(img).length).length;
    if (!count) {
      window.alert('No larger-image candidates found on this page. Try scrolling to load more thumbnails and scan again.');
      return;
    }
    if (!window.confirm(`Found ${count} possible larger-image links on ${site}. Image sizes are checked when you hover. Save this site and reload the page?`)) return;
    GM_setValue('savedSites', [...new Set([...savedSites(), site])]);
    location.reload();
  });

  if (savedSites().includes(site)) {
    GM_registerMenuCommand('Remove this saved site', () => {
      GM_setValue('savedSites', savedSites().filter((host) => host !== site));
      location.reload();
    });
  }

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

  function imageUrl(raw) {
    if (!raw) return null;
    try {
      const url = new URL(raw, document.baseURI);
      return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : null;
    } catch {
      return null;
    }
  }

  function isImdbImage(url) {
    return url?.protocol === 'https:' &&
      /(^|\.)(media-amazon\.com|media-imdb\.com|ssl-images-amazon\.com|images-amazon\.com)$/i.test(url.hostname) &&
      /^\/images\/[MI]\//.test(url.pathname) &&
      !/nopicture|no-poster|placeholder|sprite/i.test(url.pathname);
  }

  function largerUrl(source) {
    const url = new URL(source.href);
    if (/(^|\.)(media-amazon\.com|media-imdb\.com|ssl-images-amazon\.com|images-amazon\.com)$/i.test(url.hostname)) {
      if (/^\/images\/M\//.test(url.pathname) || (imdb && isImdbImage(url))) {
        url.pathname = url.pathname.replace(/\._[^/]+\.(?:jpe?g|png|webp|avif|gif)$/i, '._V1_.jpg');
      } else if (/^\/images\/I\//.test(url.pathname)) {
        url.pathname = url.pathname.replace(/\._(?:AC|SX|SY|SL|SS|SR|UL|UX|UY|CR|QL|FM)[^/]*(\.[a-z0-9]+)$/i, '$1');
      }
      if (url.pathname !== source.pathname) url.search = '';
    } else if (url.hostname === 'pbs.twimg.com' && url.pathname.startsWith('/media/')) {
      url.pathname = url.pathname.replace(/:(?:small|medium|large|thumb|orig|\d+x\d+)$/i, '');
      url.searchParams.set('name', 'orig');
    } else {
      url.pathname = url.pathname.replace(/(\.(?:jpe?g|png|webp|avif))_\d+x\d+[\w.]*/i, '$1');
      url.pathname = url.pathname.replace(/\/th_([^/]+\.(?:jpe?g|png|webp|avif|gif))$/i, '/$1');
    }
    return url.href !== source.href ? url.href : '';
  }

  function isThumbnail(img) {
    return img.width >= 32 && img.height >= 32;
  }

  function sizedImageUrls(img) {
    const raw = img.getAttribute('data-a-dynamic-image');
    if (!raw) return [];
    try {
      return Object.entries(JSON.parse(raw))
        .filter(([, size]) => Array.isArray(size) && size.length === 2 && size.every((value) => Number.isFinite(value) && value > 0))
        .sort(([, a], [, b]) => b[0] * b[1] - a[0] * a[1])
        .map(([url]) => imageUrl(url))
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  function imageCandidates(img) {
    const sources = [img.currentSrc, img.getAttribute('src'), img.getAttribute('data-src')].map(imageUrl).filter(Boolean);
    const primary = sources[0];
    if (primary && /nopicture|no-poster|placeholder|sprite/i.test(primary.pathname)) return [];

    const explicit = ['data-original', 'data-full', 'data-full-src', 'data-zoom-image', 'data-large',
      'data-hires', 'data-old-hires', 'data-a-hires', 'data-zoom-hires', 'data-hires-replacement']
      .map((name) => imageUrl(img.getAttribute(name)));
    const link = imageUrl(img.closest('a[href]')?.href);
    if (link && /\.(?:jpe?g|png|webp|avif|gif|bmp)$/i.test(link.pathname)) explicit.unshift(link);

    const candidates = [...explicit.filter(Boolean).map((url) => url.href), ...sources.map(largerUrl),
      ...sizedImageUrls(img).map((url) => url.href)];
    const renderedWidth = img.width;
    const srcsets = [img.getAttribute('srcset'), img.getAttribute('data-srcset')];
    for (const source of img.closest('picture')?.querySelectorAll('source[srcset]') || []) {
      if (!source.media || window.matchMedia(source.media).matches) srcsets.push(source.srcset);
    }
    const responsive = srcsets.filter(Boolean).flatMap((srcset) =>
      [...srcset.matchAll(/(?:^|,\s*)(\S+)\s+(\d+(?:\.\d+)?)(w|x)\s*(?=,|$)/g)].map(([, raw, size, unit]) => ({
        url: imageUrl(raw),
        width: Number(size) * (unit === 'x' ? renderedWidth : 1),
      }))).filter(({ url, width }) => url && width > renderedWidth);
    responsive.sort((a, b) => b.width - a.width);
    candidates.push(...responsive.map(({ url }) => url.href));

    const larger = [...new Set(candidates.filter((url) => url && url !== primary?.href))];
    if (larger.length) return larger;
    if (imdb && isImdbImage(primary)) return [primary.href];
    return [];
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
    if (preview?.frame) cancelAnimationFrame(preview.frame);
    preview?.host.remove();
    preview = undefined;
  }

  function show(img, urls) {
    const host = document.createElement('div');
    host.setAttribute('popover', 'manual');
    host.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;margin:0;padding:0;border:0;background:transparent;overflow:visible;pointer-events:none;z-index:2147483647;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const image = document.createElement('img');
    image.alt = img.alt || 'Image preview';
    image.style.cssText = 'position:fixed;display:none;max-width:none;max-height:none;pointer-events:auto;cursor:zoom-out;box-shadow:0 4px 30px #0009;';
    const loading = document.createElement('span');
    loading.setAttribute('role', 'status');
    loading.textContent = 'Loading image...';
    loading.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);padding:8px 12px;border-radius:6px;background:#202124;color:#fff;font:14px system-ui,sans-serif;pointer-events:none;';
    let index = 0;
    const thumbnailWidth = img.naturalWidth || img.width;
    const thumbnailHeight = img.naturalHeight || img.height;
    const displayedSource = imageUrl(img.currentSrc || img.getAttribute('src'))?.href;
    preview = { host, image, scale: 1 };
    function tryNext() {
      if (preview?.image !== image) return;
      image.style.display = 'none';
      index += 1;
      if (index < urls.length) image.src = urls[index];
      else close();
    }
    function hasLargerImage() {
      const candidate = imageUrl(urls[index]);
      const imdbOriginal = imdb && isImdbImage(candidate) &&
        (candidate.href === displayedSource || /\._V1_\.jpg$/i.test(candidate.pathname));
      return image.naturalWidth > 0 && (imdbOriginal ||
        image.naturalWidth * image.naturalHeight > thumbnailWidth * thumbnailHeight);
    }
    function revealImage() {
      position();
      image.style.display = 'block';
    }
    function showWhileLoading() {
      if (preview?.image !== image) return;
      if (!image.complete && hasLargerImage()) revealImage();
      preview.frame = requestAnimationFrame(showWhileLoading);
    }
    image.addEventListener('load', () => {
      if (preview?.image !== image) return;
      if (!hasLargerImage()) {
        tryNext();
        return;
      }
      cancelAnimationFrame(preview.frame);
      loading.remove();
      revealImage();
    });
    image.addEventListener('error', tryNext);
    image.addEventListener('wheel', (event) => {
      if (preview?.image !== image || !image.naturalWidth) return;
      event.preventDefault();
      const fit = Math.min(innerWidth / image.naturalWidth, innerHeight / image.naturalHeight, 1);
      preview.scale = Math.min(4, Math.max(fit, preview.scale * (event.deltaY < 0 ? 1.15 : 1 / 1.15)));
      position();
    }, { passive: false });

    shadow.append(image, loading);
    document.body.append(host);
    if (typeof host.showPopover === 'function') host.showPopover();
    image.src = urls[index];
    preview.frame = requestAnimationFrame(showWhileLoading);
  }

  if (!imdb && !savedSites().includes(site)) return;

  document.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse') return;
    x = event.clientX;
    y = event.clientY;
    if (preview) {
      position();
      return;
    }
    const img = document.elementsFromPoint(x, y).find((element) =>
      element instanceof HTMLImageElement && isThumbnail(element));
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
