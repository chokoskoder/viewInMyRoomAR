// AR viewer: ar.html?id=<slug>
(() => {
  // Where "Back to the shop" goes when the visitor didn't arrive from the shop.
  const SHOP_URL = 'https://example.com/';

  // Analytics hook (stub). Wire this to GA / Plausible / Wix events later.
  function track(event, data = {}) {
    if (window.dataLayer) window.dataLayer.push({ event: `ar_${event}`, ...data });
  }

  const $ = (id) => document.getElementById(id);
  const page = $('page');
  const viewer = $('viewer');
  const ua = navigator.userAgent;

  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isMobile = isIOS || isAndroid || /Mobi/i.test(ua);
  const inAppBrowser =
    /Instagram/i.test(ua) ? 'Instagram'
    : /FBAN|FBAV|FB_IAB|FBIOS|FB4A|Messenger/i.test(ua) ? 'Facebook'
    : /WhatsApp/i.test(ua) ? 'WhatsApp'
    : /musical_ly|TikTok|BytedanceWebview/i.test(ua) ? 'TikTok'
    : /Snapchat/i.test(ua) ? 'Snapchat'
    : /\bLine\//i.test(ua) ? 'LINE'
    : null;

  const show = (id) => { $(id).hidden = false; };
  const setState = (state) => { page.dataset.state = state; };

  let toastTimer;
  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('visible'), 2500);
  }

  async function copyLink() {
    const url = location.href;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Older in-app webviews block the Clipboard API.
      const input = document.createElement('input');
      input.value = url;
      document.body.append(input);
      input.select();
      document.execCommand('copy');
      input.remove();
    }
    toast('Link copied. Paste it into your browser.');
    track('copy_link', { inAppBrowser });
  }

  function formatSize({ widthIn, heightIn }) {
    const cm = (inches) => +(inches * 2.54).toFixed(1);
    return `${widthIn} × ${heightIn} in · ${cm(widthIn)} × ${cm(heightIn)} cm`;
  }

  function showError(message) {
    setState('error');
    document.title = 'Painting not found';
    $('title').textContent = 'Painting not found';
    $('error-message').textContent = message;
    viewer.hidden = true;
    show('error-panel');
    track('error', { message });
  }

  function showInAppNotice() {
    $('browser-name').textContent = isIOS ? 'Safari' : isAndroid ? 'Chrome' : 'your browser';
    if (isAndroid) {
      // Android can hand the page straight to Chrome with an intent URL.
      const link = $('open-chrome');
      link.href = `intent://${location.host}${location.pathname}${location.search}#Intent;scheme=https;package=com.android.chrome;end`;
      link.hidden = false;
    }
    if (isIOS) $('in-app-steps').textContent = 'Or tap ••• (or the compass icon) and choose “Open in Safari”.';
    show('in-app-panel');
    $('copy-link').addEventListener('click', copyLink);
  }

  function showDesktopPanel() {
    if (window.qrcode) {
      const qr = window.qrcode(0, 'M');
      qr.addData(location.href);
      qr.make();
      $('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    } else {
      $('qr').hidden = true;
    }
    show('desktop-panel');
    $('copy-link-desktop').addEventListener('click', copyLink);
  }

  async function showArPanel() {
    // canActivateAR is only reliable once the model has loaded.
    if (!viewer.loaded) await new Promise((resolve) => viewer.addEventListener('load', resolve, { once: true }));
    if (!viewer.canActivateAR) {
      show('no-ar-panel');
      track('no_ar_support');
      return;
    }
    show('ar-panel');
    $('ar-button').addEventListener('click', () => {
      $('ar-error').hidden = true;
      track('ar_tap');
      viewer.activateAR();
    });
    viewer.addEventListener('ar-status', (e) => {
      track('ar_status', { status: e.detail.status });
      if (e.detail.status === 'failed') $('ar-error').hidden = false;
    });
    viewer.addEventListener('quick-look-button-tapped', () => track('quick_look_tapped'));
  }

  async function init() {
    for (const a of document.querySelectorAll('.shop-link')) {
      a.href = document.referrer && new URL(document.referrer).host !== location.host ? document.referrer : SHOP_URL;
    }

    const id = new URLSearchParams(location.search).get('id');
    if (!id) return showError("This link is missing the painting's id.");

    let painting;
    try {
      const res = await fetch('catalogue.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(res.statusText);
      painting = (await res.json()).paintings[id];
    } catch {
      return showError("We couldn't load the painting right now. Please try again in a moment.");
    }
    if (!painting) return showError("We couldn't find that painting. It may have been sold or renamed.");

    // Setting properties before the element upgrades would shadow model-viewer's setters.
    await customElements.whenDefined('model-viewer');

    const byline = painting.artist ? `${painting.title} by ${painting.artist}` : painting.title;
    document.title = `${byline} · View on your wall`;
    $('title').textContent = painting.title;
    if (painting.artist) {
      $('artist').textContent = painting.artist;
      $('artist').hidden = false;
    }
    $('size').textContent = formatSize(painting);
    viewer.alt = `${byline}, ${formatSize(painting)}`;
    viewer.poster = painting.poster;
    viewer.iosSrc = painting.usdz;
    viewer.src = painting.glb;
    setState('ready');
    track('view', { id, inAppBrowser, isMobile });

    if (inAppBrowser) showInAppNotice();
    else if (!isMobile) showDesktopPanel();
    else showArPanel();
  }

  init();
})();
