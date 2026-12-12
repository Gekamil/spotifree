// Only the CDNs the app takes covers and photos from: an open proxy would let anyone
// route requests through this server.
const ALLOWED_HOSTS = [
  'scdn.co',
  'spotifycdn.com',
  'dzcdn.net',
  'api.deezer.com', // .../image URLs redirect to dzcdn.net
  'mzstatic.com',
  'ytimg.com',
  'sndcdn.com',
  'ggpht.com',
  'images.unsplash.com',
  'images.genius.com',
];

export function isAllowedImageUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  if (url.port || url.username || url.password) return false;
  const host = url.hostname;
  // Not all of googleusercontent.com: other subdomains serve arbitrary user pages
  if (/^(lh|yt)\d\.googleusercontent\.com$/.test(host)) return true;
  return ALLOWED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Fetches an image, checking every redirect too. Returns { status, contentType, body }. */
export async function fetchProxiedImage(raw) {
  let target = raw;
  for (let hop = 0; hop < 4; hop++) {
    if (!isAllowedImageUrl(target)) return { status: 403 };
    const upstream = await fetch(target, {
      redirect: 'manual',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
      },
    });
    const location = upstream.headers.get('location');
    if (upstream.status >= 300 && upstream.status < 400 && location) {
      target = new URL(location, target).href;
      continue;
    }
    if (!upstream.ok) return { status: upstream.status };
    const contentType = upstream.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) return { status: 415 };
    return { status: 200, contentType, body: Buffer.from(await upstream.arrayBuffer()) };
  }
  return { status: 502 };
}
