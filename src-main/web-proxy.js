'use strict';

/**
 * Desktop equivalents of the webpack devServer proxies.
 *
 * The renderer is written against same-origin relative paths:
 *   /api/paas/v4/*  -> https://open.bigmodel.cn
 *   /api/*          -> https://forum.ctspace.xyz (创客次元)
 *   /netease/*      -> https://music.163.com (SKY Music)
 *   /pdrive/*       -> local pdrive gateway (../skyeditor-pdrive/gateway.cjs)
 *
 * In the browser these are served by webpack-dev-server. In the packaged desktop app
 * they must be served by the main process, otherwise the custom protocol returns 400
 * and account / cloud / extension library / AI / music features all fail.
 */

const http = require('http');
const https = require('https');
const zlib = require('zlib');
const {handleRequest, createPdriveGateway} = require('./pdrive-gateway.cjs');

const LOOPBACK_ORIGIN = 'http://localhost:8601';
const UPLOAD_CHUNK_PATH_RE = /^\/api\/file\/upload\/[A-Za-z0-9_-]{1,128}\/\d{1,6}$/;

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade'
]);

const REQUEST_STRIP_HEADERS = new Set([
    'host',
    'connection',
    'content-length',
    'transfer-encoding',
    'accept-encoding',
    'origin',
    'referer'
]);

function headersToObject(headers) {
    const out = {};
    headers.forEach((value, key) => {
        out[key.toLowerCase()] = value;
    });
    return out;
}

function mergeCookies(...strings) {
    const map = new Map();
    for (const str of strings) {
        if (!str) continue;
        for (const item of String(str).split(';')) {
            const pair = item.trim();
            if (!pair) continue;
            const eq = pair.indexOf('=');
            if (eq <= 0) continue;
            map.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
        }
    }
    return Array.from(map.entries()).map(([name, value]) => `${name}=${value}`).join('; ');
}

function createCookieJar() {
    const cookies = new Map();
    return {
        store(setCookieValues) {
            for (const raw of setCookieValues || []) {
                const parts = String(raw).split(';');
                const first = parts.shift() || '';
                const eq = first.indexOf('=');
                if (eq <= 0) continue;
                const name = first.slice(0, eq).trim();
                const value = first.slice(eq + 1).trim();
                let remove = false;
                for (const attr of parts) {
                    const text = attr.trim();
                    const lower = text.toLowerCase();
                    if (lower === 'max-age=0' || lower === 'max-age=-1') remove = true;
                    if (/^max-age=\-?\d+$/i.test(text) && Number(text.split('=')[1]) <= 0) remove = true;
                }
                if (remove) cookies.delete(name);
                else if (value !== '') cookies.set(name, value);
                else cookies.delete(name);
            }
        },
        headerString() {
            return Array.from(cookies.entries()).map(([name, value]) => `${name}=${value}`).join('; ');
        },
        clear() {
            cookies.clear();
        }
    };
}

function rewriteSetCookie(raw) {
    return String(raw)
        .split(';')
        .map(part => part.trim())
        .filter(part => part && !/^domain\s*=/i.test(part))
        .join('; ');
}

function buildResponseHeaders(res, options) {
    const headers = new Headers();
    const raw = res.headers || {};
    const setCookies = Array.isArray(raw['set-cookie']) ? raw['set-cookie'] : [];
    for (const [name, value] of Object.entries(raw)) {
        const lower = name.toLowerCase();
        if (HOP_BY_HOP_RESPONSE_HEADERS.has(lower)) continue;
        if (options.stripEncoding && (lower === 'content-encoding' || lower === 'content-length')) continue;
        if (lower === 'set-cookie') {
            for (const cookie of Array.isArray(value) ? value : [value]) {
                const rewritten = options.rewriteSetCookie ? rewriteSetCookie(cookie) : cookie;
                headers.append('set-cookie', rewritten);
            }
            continue;
        }
        if (Array.isArray(value)) {
            for (const item of value) headers.append(name, item);
        } else if (value !== undefined) {
            headers.set(name, value);
        }
    }
    if (options.extraHeaders) {
        for (const [name, value] of Object.entries(options.extraHeaders)) {
            headers.set(name, value);
        }
    }
    if (setCookies.length && options.onSetCookie) {
        options.onSetCookie(setCookies);
    }
    // The body we hand back is already decoded, so never advertise compression.
    headers.delete('content-encoding');
    headers.delete('content-length');
    return headers;
}

async function readRequestBody(request) {
    const method = String(request.method || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD') return null;
    try {
        const buffer = Buffer.from(await request.arrayBuffer());
        return buffer.length ? buffer : null;
    } catch (error) {
        return null;
    }
}

function pipeUpstreamResponse(request, upstream, options) {
    return new Promise((resolve, reject) => {
        const method = String(request.method || 'GET').toUpperCase();
        const headers = {};
        const incoming = headersToObject(request.headers);
        for (const [name, value] of Object.entries(incoming)) {
            if (REQUEST_STRIP_HEADERS.has(name)) continue;
            headers[name] = value;
        }
        headers['accept-encoding'] = 'identity';
        if (options.headers) {
            for (const [name, value] of Object.entries(options.headers)) {
                if (value !== undefined && value !== null) headers[name.toLowerCase()] = value;
            }
        }
        if (options.body) {
            headers['content-length'] = String(options.body.length);
        } else {
            delete headers['content-length'];
        }

        const transport = upstream.protocol === 'http:' ? http : https;
        const req = transport.request(upstream, {
            method,
            headers,
            timeout: options.timeoutMs || 120000
        }, res => {
            const status = res.statusCode || 502;
            const noBody = method === 'HEAD' || status === 204 || status === 304;

            let stream = res;
            const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
            let decompressor = null;
            if (encoding === 'gzip') decompressor = zlib.createGunzip();
            else if (encoding === 'br') decompressor = zlib.createBrotliDecompress();
            else if (encoding === 'deflate') decompressor = zlib.createInflate();
            if (decompressor) {
                res.on('error', error => decompressor.destroy(error));
                stream = res.pipe(decompressor);
            }

            const responseHeaders = buildResponseHeaders(res, {
                rewriteSetCookie: Boolean(options.rewriteSetCookie),
                onSetCookie: options.onSetCookie,
                extraHeaders: options.responseHeaders
            });

            if (noBody) {
                res.resume();
                resolve(new Response(null, {status, statusText: res.statusMessage || '', headers: responseHeaders}));
                return;
            }

            const body = new ReadableStream({
                start(controller) {
                    stream.on('data', chunk => {
                        try {
                            controller.enqueue(new Uint8Array(chunk));
                        } catch (error) {
                            try { controller.error(error); } catch (e) { /* ignore */ }
                        }
                    });
                    stream.on('end', () => {
                        try { controller.close(); } catch (e) { /* ignore */ }
                    });
                    stream.on('error', error => {
                        try { controller.error(error); } catch (e) { /* ignore */ }
                    });
                },
                cancel() {
                    try { req.destroy(); } catch (e) { /* ignore */ }
                    try { res.destroy(); } catch (e) { /* ignore */ }
                    if (decompressor) {
                        try { decompressor.destroy(); } catch (e) { /* ignore */ }
                    }
                }
            });

            resolve(new Response(body, {status, statusText: res.statusMessage || '', headers: responseHeaders}));
        });

        req.on('timeout', () => {
            req.destroy(new Error('Upstream request timed out'));
        });
        req.on('error', error => {
            reject(error);
        });
        if (options.body) req.write(options.body);
        req.end();
    });
}

function jsonResponse(status, payload) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store'
        }
    });
}

function createWebProxyHandler() {
    const ingressCookies = createCookieJar();
    const neteaseCookies = createCookieJar();
    const gateway = createPdriveGateway();

    const handlePdrive = async (request, parsedURL) => {
        const path = parsedURL.pathname.slice('/pdrive'.length) || '/';
        const query = parsedURL.search ? parsedURL.search.slice(1) : '';
        const method = String(request.method || 'GET').toUpperCase();
        let rawBuffer = null;
        if (method !== 'GET' && method !== 'HEAD') {
            rawBuffer = Buffer.from(await request.arrayBuffer());
        }
        const headers = headersToObject(request.headers);
        headers.host = 'localhost';
        headers.origin = 'http://localhost';
        const uploadChunk = method === 'POST' && UPLOAD_CHUNK_PATH_RE.test(path);
        const result = await handleRequest(gateway, {
            method,
            path,
            query,
            headers,
            rawBody: rawBuffer && !uploadChunk ? rawBuffer.toString('utf8') : '',
            rawBuffer: uploadChunk ? (rawBuffer || Buffer.alloc(0)) : null
        }, {allowOrigin: 'tw-editor://.'});
        return new Response(JSON.stringify(result.json), {
            status: result.status,
            headers: {
                'content-type': 'application/json; charset=utf-8',
                'cache-control': 'no-store',
                'x-content-type-options': 'nosniff'
            }
        });
    };

    const handleBigModelProxy = async (request, parsedURL) => {
        if (request.method === 'OPTIONS') {
            return new Response(null, {
                status: 200,
                headers: {
                    'access-control-allow-origin': request.headers.get('origin') || '*',
                    'access-control-allow-methods': 'POST, GET, OPTIONS',
                    'access-control-allow-headers': 'authorization, content-type',
                    'access-control-max-age': '3600'
                }
            });
        }
        const body = await readRequestBody(request);
        const upstream = new URL(parsedURL.pathname + parsedURL.search, 'https://open.bigmodel.cn');
        return pipeUpstreamResponse(request, upstream, {
            body,
            headers: {
                origin: LOOPBACK_ORIGIN,
                referer: `${LOOPBACK_ORIGIN}/`
            },
            responseHeaders: {
                'cache-control': 'no-transform',
                'x-accel-buffering': 'no'
            },
            timeoutMs: 600000
        });
    };

    const handleCtspaceProxy = async (request, parsedURL) => {
        const body = await readRequestBody(request);
        const incoming = headersToObject(request.headers);
        const headerValue = mergeCookies(ingressCookies.headerString(), incoming.cookie || '');
        const upstream = new URL(parsedURL.pathname + parsedURL.search, 'https://forum.ctspace.xyz');
        return pipeUpstreamResponse(request, upstream, {
            body,
            headers: {
                cookie: headerValue || undefined,
                origin: LOOPBACK_ORIGIN,
                referer: `${LOOPBACK_ORIGIN}/`
            },
            rewriteSetCookie: true,
            onSetCookie: cookies => ingressCookies.store(cookies)
        });
    };

    const handleNeteaseProxy = async (request, parsedURL) => {
        const body = await readRequestBody(request);
        const innerPath = parsedURL.pathname.slice('/netease'.length) || '/';
        const params = new URLSearchParams(parsedURL.search);
        let stripAuth = false;
        const extraCookies = [];
        const kept = [];
        for (const [key, value] of params.entries()) {
            if (key === '__nc') {
                stripAuth = value !== '0';
            } else if (key === '__ck') {
                if (value) extraCookies.push(value);
            } else {
                kept.push([key, value]);
            }
        }
        const forwarded = new URLSearchParams();
        for (const [key, value] of kept) forwarded.append(key, value);
        const query = forwarded.toString();
        const upstream = new URL(`https://music.163.com${innerPath}${query ? `?${query}` : ''}`);

        const incoming = headersToObject(request.headers);
        let cookie = mergeCookies(neteaseCookies.headerString(), incoming.cookie || '');
        if (stripAuth && cookie) {
            const authKeys = new Set(['MUSIC_U', 'MUSIC_A', '__csrf', 'NMTID']);
            cookie = cookie
                .split(';')
                .map(pair => pair.trim())
                .filter(pair => {
                    if (!pair) return false;
                    const eq = pair.indexOf('=');
                    const name = (eq === -1 ? pair : pair.slice(0, eq)).trim();
                    return !authKeys.has(name);
                })
                .join('; ');
        }
        const merged = [cookie, ...extraCookies].filter(Boolean).join('; ');
        return pipeUpstreamResponse(request, upstream, {
            body,
            headers: {
                cookie: merged ? `${merged}; os=pc; appver=8.0.0` : 'os=pc; appver=8.0.0',
                referer: 'https://music.163.com/',
                'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36'
            },
            rewriteSetCookie: true,
            onSetCookie: cookies => neteaseCookies.store(cookies)
        });
    };

    return async function handleWebProxy(request) {
        let parsedURL;
        try {
            parsedURL = new URL(request.url);
        } catch (error) {
            return null;
        }
        const pathname = parsedURL.pathname;
        const isProxyPath =
            pathname === '/pdrive' || pathname.startsWith('/pdrive/') ||
            pathname === '/netease' || pathname.startsWith('/netease/') ||
            pathname === '/api' || pathname.startsWith('/api/') ||
            pathname === '/__sky_build';
        if (!isProxyPath) return null;

        try {
            if (pathname === '/__sky_build') {
                return jsonResponse(200, {buildId: `desktop-${Date.now()}`});
            }
            if (pathname === '/pdrive' || pathname.startsWith('/pdrive/')) {
                return await handlePdrive(request, parsedURL);
            }
            if (pathname === '/netease' || pathname.startsWith('/netease/')) {
                return await handleNeteaseProxy(request, parsedURL);
            }
            if (pathname === '/api/paas/v4' || pathname.startsWith('/api/paas/v4/')) {
                return await handleBigModelProxy(request, parsedURL);
            }
            return await handleCtspaceProxy(request, parsedURL);
        } catch (error) {
            console.error('[desktop web proxy]', pathname, error);
            return jsonResponse(502, {
                error: 'desktop_proxy_failed',
                message: error && error.message ? error.message : String(error)
            });
        }
    };
}

module.exports = {createWebProxyHandler};
