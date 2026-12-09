// ==UserScript==
// @name         Full Image Preview
// @namespace    kaser.full-image-preview
// @version      0.3.9
// @description  Scan and save sites to preview larger images by hovering over thumbnails.
// @match        http://*/*
// @match        https://*/*
// @updateURL    https://raw.githubusercontent.com/kaser4/full-image-preview/main/full-image-preview.meta.js
// @downloadURL  https://raw.githubusercontent.com/kaser4/full-image-preview/refs/heads/main/full-image-preview.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      *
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
  const savedSites = () => GM_getValue('savedSites', []);
  let imageRecords;
  let recordsPage;
  const linkedPages = new Map();

  let settingsHost;
  let refreshSettings;
  let scanToast;
  let toastTimer;
  let scanning = false;
  let enabled = savedSites().includes(site);
  const mappingStorageKey = 'verifiedImages:' + site;
  const verifiedImages = new Map(GM_getValue(mappingStorageKey, []));
  GM_registerMenuCommand('Scan this page', () => { void scanPage(); });
  GM_registerMenuCommand('Settings', openSettings);

  function showScanHint(message, duration = 5500) {
    clearTimeout(toastTimer);
    scanToast?.remove();
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;bottom:18px;right:18px;z-index:2147483647;pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const note = document.createElement('div');
    note.setAttribute('role', 'status');
    note.style.cssText = 'box-sizing:border-box;max-width:min(370px,calc(100vw - 36px));padding:10px 14px;border:1px solid #456080;border-radius:10px;background:#152238;color:#edf3ff;font:14px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px #0006;overflow-wrap:anywhere;';
    note.textContent = message;
    shadow.append(note);
    document.documentElement.append(host);
    scanToast = host;
    if (duration) {
      toastTimer = setTimeout(() => {
        host.remove();
        scanToast = undefined;
      }, duration);
    }
  }

  async function scanPage() {
    if (scanning) return;
    scanning = true;
    showScanHint('Checking image links...', 0);
    try {
      imageRecords = undefined;
      const direct = [];
      const linked = [];
      const controls = [...document.querySelectorAll(pictureControlSelector)].map(pictureControl).filter(Boolean);
      for (const img of document.images) {
        if (!isThumbnail(img)) continue;
        const urls = imageCandidates(img);
        const page = linkedPage(img);
        if (urls.length) direct.push({ img, urls, page });
        else if (page) linked.push({ img, urls, page });
      }
      const sample = [...controls.slice(0, 4), ...direct, ...linked, ...controls.slice(4)].slice(0, 8);
      const results = await withDeadline(null, 15000, (signal) =>
        Promise.allSettled(sample.map((item) => verifyThumbnail(item, signal))));
      const verified = results.filter((result) => result.status === 'fulfilled' && result.value).length;
      if (!verified) {
        const error = results.find((result) => result.status === 'rejected');
        if (error) {
          console.warn('Full Image Preview: could not verify a thumbnail.', error.reason);
          showScanHint('An image check failed. No larger image was verified.');
          return;
        }
        showScanHint(sample.length ? 'No larger image verified in ' + sample.length + ' checked thumbnails.'
          : 'No image links found on this page.');
        return;
      }
      GM_setValue('savedSites', [...new Set([...savedSites(), site])]);
      GM_setValue(mappingStorageKey, [...verifiedImages]);
      enabled = true;
      refreshSettings?.();
      showScanHint('Saved ' + site + '. Verified larger images: ' + verified + ' of ' + sample.length + ' checked.');
    } catch (error) {
      console.warn('Full Image Preview: scan failed.', error);
      showScanHint('Could not finish scanning this page.');
    } finally {
      scanning = false;
    }
  }

  async function withDeadline(parent, milliseconds, operation) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (parent?.aborted) abort();
    else parent?.addEventListener('abort', abort, { once: true });
    const deadline = setTimeout(abort, milliseconds);
    try {
      return await operation(controller.signal);
    } finally {
      clearTimeout(deadline);
      parent?.removeEventListener('abort', abort);
    }
  }

  function validHostname(value) {
    return typeof value === 'string' && !!value && imageUrl('https://' + value + '/')?.hostname === value;
  }

  async function saveBackup(status) {
    if (typeof window.showSaveFilePicker !== 'function') {
      status.textContent = 'Save As is unavailable here. Open Settings on an HTTPS page in a browser that supports the file picker.';
      return;
    }
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: 'full-image-preview-sites.json',
        types: [{ description: 'JSON backup', accept: { 'application/json': ['.json'] } }],
      });
      const file = await handle.createWritable();
      await file.write(JSON.stringify({ version: 1, sites: savedSites() }, null, 2));
      await file.close();
      status.textContent = 'Backup saved.';
    } catch (error) {
      if (error.name !== 'AbortError') status.textContent = 'Could not save the backup in the selected location.';
    }
  }

  function openSettings() {
    if (settingsHost) return;
    close();
    target = undefined;
    const host = document.createElement('div');
    settingsHost = host;
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        [hidden] { display: none !important; }
        dialog { box-sizing: border-box; width: min(620px, calc(100vw - 28px)); max-height: calc(100dvh - 32px);
          margin: auto; padding: 0; overflow: auto; border: 1px solid #33435e; border-radius: 20px;
          color: #edf3ff; background: #101a2b; color-scheme: dark; box-shadow: 0 24px 88px #050b19b8;
          font: 14px/1.5 system-ui, sans-serif; }
        dialog::backdrop { background: #070e20a8; }
        header { display: flex; justify-content: space-between; align-items: start; gap: 16px; padding: 22px 24px;
          background: linear-gradient(115deg, #20375b, #16243c 72%); border-bottom: 1px solid #33435e; }
        h1, h2, p { margin: 0; }
        h1 { font-size: 23px; letter-spacing: -.4px; }
        h2 { font-size: 15px; }
        header p, section p { color: #b8c9e6; overflow-wrap: anywhere; }
        main { display: grid; gap: 12px; padding: 16px; }
        section { border: 1px solid #2b3d59; border-radius: 13px; padding: 14px; background: #152238; }
        .row { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; justify-content: space-between; }
        .actions { justify-content: flex-start; margin-top: 9px; }
        button, input { font: inherit; }
        button { border: 1px solid #456080; border-radius: 8px; background: #223752; color: inherit;
          padding: 6px 11px; cursor: pointer; }
        button:hover { background: #2b4567; }
        button:focus-visible, input:focus-visible { outline: 2px solid #9ac8ff; outline-offset: 2px; }
        input[type=number] { width: 82px; box-sizing: border-box; padding: 6px 8px; color: inherit;
          background: #101a2b; border: 1px solid #456080; border-radius: 8px; }
        ul { list-style: none; padding: 0; margin: 7px 0 0; max-height: 160px; overflow: auto; }
        li { padding: 7px 0; border-top: 1px solid #2b3d59; overflow-wrap: anywhere; }
        li span { min-width: 0; }
        footer { min-height: 21px; padding: 0 17px 14px; color: #c7dbf8; overflow-wrap: anywhere; }
      </style>
      <dialog aria-labelledby="preview-heading">
        <header><div><h1 id="preview-heading">Full Image Preview</h1><p>Settings</p></div><button id="close" type="button">Close</button></header>
        <main>
          <section class="row"><label for="delay"><strong>Hover delay</strong></label>
            <div><input id="delay" type="number" min="0" max="10" step="any" required> seconds</div>
          </section>
          <section><div class="row"><h2>Saved sites</h2><p id="site-count"></p></div>
            <ul id="sites"></ul>
          </section>
          <section><h2>Backup and restore</h2><div class="row actions">
            <button id="backup" type="button">Save backup...</button><button id="restore" type="button">Restore from file...</button>
            <input id="file" type="file" accept=".json,application/json" hidden>
          </div></section>
        </main>
        <footer id="status" role="status"></footer>
      </dialog>`;
    const get = (id) => shadow.getElementById(id);
    const dialog = shadow.querySelector('dialog');
    const status = get('status');
    const delay = get('delay');
    const file = get('file');
    const list = get('sites');
    delay.value = String(GM_getValue('hoverDelaySeconds', 0.3));

    function refreshSites() {
      const sites = [...savedSites()].sort();
      enabled = sites.includes(site);
      get('site-count').textContent = sites.length ? String(sites.length) : 'No saved sites';
      list.replaceChildren();
      for (const hostname of sites) {
        const row = document.createElement('li');
        row.className = 'row';
        const label = document.createElement('span');
        label.textContent = hostname;
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'Remove';
        button.setAttribute('aria-label', 'Remove ' + hostname);
        button.addEventListener('click', () => {
          GM_setValue('savedSites', savedSites().filter((item) => item !== hostname));
          GM_setValue('verifiedImages:' + hostname, []);
          if (hostname === site) verifiedImages.clear();
          refreshSites();
          status.textContent = 'Removed ' + hostname + '.';
        });
        row.append(label, button);
        list.append(row);
      }
    }

    delay.addEventListener('change', () => {
      if (!delay.reportValidity()) return;
      GM_setValue('hoverDelaySeconds', delay.valueAsNumber);
      status.textContent = 'Hover delay saved.';
    });
    get('backup').addEventListener('click', () => saveBackup(status));
    get('restore').addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
      const selected = file.files[0];
      if (!selected) return;
      try {
        const backup = JSON.parse(await selected.text());
        if (backup.version !== 1 || !Array.isArray(backup.sites) || !backup.sites.every(validHostname)) {
          throw new Error('Invalid site backup');
        }
        const before = savedSites();
        const merged = [...new Set([...before, ...backup.sites])];
        GM_setValue('savedSites', merged);
        refreshSites();
        status.textContent = 'Restored ' + (merged.length - before.length) + ' new sites.';
      } catch {
        status.textContent = 'Could not restore this Full Image Preview backup.';
      } finally {
        file.value = '';
      }
    });
    get('close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      refreshSettings = undefined;
      host.remove();
      settingsHost = undefined;
    });
    refreshSettings = refreshSites;
    refreshSites();
    document.documentElement.append(host);
    dialog.showModal();
  }

  function imageUrl(raw, base = document.baseURI) {
    if (!raw) return null;
    try {
      const url = new URL(raw, base);
      return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : null;
    } catch {
      return null;
    }
  }

  function largerUrl(source) {
    const url = new URL(source.href);
    if (/^t\d+\./i.test(url.hostname) && /^\/thumbs\/\d+\/[^/]+\.(?:jpe?g|png|webp|avif|gif)$/i.test(url.pathname)) {
      url.hostname = url.hostname.replace(/^t(\d+)\./i, 'img$1.');
      url.pathname = url.pathname.replace(/^\/thumbs\//, '/images/');
    }
    url.pathname = url.pathname
      .replace(/\._V1_[^/]+\.(?:jpe?g|png|webp|avif|gif)$/i, '._V1_.jpg')
      .replace(/\._(?:AC|SX|SY|SL|SS|SR|UL|UX|UY|CR|QL|FM)[^/]*(\.[a-z0-9]+)$/i, '$1')
      .replace(/(\.(?:jpe?g|png|webp|avif))_\d+x\d+[\w.]*/i, '$1')
      .replace(/\/th\/(?=[^?#]+\.(?:jpe?g|png|webp|avif|gif)$)/i, '/i/')
      .replace(/(?:\.md|\.th|_t)(?=\.(?:jpe?g|png|webp|avif|gif)$)/i, '')
      .replace(/\/th_([^/]+\.(?:jpe?g|png|webp|avif|gif))$/i, '/$1');
    if (url.searchParams.has('format') && /^(?:small|medium|large|thumb|\d+x\d+)$/i.test(url.searchParams.get('name'))) {
      url.searchParams.set('name', 'orig');
    }
    return url.href !== source.href ? url.href : '';
  }

  function isThumbnail(img) {
    return img.width >= 32 && img.height >= 32;
  }

  function isImageElement(element) {
    return element?.localName === 'img' && element.namespaceURI === 'http://www.w3.org/1999/xhtml';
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

  function assetKey(url) {
    const normalized = imageUrl(largerUrl(url)) || url;
    return normalized.hostname + normalized.pathname;
  }

  function readImageRecords(doc, base) {
    const records = new Map();
    for (const script of doc.querySelectorAll('script:not([src])')) {
      const text = script.textContent;
      if (!text || !/['"](?:thumb|thumbnail|thumbnailUrl)['"]\s*:/i.test(text)) continue;
      for (const [record] of text.matchAll(/\{[^{}]{1,6000}\}/g)) {
        const fields = new Map();
        for (const [, key, quote, value] of record.matchAll(/['"](thumb|thumbnail|thumbnailUrl|hiRes|large|full|original|contentUrl)['"]\s*:\s*(['"])(.*?)\2/gi)) {
          const url = imageUrl(value.replace(/\\\//g, '/'), base);
          if (url) fields.set(key.toLowerCase(), url);
        }
        const thumb = fields.get('thumb') || fields.get('thumbnail') || fields.get('thumbnailurl');
        if (!thumb) continue;
        const links = ['hires', 'full', 'original', 'contenturl', 'large'].map((key) => fields.get(key)?.href).filter(Boolean);
        if (links.length) records.set(assetKey(thumb), links);
      }
    }
    return records;
  }

  function linkedPage(img) {
    const parent = img.closest('a[href], [data-href], [data-url]');
    return viewerAddress(imageUrl(parent?.getAttribute('href') || parent?.getAttribute('data-href') ||
      parent?.getAttribute('data-url')));
  }

  const pictureControlSelector = 'a[href], button, [role="button"], input[type="button"], [data-image], [data-full], [data-photo], [onclick]';
  function isImageViewer(url) {
    return !!url && /^\/(?:show\/|view\/|[a-z0-9]{12}\/)[^?#]+\.(?:jpe?g|png|webp|avif|gif)(?:\.html)?$/i.test(url.pathname);
  }

  function viewerAddress(url) {
    if (!url || (url.origin === location.origin && url.pathname === location.pathname && url.search === location.search) ||
        (!isImageViewer(url) && /\.(?:jpe?g|png|webp|avif|gif|bmp|svg|pdf|zip|exe|mp4|webm)$/i.test(url.pathname))) return '';
    url.hash = '';
    return url.href;
  }

  function previewKey({ img, urls, page }) {
    const source = isImageElement(img) ? imageUrl(img.currentSrc || img.getAttribute('src'))?.href : urls[0];
    return source || page ? JSON.stringify([source || '', page || '']) : '';
  }

  function savedCandidates(item) {
    const url = verifiedImages.get(previewKey(item));
    return url ? [url, ...item.urls.filter((candidate) => candidate !== url)] : item.urls;
  }

  function rememberCandidate(item, url) {
    const key = previewKey(item);
    if (!key || verifiedImages.get(key) === url) return false;
    verifiedImages.delete(key);
    verifiedImages.set(key, url);
    if (verifiedImages.size > 96) verifiedImages.delete(verifiedImages.keys().next().value);
    return true;
  }

  function pictureControl(element) {
    if (!element) return null;
    const label = (element.textContent.trim() || element.getAttribute('aria-label') || element.value || '').trim();
    if (!/^(?:(?:pics?|photos?|images?)\s*\d+|(?:view|show|open)\s+(?:full\s+)?(?:image|photo|picture))$/i.test(label)) return null;
    const urls = [];
    let page = '';
    const addresses = ['data-full', 'data-image', 'data-src', 'data-photo', 'href', 'data-href', 'data-url']
      .map((name) => element.getAttribute(name));
    const inlineUrl = element.getAttribute('onclick')?.match(/['"]((?:https?:\/\/|\/)[^'"\s]+)['"]/i)?.[1];
    if (inlineUrl) addresses.push(inlineUrl);
    for (const address of addresses) {
      const url = imageUrl(address);
      if (!url) continue;
      if (isImageViewer(url)) {
        page ||= url.href;
      } else if (/\.(?:jpe?g|png|webp|avif|gif|bmp)$/i.test(url.pathname)) {
        urls.push(largerUrl(url) || url.href, url.href);
      } else page ||= viewerAddress(url);
    }
    const fragment = element.getAttribute('data-target') || element.getAttribute('data-bs-target') ||
      element.getAttribute('href');
    if (/^#[\w-]+$/.test(fragment || '')) {
      const panel = document.getElementById(fragment.slice(1));
      for (const image of panel?.querySelectorAll('img') || []) {
        const file = imageUrl(image.getAttribute('data-full') || image.getAttribute('data-src') || image.getAttribute('src'));
        if (file) urls.push(largerUrl(file) || file.href);
      }
    }
    if (!urls.length && !page) return null;
    return { img: element, urls: [...new Set(urls)], page };
  }

  function structuredImages(doc, base) {
    const urls = [];
    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      let value;
      try {
        value = JSON.parse(script.textContent);
      } catch {
        continue;
      }
      const items = Array.isArray(value) ? value : value?.['@graph'] || [value];
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        const candidates = [item, item?.mainEntity, item?.primaryImageOfPage];
        for (const candidate of candidates) {
          if (![candidate?.['@type']].flat().some((type) => /(?:^|\/)ImageObject$/i.test(type || ''))) continue;
          const url = imageUrl(candidate.contentUrl || candidate.url, base);
          if (url) urls.push(url.href);
        }
      }
    }
    return urls;
  }

  async function readLinkedImages(url, img, signal) {
    let loaded = linkedPages.get(url);
    if (!loaded) {
      const target = imageUrl(url);
      if (!target || signal.aborted) return [];
      let response;
      if (target.origin === location.origin) {
        const result = await fetch(url, { credentials: 'omit', signal });
        if (!result.ok) return [];
        const type = result.headers.get('content-type') || '';
        response = { address: result.url || url, type, html: /text\/html/i.test(type) ? await result.text() : '' };
      } else {
        if (typeof GM_xmlhttpRequest !== 'function') return [];
        response = await new Promise((resolve) => {
          let request;
          const complete = (value) => {
            signal.removeEventListener('abort', abort);
            resolve(value);
          };
          const abort = () => {
            request?.abort?.();
            complete(null);
          };
          signal.addEventListener('abort', abort, { once: true });
          request = GM_xmlhttpRequest({
            method: 'GET', url, anonymous: true, timeout: 4000,
            onload: (result) => complete(result.status === 200 ? {
              address: result.finalUrl || url,
              type: result.responseHeaders?.match(/^content-type:\s*([^\r\n]+)/im)?.[1] || '',
              html: result.responseText,
            } : null),
            onerror: () => complete(null), onabort: () => complete(null), ontimeout: () => complete(null),
          });
        });
      }
      const base = imageUrl(response?.address)?.href;
      if (!base) return [];
      if (/^image\/(?:jpeg|png|webp|avif|gif|bmp)\b/i.test(response.type)) return [base];
      if (!/text\/html/i.test(response.type) || !response.html) return [];
      loaded = { doc: new DOMParser().parseFromString(response.html, 'text/html'), base };
      if (linkedPages.size >= 12) linkedPages.delete(linkedPages.keys().next().value);
      linkedPages.set(url, loaded);
    }
    const { doc, base } = loaded;
    const thumb = isImageElement(img) ? imageUrl(img.currentSrc || img.getAttribute('src')) : null;
    const records = readImageRecords(doc, base);
    const matched = thumb && records.get(assetKey(thumb));
    const images = [...doc.querySelectorAll('img#imageid, img#image, img.image-img, img.image-center, img.pic, img.image.img-fluid, [data-toggle="full"] img, main figure img:only-child')]
      .map((element) => imageUrl(element.getAttribute('data-full') || element.getAttribute('data-src') || element.getAttribute('src'), base)?.href).filter(Boolean);
    const meta = [...doc.querySelectorAll('meta[property="og:image"], meta[property="og:image:secure_url"], meta[name="og:image"], meta[name="twitter:image"], link[rel="image_src"], meta[itemprop="contentUrl"], link[itemprop="contentUrl"]')]
      .map((element) => imageUrl(element.content || element.getAttribute('href'), base)).filter(Boolean);
    const candidateUrls = [...(matched || []), ...structuredImages(doc, base), ...images, ...meta.flatMap((image) => {
      const larger = largerUrl(image);
      return larger ? [larger] : [image.href];
    })];
    return [...new Set(candidateUrls)];
  }

  function isLargerImage(img, source, image, url) {
    if (!isImageElement(img)) return image.naturalWidth >= 32 && image.naturalHeight >= 32;
    const candidate = imageUrl(url);
    const canonical = source && candidate?.href === largerUrl(source) && /\._V1_\.jpg$/i.test(candidate.pathname);
    return image.naturalWidth > 0 && (canonical ||
      image.naturalWidth * image.naturalHeight > (img.naturalWidth || img.width) * (img.naturalHeight || img.height));
  }

  function probeImage(url, thumbnail, source, signal) {
    if (signal.aborted) return Promise.resolve(false);
    return new Promise((resolve) => {
      const image = new Image();
      let retried = false;
      function finish(valid) {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        image.onload = null;
        image.onerror = null;
        if (!valid) image.removeAttribute('src');
        resolve(valid);
      }
      const stop = () => finish(false);
      const timer = setTimeout(stop, 6000);
      signal.addEventListener('abort', stop, { once: true });
      image.onload = () => finish(isLargerImage(thumbnail, source, image, url));
      image.onerror = () => {
        if (retried || imageUrl(url)?.origin === location.origin) {
          stop();
          return;
        }
        retried = true;
        image.referrerPolicy = 'no-referrer';
        image.removeAttribute('src');
        image.src = url;
      };
      image.src = url;
    });
  }

  function preferLinkedPage(source, urls) {
    return !urls.length || (source && urls[0] === largerUrl(source) &&
      /\._(?:AC|SX|SY|SL|SS|SR|UL|UX|UY|CR|QL|FM)/i.test(source.pathname));
  }

  async function verifyThumbnail(item, signal) {
    const { img, page } = item;
    const urls = savedCandidates(item);
    const source = imageUrl(img.currentSrc || img.getAttribute('src'));
    async function check(candidates) {
      for (const url of candidates.slice(0, 2)) {
        if (url !== source?.href && await probeImage(url, img, source, signal)) {
          rememberCandidate(item, url);
          return true;
        }
      }
      return false;
    }
    async function checkPage() {
      if (!page || signal.aborted) return false;
      try {
        return await check(await withDeadline(signal, 4000, (pageSignal) => readLinkedImages(page, img, pageSignal)));
      } catch {
        return false;
      }
    }
    return preferLinkedPage(source, urls)
      ? await checkPage() || await check(urls)
      : await check(urls) || await checkPage();
  }

  function imageCandidates(img) {
    const sources = [img.currentSrc, img.getAttribute('src'), img.getAttribute('data-src'),
      img.getAttribute('data-lazy-src'), img.getAttribute('data-url')]
      .map((raw) => imageUrl(raw)).filter(Boolean);
    const primary = sources[0];
    if (primary && /nopicture|no-poster|placeholder|sprite/i.test(primary.pathname)) return [];

    const explicit = ['data-original', 'data-full', 'data-full-src', 'data-zoom-image', 'data-large',
      'data-hires', 'data-old-hires', 'data-a-hires', 'data-zoom-hires', 'data-hires-replacement']
      .map((name) => imageUrl(img.getAttribute(name)));
    const link = imageUrl(img.closest('a[href]')?.href);
    if (link && !isImageViewer(link) && /\.(?:jpe?g|png|webp|avif|gif|bmp)$/i.test(link.pathname)) explicit.unshift(link);

    if (!imageRecords || recordsPage !== location.href) {
      imageRecords = readImageRecords(document, document.baseURI);
      recordsPage = location.href;
    }
    const candidates = [...explicit.filter(Boolean).map((url) => url.href),
      ...sources.flatMap((url) => imageRecords.get(assetKey(url)) || []), ...sources.map(largerUrl),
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

    return [...new Set(candidates.filter((url) => url && url !== primary?.href))];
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
    clearTimeout(preview?.loadTimer);
    if (preview?.frame) cancelAnimationFrame(preview.frame);
    preview?.controller.abort();
    preview?.host.remove();
    preview = undefined;
  }

  async function show(item) {
    const { img, page } = item;
    let urls = savedCandidates(item);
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
    const source = imageUrl(img.currentSrc || img.getAttribute('src'));
    const controller = new AbortController();
    preview = { host, image, scale: 1, controller };
    let checkedPage = false;
    let retried = false;
    let rejectedSize = false;
    function loadCurrent(withoutReferrer = false) {
      retried = withoutReferrer;
      image.referrerPolicy = withoutReferrer ? 'no-referrer' : '';
      image.src = urls[index];
      preview.loadTimer = setTimeout(tryNext, 9000);
    }
    function showFailure() {
      close();
      showScanHint(rejectedSize ? 'Only thumbnail-size images were available.' :
        urls.length ? 'The larger image could not be loaded.' : 'No full-size image link found.');
    }
    async function linkedCandidates() {
      if (!page || checkedPage) return [];
      checkedPage = true;
      try {
        const linked = await withDeadline(controller.signal, 5000, (signal) => readLinkedImages(page, img, signal));
        return linked.filter((url) => url !== source?.href);
      } catch {
        return [];
      }
    }
    async function tryNext() {
      if (preview?.image !== image) return;
      clearTimeout(preview.loadTimer);
      image.removeAttribute('src');
      image.style.display = 'none';
      index += 1;
      if (index >= urls.length) {
        const linked = await linkedCandidates();
        if (preview?.image !== image) return;
        urls.push(...linked.filter((url) => !urls.includes(url)));
      }
      if (index < urls.length) loadCurrent();
      else showFailure();
    }
    function hasLargerImage() {
      return isLargerImage(img, source, image, urls[index]);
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
      clearTimeout(preview.loadTimer);
      if (!hasLargerImage()) {
        rejectedSize = true;
        tryNext();
        return;
      }
      cancelAnimationFrame(preview.frame);
      loading.remove();
      revealImage();
      if (rememberCandidate(item, urls[index])) GM_setValue(mappingStorageKey, [...verifiedImages]);
    });
    image.addEventListener('error', () => {
      if (preview?.image !== image) return;
      if (!retried && imageUrl(urls[index])?.origin !== location.origin) {
        clearTimeout(preview.loadTimer);
        image.removeAttribute('src');
        loadCurrent(true);
      } else {
        tryNext();
      }
    });
    image.addEventListener('wheel', (event) => {
      if (preview?.image !== image || !image.naturalWidth) return;
      event.preventDefault();
      const fit = Math.min(innerWidth / image.naturalWidth, innerHeight / image.naturalHeight, 1);
      preview.scale = Math.min(4, Math.max(fit, preview.scale * (event.deltaY < 0 ? 1.15 : 1 / 1.15)));
      position();
    }, { passive: false });

    shadow.append(image, loading);
    document.body.append(host);
    try {
      host.showPopover();
    } catch {
      host.removeAttribute('popover');
    }
    if (page && !verifiedImages.has(previewKey(item)) && preferLinkedPage(source, urls)) {
      urls = [...new Set([...await linkedCandidates(), ...urls])];
    }
    if (preview?.image !== image) return;
    if (!urls.length) {
      showFailure();
      return;
    }
    loadCurrent();
    preview.frame = requestAnimationFrame(showWhileLoading);
  }

  document.addEventListener('pointermove', (event) => {
    if (!enabled || settingsHost || event.pointerType !== 'mouse') return;
    x = event.clientX;
    y = event.clientY;
    if (preview) {
      position();
      return;
    }
    const elements = Array.from(document.elementsFromPoint(x, y));
    const control = pictureControl(elements[0]?.closest(pictureControlSelector));
    const img = control?.img || elements.find((element) =>
      isImageElement(element) && isThumbnail(element));
    if (img === target) return;
    clearTimeout(timer);
    target = img;
    if (!img) return;
    timer = setTimeout(() => {
      if (!img.isConnected || !Array.from(document.elementsFromPoint(x, y)).some((element) => img.contains(element))) return;
      const urls = control ? control.urls : imageCandidates(img);
      const page = control ? control.page : linkedPage(img);
      if (urls.length || page) show({ img, urls, page });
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
