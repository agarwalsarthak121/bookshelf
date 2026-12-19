// Reads price, stock, title and image from a product page.
// Amazon has its own parser; other shops fall back to the standard product tags many sites include.

const UA = 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function decode(s = '') {
  return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n))).replace(/\s+/g, ' ').trim();
}
const money = s => { const n = parseFloat(String(s).replace(/[^\d.]/g, '')); return Number.isFinite(n) && n > 0 ? Math.round(n) : null; };

export function asinOf(url) {
  const m = url.match(/(?:\/dp\/|\/gp\/product\/|\/gp\/aw\/d\/|\/exec\/obidos\/asin\/|[?&]asin=)([A-Z0-9]{10})/i);
  return m ? m[1].toUpperCase() : null;
}

// A stable key and a clean link for any product URL.
export function normalize(rawUrl) {
  let u;
  try { u = new URL(rawUrl.trim()); } catch { throw new Error('That does not look like a link'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) links work');
  const host = u.hostname.replace(/^www\.|^m\./, '');
  if (/^amazon\./.test(host)) {
    const asin = asinOf(u.pathname + u.search);
    if (!asin) throw new Error('Could not find the product code in that Amazon link');
    return { key: `${host}/${asin}`, url: `https://www.${host}/dp/${asin}`, store: 'Amazon', asin };
  }
  u.hash = '';
  for (const p of [...u.searchParams.keys()]) if (/^(utm_|ref|tag|fbclid|gclid|affid)/i.test(p)) u.searchParams.delete(p);
  return { key: `${host}${u.pathname}${u.search}`.replace(/\/$/, ''), url: u.toString(), store: storeName(host) };
}

export function isShortLink(url) { return /^(https?:\/\/)?(amzn\.(in|to|eu|asia)|a\.co)\//i.test(url.trim()); }

function storeName(host) {
  const known = { 'flipkart.com': 'Flipkart', 'bookswagon.com': 'Bookswagon', 'crossword.in': 'Crossword', 'meesho.com': 'Meesho', 'comicsense.in': 'ComicSense' };
  const parts = host.replace(/:\d+$/, '').split('.');
  const name = parts.length > 1 ? parts[parts.length - 2] : parts[0];
  return known[host] || name.replace(/^./, c => c.toUpperCase());
}

export class BlockedError extends Error {}

export async function fetchPage(url) {
  const res = await fetch(url, {
    redirect: 'follow', signal: AbortSignal.timeout(20000),
    headers: {
      'User-Agent': UA, 'Accept-Language': 'en-IN,en;q=0.9',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Cache-Control': 'no-cache',
    },
  });
  const html = await res.text();
  if (res.status === 503 || /validateCaptcha|Type the characters you see|api-services-support@amazon/i.test(html)) {
    throw new BlockedError('Amazon asked for a captcha. Will try again next round.');
  }
  if (!res.ok) throw new Error(`The shop returned ${res.status}`);
  return { html, finalUrl: res.url };
}

function section(html, id, len = 6000) {
  const i = html.indexOf(`id="${id}"`);
  return i < 0 ? '' : html.slice(i, i + len);
}

export function parseAmazon(html) {
  const title = decode((html.match(/id="productTitle"[^>]*>([\s\S]*?)<\/span>/) || [])[1] || '');

  let price = null;
  const form = html.match(/name="items\[0\.base\]\[customerVisiblePrice\]\[amount\]"\s+value="([\d.]+)"/);
  if (form) price = money(form[1]);
  if (!price) {
    for (const id of ['corePriceDisplay_desktop_feature_div', 'corePrice_feature_div', 'corePriceDisplay_mobile_feature_div', 'apex_desktop', 'apex_offerDisplay_desktop', 'buybox']) {
      const sec = section(html, id);
      const m = sec.match(/class="a-price[^"]*priceToPay[^"]*"[\s\S]*?a-offscreen">\s*₹?\s*([\d,]+(?:\.\d+)?)/) || sec.match(/a-offscreen">\s*₹\s*([\d,]+(?:\.\d+)?)/);
      if (m) { price = money(m[1]); break; }
    }
  }
  if (!price) {
    const m = html.match(/id="(?:price|priceblock_ourprice|priceblock_dealprice|newBuyBoxPrice|kindle-price)"[^>]*>\s*₹?\s*([\d,]+(?:\.\d+)?)/)
      || html.match(/"priceAmount"\s*:\s*([\d.]+)/);
    if (m) price = money(m[1]);
  }

  let mrp = null;
  const mrpM = html.match(/M\.R\.P\.?:?[\s\S]{0,400}?a-offscreen">\s*₹\s*([\d,]+(?:\.\d+)?)/) || html.match(/data-a-strike="true"[\s\S]{0,200}?a-offscreen">\s*₹\s*([\d,]+(?:\.\d+)?)/)
    || html.match(/id="listPrice"[^>]*>\s*₹?\s*([\d,.]+)/);
  if (mrpM) mrp = money(mrpM[1]);
  if (mrp && price && mrp <= price) mrp = null;

  const avail = decode(section(html, 'availability', 1500).replace(/^[^>]*>/, '').replace(/<[^>]+>/g, ' ')).toLowerCase();
  const unavailable = /currently unavailable|out of stock|unavailable/.test(avail);
  const inStock = price ? !unavailable : false;

  const image = (html.match(/data-old-hires="(https:[^"]+)"/) || html.match(/"hiRes":"(https:[^"]+)"/) || html.match(/"large":"(https:[^"]+)"/)
    || html.match(/id="(?:imgBlkFront|ebooksImgBlkFront|landingImage)"[^>]*src="(https:[^"]+)"/) || [])[1] || '';

  const byline = section(html, 'bylineInfo', 4000).split(/<\/div>/)[0];
  const creators = [...byline.matchAll(/<a[^>]*>([^<]{2,80})<\/a>/g)].map(m => decode(m[1]))
    .filter(n => !/visit|amazon|page|search|learn|follow|about/i.test(n));
  const format = decode((html.match(/id="productSubtitle"[^>]*>([\s\S]*?)<\/span>/) || [])[1] || '').split(/[–-]/)[0].trim();

  return { title, price, mrp, inStock, image, creators: [...new Set(creators)].slice(0, 4).join(', '), format, availability: avail.slice(0, 80) };
}

// JSON-LD, microdata or Open Graph price tags, which many shops include.
export function parseGeneric(html) {
  let price = null; let title = ''; let image = ''; let inStock = true;
  for (const block of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      const data = JSON.parse(block[1]);
      const nodes = [data, ...(Array.isArray(data) ? data : []), ...(data['@graph'] || [])].flat();
      const product = nodes.find(n => n && /Product|Book/.test([].concat(n['@type']).join(' ')));
      if (product) {
        title = product.name || title;
        image = [].concat(product.image || [])[0] || image;
        const offer = [].concat(product.offers || [])[0] || {};
        price = money(offer.price ?? offer.lowPrice) || price;
        if (offer.availability) inStock = /InStock|PreOrder/i.test(offer.availability);
        if (price) break;
      }
    } catch { /* not valid JSON */ }
  }
  if (!price) {
    const m = html.match(/(?:itemprop="price"|property="(?:product|og):price:amount")[^>]*content="([\d.,]+)"/) || html.match(/content="([\d.,]+)"[^>]*(?:itemprop="price"|property="(?:product|og):price:amount")/);
    if (m) price = money(m[1]);
  }
  title = decode(title || (html.match(/property="og:title"[^>]*content="([^"]+)"/) || html.match(/<title>([^<]+)<\/title>/) || [])[1] || '');
  image = image || (html.match(/property="og:image"[^>]*content="([^"]+)"/) || [])[1] || '';
  return { title, price, mrp: null, inStock: price ? inStock : false, image, creators: '', format: '' };
}

export async function readProduct(rawUrl) {
  let url = rawUrl.trim();
  if (!/^https?:\/\//.test(url)) url = `https://${url}`;
  let info;
  if (isShortLink(url)) {
    const { html, finalUrl } = await fetchPage(url);
    info = normalize(finalUrl);
    return { ...info, ...(info.store === 'Amazon' ? parseAmazon(html) : parseGeneric(html)) };
  }
  info = normalize(url);
  const { html } = await fetchPage(info.url);
  return { ...info, ...(info.store === 'Amazon' ? parseAmazon(html) : parseGeneric(html)) };
}
