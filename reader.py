#!/usr/bin/env python3
"""News reader (ported from the Tigua dashboard): python reader.py <url>

Run by server.py for the News reader. Opens the news link
(Google News links are turned into the publisher's own link first), keeps the
article text and pictures, and prints one JSON object:
  {"ok": true, "url", "site", "byline", "image", "blocks": [{"t": "p"|"h3"|"li"|"blockquote"|"img", "x"|"s"}]}
or {"ok": false, "url", "site", "why"}.
Only standard library, only public web addresses.
"""
import gzip, hashlib, html, ipaddress, json, os, re, signal, socket, sys, time, urllib.parse, urllib.request, zlib
from html.parser import HTMLParser

UA = 'Mozilla/5.0 (Linux; Android 14; SM-X210) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
MAX = 3_000_000
# the tablet stops waiting after 6 s; give up here soon after so nothing hangs in Home Assistant
# "render:<url>" asks the hidden News page renderer app (headless Chromium) for the page instead; it gets longer
RENDER = len(sys.argv) > 1 and sys.argv[1].strip().startswith('render:')
DEADLINE = time.time() + (13 if RENDER else 9)
RENDERER = 'http://local-news-renderer:8099/render'
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data', 'reader-cache')


def left():
    t = DEADLINE - time.time()
    if t <= 0.3:
        raise TimeoutError('The site took too long to answer.')
    return min(6, t)


def public(url):
    u = urllib.parse.urlparse(url)
    if u.scheme not in ('http', 'https') or not u.hostname:
        return False
    try:
        for fam, _, _, _, sa in socket.getaddrinfo(u.hostname, None):
            ip = ipaddress.ip_address(sa[0])
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                return False
    except Exception:
        return False
    return True


class Guard(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not public(newurl):
            raise ValueError('redirect to a private address')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


OPENER = urllib.request.build_opener(Guard)


def get(url, data=None, extra=None):
    if not public(url):
        raise ValueError('not a public web address')
    h = {'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', 'Accept-Encoding': 'gzip, deflate'}
    h.update(extra or {})
    r = OPENER.open(urllib.request.Request(url, data=data, headers=h), timeout=left())
    b = r.read(MAX)
    enc = r.headers.get('Content-Encoding', '')
    if enc == 'gzip':
        b = gzip.decompress(b)
    elif enc == 'deflate':
        b = zlib.decompress(b)
    cs = r.headers.get_content_charset() or 'utf-8'
    return r.geturl(), b.decode(cs, 'replace')


def google(url):
    """news.google.com/rss/articles/<id> -> publisher link."""
    m = re.search(r'/(?:rss/)?articles/([^?/]+)', url)
    if not m:
        return url
    gid = m.group(1)
    _, page = get('https://news.google.com/rss/articles/' + gid)
    sg = re.search(r'data-n-a-sg="([^"]+)"', page)
    ts = re.search(r'data-n-a-ts="([^"]+)"', page)
    if not (sg and ts):
        _, page = get('https://news.google.com/articles/' + gid)
        sg = re.search(r'data-n-a-sg="([^"]+)"', page)
        ts = re.search(r'data-n-a-ts="([^"]+)"', page)
    if not (sg and ts):
        raise ValueError('Google News did not give the story link')
    inner = ['garturlreq', [['X', 'X', ['X', 'X'], None, None, 1, 1, 'US:en', None, 1, None, None, None, None, None, 0, 1], 'X', 'X', 1, [1, 1, 1], 1, 1, None, 0, 0, None, 0], gid, int(ts.group(1)), sg.group(1)]
    req = [[['Fbv4je', json.dumps(inner), None, 'generic']]]
    body = urllib.parse.urlencode({'f.req': json.dumps(req)}).encode()
    _, out = get('https://news.google.com/_/DotsSplashUi/data/batchexecute', body, {'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'})
    arr = json.loads(out.split('\n\n', 1)[1])
    link = json.loads(arr[0][2])[1]
    if not link.startswith('http'):
        raise ValueError('Google News did not give the story link')
    return link


SKIP = {'script', 'style', 'noscript', 'svg', 'form', 'button', 'nav', 'footer', 'aside', 'iframe', 'select', 'template', 'figure-ad'}
BAD = re.compile(r'(^|[\s_-])(nav|menu|footer|share|social|related|recirc|newsletter|subscribe|promo|advert|ad-|ads|sidebar|comment|breadcrumb|byline-share|signup|paywall|modal|cookie|trending|most-?popular|outbrain|taboola|caption-credit|tags?)([\s_-]|$)', re.I)
BLOCK = {'p': 'p', 'h2': 'h3', 'h3': 'h3', 'li': 'li', 'blockquote': 'blockquote', 'figcaption': 'figcaption'}
VOID = {'img', 'br', 'hr', 'meta', 'link', 'input', 'source', 'wbr', 'area', 'base', 'col', 'embed', 'param', 'track'}


class Reader(HTMLParser):
    def __init__(self, base, strict=True):
        super().__init__(convert_charrefs=True)
        self.strict = strict
        self.base = base
        self.stack = []      # (tag, skipped, in_article)
        self.meta = {}
        self.ld = []
        self.title = ''
        self.blocks = []     # (in_article, block)
        self.cur = None
        self.buf = []
        self.in_ld = False
        self.in_title = False

    def skipped(self):
        return any(s for _, s, _ in self.stack)

    def in_article(self):
        return any(a for _, _, a in self.stack)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'meta':
            k = (a.get('property') or a.get('name') or '').lower()
            if k and a.get('content') and k not in self.meta:
                self.meta[k] = a['content']
            return
        if tag == 'script' and (a.get('type') or '').lower() == 'application/ld+json':
            self.in_ld = True
            self.buf_ld = []
        if tag == 'title':
            self.in_title = True
        if tag == 'img' and not self.skipped():
            s = a.get('data-src') or a.get('src') or ''
            if not s and a.get('srcset'):
                s = a['srcset'].split(',')[-1].strip().split(' ')[0]
            if s and not s.startswith('data:') and not re.search(r'(logo|icon|avatar|sprite|pixel|1x1|blank|spacer|tracking)', s, re.I):
                w = a.get('width') or ''
                if not (w.isdigit() and int(w) < 200):
                    self.blocks.append((self.in_article(), {'t': 'img', 's': urllib.parse.urljoin(self.base, s)}))
            return
        if tag in VOID:
            return
        cls = (a.get('class') or '') + ' ' + (a.get('id') or '') + ' ' + (a.get('role') or '')
        skip = (tag in SKIP if self.strict else tag in ('script', 'style', 'noscript', 'svg', 'template', 'select')) or (self.strict and bool(BAD.search(cls))) or a.get('aria-hidden') == 'true' or 'display:none' in (a.get('style') or '').replace(' ', '')
        art = tag in ('article', 'main') or 'articlebody' in cls.lower().replace('-', '').replace('_', '') or a.get('itemprop') == 'articleBody'
        self.stack.append((tag, skip, art))
        if tag in BLOCK and not self.skipped() and self.cur is None:
            self.cur = tag
            self.buf = []
        if tag == 'br' and self.cur:
            self.buf.append(' ')

    def handle_endtag(self, tag):
        if tag == 'script' and self.in_ld:
            self.in_ld = False
            self.ld.append(''.join(self.buf_ld))
        if tag == 'title':
            self.in_title = False
        if tag in VOID:
            return
        if self.cur == tag:
            x = re.sub(r'\s+', ' ', ''.join(self.buf)).strip()
            if x:
                self.blocks.append((self.in_article(), {'t': BLOCK[tag], 'x': x}))
            self.cur = None
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                break

    def handle_data(self, d):
        if self.in_ld:
            self.buf_ld.append(d)
        elif self.in_title:
            self.title += d
        elif self.cur and not self.skipped():
            self.buf.append(d)


def ld_find(o, keys):
    if isinstance(o, dict):
        for k in keys:
            if o.get(k):
                return o[k]
        for v in o.values():
            r = ld_find(v, keys)
            if r:
                return r
    elif isinstance(o, list):
        for v in o:
            r = ld_find(v, keys)
            if r:
                return r
    return None


JUNK = re.compile(r'^(advertisement|ad|share|subscribe.*|sign up.*|click here.*|read more.*|copyright.*|©.*|all rights reserved.*|related:?.*|watch:.*|follow us.*|download the .* app.*|this story .* continues below.*)$', re.I)


def parse(url, page, strict):
    p = Reader(url, strict)
    try:
        p.feed(page)
        p.close()
    except Exception:
        pass
    return p


def extract(url, page):
    p = parse(url, page, True)
    if sum(len(b.get('x', '')) for _, b in p.blocks if b['t'] == 'p') < 400:
        q = parse(url, page, False)
        q.blocks = [(a, b) for a, b in q.blocks if b['t'] == 'img' or len(b.get('x', '')) >= 60]
        p.blocks = q.blocks
    m = p.meta
    site = m.get('og:site_name') or urllib.parse.urlparse(url).hostname.replace('www.', '')
    image = m.get('og:image') or m.get('twitter:image') or ''
    byline = m.get('author') or ''
    lds = []
    for t in p.ld:
        try:
            lds.append(json.loads(t))
        except Exception:
            pass
    if not byline:
        a = ld_find(lds, ['author'])
        if isinstance(a, list):
            a = a[0] if a else None
        if isinstance(a, dict):
            a = a.get('name')
        if isinstance(a, str):
            byline = a
    art = [b for inart, b in p.blocks if inart]
    blocks = art if sum(len(b.get('x', '')) for b in art if b['t'] == 'p') > 400 else [b for _, b in p.blocks]
    out = []
    seen = set()
    for b in blocks:
        if b['t'] == 'img':
            if b['s'] in seen:
                continue
            seen.add(b['s'])
            out.append(b)
            continue
        x = html.unescape(b['x'])
        if JUNK.match(x) or (b['t'] in ('p', 'li') and len(x) < 25 and not re.search(r'[.!?"”]$', x)):
            continue
        if x in seen:
            continue
        seen.add(x)
        out.append({'t': b['t'], 'x': x})
    # trim leading/trailing pictures that are not near text, and list items before the first paragraph
    while out and out[0]['t'] in ('li', 'figcaption'):
        out.pop(0)
    text = sum(len(b.get('x', '')) for b in out if b['t'] == 'p')
    if text < 400:
        body = ld_find(lds, ['articleBody'])
        if isinstance(body, str) and len(body) > 400:
            out = [{'t': 'p', 'x': s.strip()} for s in re.split(r'\n+|(?<=[.!?])\s{2,}', html.unescape(body)) if s.strip()]
            text = len(body)
    if image:
        image = urllib.parse.urljoin(url, image)
    desc = html.unescape(m.get('og:description') or m.get('description') or m.get('twitter:description') or '').strip()[:600]
    return {'site': html.unescape(site), 'byline': html.unescape(byline), 'image': image, 'desc': desc, 'blocks': out[:160], 'chars': text}


def cache_get(key):
    try:
        f = os.path.join(CACHE, key + '.json')
        if time.time() - os.path.getmtime(f) < 86400:
            with open(f, encoding='utf8') as fh:
                return json.load(fh)
    except Exception:
        pass
    return None


def cache_put(key, res):
    try:
        os.makedirs(CACHE, exist_ok=True)
        now = time.time()
        for n in os.listdir(CACHE):
            fp = os.path.join(CACHE, n)
            if now - os.path.getmtime(fp) > 86400:
                os.remove(fp)
        with open(os.path.join(CACHE, key + '.json'), 'w', encoding='utf8') as fh:
            json.dump(res, fh)
    except Exception:
        pass


def rendered(url):
    """Ask the News page renderer app for the finished page (JavaScript run, like a real browser)."""
    t = left_total() - 0.5
    if t < 3:
        raise TimeoutError('The site took too long to answer.')
    body = json.dumps({'url': url, 'timeout': min(10, t - 1)}).encode()
    req = urllib.request.Request(RENDERER, data=body, headers={'Content-Type': 'application/json'})
    try:
        r = urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=t)
        o = json.loads(r.read())
    except urllib.error.HTTPError as e:
        o = json.loads(e.read() or b'{}')
        if o.get('why') == 'timeout':
            raise TimeoutError('The site took too long to answer.')
        raise ValueError('The full-page reader could not open the story (%s).' % (o.get('why') or e.code))
    except urllib.error.URLError as e:
        if 'timed out' in str(e):
            raise TimeoutError('The site took too long to answer.')
        raise ValueError('The full-page reader is not running.')
    return o.get('url') or url, o.get('html') or ''


def left_total():
    return DEADLINE - time.time()


def main():
    arg = (sys.argv[1] if len(sys.argv) > 1 else '').strip()
    url = arg[7:] if RENDER else arg
    key = hashlib.md5(((('render:' if RENDER else '') + url)).encode()).hexdigest()
    hit = cache_get(key)
    if hit:
        hit['cached'] = True
        sys.stdout.write(json.dumps(hit))
        return
    res = {'ok': False, 'url': url, 'mode': 'render' if RENDER else 'fast'}
    try:
        if 'news.google.com' in url:
            url = google(url)
            res['url'] = url
        final, page = rendered(url) if RENDER else get(url)
        res['url'] = final
        a = extract(final, page)
        res.update(a)
        if a['chars'] < 400:
            res['why'] = 'The page has no article text.' if RENDER else 'The site only shares its headline and picture with other apps.'
            res['kind'] = 'blocked'
        else:
            res['ok'] = True
    except urllib.error.HTTPError as e:
        res['why'] = 'The site turned the reader away (%s).' % e.code
        res['kind'] = 'blocked' if e.code in (401, 402, 403, 451) else 'error'
    except (TimeoutError, socket.timeout) as e:
        res['why'] = 'The site took too long to answer.'
        res['kind'] = 'timeout'
    except Exception as e:
        slow = 'timed out' in str(e)
        res['why'] = 'The site took too long to answer.' if slow else (str(e)[:200] or 'The site could not be reached.')
        res['kind'] = 'timeout' if slow else 'error'
    res.setdefault('site', urllib.parse.urlparse(res['url']).hostname or '')
    # the quick fetch got too little: the dashboard can ask again with "render:" (full page in a headless browser)
    if not RENDER and not res['ok'] and res.get('kind') in ('blocked', 'error'):
        res['render'] = True
    if res['ok'] or res.get('kind') == 'blocked':
        cache_put(key, res)
    sys.stdout.write(json.dumps(res))


def hard_stop(*_):
    sys.stdout.write(json.dumps({'ok': False, 'url': sys.argv[1] if len(sys.argv) > 1 else '', 'site': '', 'why': 'The site took too long to answer.', 'kind': 'timeout'}))
    sys.stdout.flush()
    sys.exit(0)


if hasattr(signal, 'SIGALRM'):
    signal.signal(signal.SIGALRM, hard_stop)
    signal.alarm(14 if RENDER else 12)
if __name__ == '__main__':
    main()
