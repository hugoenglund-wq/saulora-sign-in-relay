# Saulora sign-in relay

A static page, meant to be served at `https://my.saulora.com/`. It has no server side and keeps nothing anywhere but in the
visitor's own browser.

## What it is for

A person signs their own Saulora (a box at home) in to a maker's service: their car's, their heat pump's. The maker sends
the browser back to one registered address after the person approved. A home's Saulora is often on a private address
(`http://192.168.1.20:8080/...`), which a maker will not register and which is different for every home. So every home
registers the same address at every maker:

    https://my.saulora.com/signed-in

and this page passes the browser on to the person's own Saulora.

1. The card in the person's Saulora opens
   `https://my.saulora.com/start#h=<the home's return address>&m=<the maker's host>&s=<state>&l=<language>`. What follows `#`
   never leaves the browser. Every time, the page shows the maker's name and the home's address and asks; nothing happens
   without a tap, also for a home this browser has seen before (an address on a private network is not an identity). After
   the tap it remembers, in this browser only, that this sign-in belongs to that home and that maker, and sends the browser to
   the home, which sends it on to the maker's own sign-in page.
2. The maker sends the browser to `https://my.saulora.com/signed-in?code=...&state=...`. The page finds the home this
   sign-in was started from, within the last two hours, and sends the browser there with `code`, `state`, `error` and `iss`,
   nothing else.
3. A sign-in this browser did not start is passed on to nobody, and neither is an answer from a maker that names itself
   (`iss`) as another than the one the sign-in was started for. The page shows the address with a Copy button, to paste into
   the card in Saulora by hand; the home checks it.

The code the maker gives is of no use by itself: the home's Saulora made the sign-in with a secret (PKCE) that never
leaves the home, and takes a code only for a state it made itself.

## What it never does

- It asks no server for anything: no request, no analytics, no fonts, no script or image from another site, no cookie.
- It never sends the browser anywhere without a tap on a page that shows where, and never to an address taken from the
  address it was opened with on the way back; only to the home's return address that the person confirmed for that sign-in.
- It never runs inside another site's frame.

## Files

| File | What |
| --- | --- |
| `index.html` | What this site is, what this browser remembers, and a button to forget it |
| `start.html` | Served at `/start` |
| `signed-in.html` | Served at `/signed-in`: the return address registered at every maker |
| `404.html` | Any other path. Also does the work of `/start/` and `/signed-in/` on a host that serves no bare names |
| `relay.js`, `relay.css` | All of the behaviour and the looks |
| `CNAME`, `.nojekyll` | For GitHub Pages: the custom domain, and "publish the files as they are" |
| `_headers` | For hosts that can set headers (Cloudflare Pages, Netlify). GitHub Pages ignores it |
| `robots.txt` | Keeps the site out of search engines |

## Hosting (GitHub Pages)

1. Put these files at the top of a repository that holds nothing else. It must be **public** on a free GitHub account
   (Pages from a private repository needs a paid plan). Nothing here is secret.
2. Repository Settings → Pages → Source "Deploy from a branch", the default branch, folder `/ (root)`.
3. At the domain's registrar add a DNS record: type `CNAME`, name `my`, value `<github-user>.github.io`.
4. Settings → Pages → Custom domain `my.saulora.com`, wait for the DNS check, then tick **Enforce HTTPS** (the
   certificate can take up to an hour the first time).
5. Check: `https://my.saulora.com/` shows the front page; `https://my.saulora.com/signed-in` says there is nothing to do;
   `https://my.saulora.com/start` says the link is not complete; `http://my.saulora.com/` redirects to https.

GitHub Pages cannot send response headers. What that costs, and how the page makes up for it:

| Missing header | Cost | What stands in |
| --- | --- | --- |
| `Content-Security-Policy` | none | The same policy in a `<meta>` tag at the top of every page |
| `frame-ancestors` / `X-Frame-Options` | A `<meta>` policy cannot forbid framing | `relay.js` does nothing when it is not the top page |
| `Referrer-Policy` | none | `<meta name="referrer" content="no-referrer">`; the code is also taken out of the address bar before the browser is sent on |
| `Cache-Control: no-store` | The pages are cached for some minutes | They are the same for everyone and hold nothing of the visitor's |

The host's own access log sees the address the maker sent the browser to, with the code in it. That is why the code must be
useless alone (PKCE, see `docs/sign-in-relay.md` in the Saulora repository).

Another host: Cloudflare Pages serves the same folder and reads `_headers`, which closes the framing gap with a real header.

## Changing it

The source is `deploy/sign-in-relay/` in the Saulora repository, with its tests (`tests/test_sign_in_relay_page.py`). Change
it there, run the tests, and copy the folder here.
