/**
 * @name Elf Toon (Beta)
 * @version 1.0
 * @lang en
 * @iconUrl https://elftoon.net/favicon.ico
 */

// Adapted from FanaCumik-API by MasFana (MIT).
//
// Elf Toon is a Next.js App Router site. Listing and search have JSON endpoints
// (/api/series, /api/search). Series and reader pages are server-rendered: the
// description, chapter list and page images live in the RSC flight payload pushed to
// self.__next_f, so those string literals are decoded and parsed as JSON.
// Chapters behind the coin paywall (isLocked) have no readable images and are left out.
const BASE_URL = 'https://elftoon.net';

/** @type {function(string, Object=): Promise<{body: string, url: string, status: number}>} */
const httpGet = globalThis.httpGet;

function defaultHeaders(json) {
    return {
        'User-Agent': 'Mangasteen/1.0',
        'Accept': json ? 'application/json' : 'text/html,application/xhtml+xml'
    };
}

function absolutize(src) {
    if (!src) return '';
    if (src.startsWith('http')) return src;
    return BASE_URL + (src.startsWith('/') ? '' : '/') + src;
}

// ISO-8601 -> Unix ms number; 0 when missing (an empty string would drop the record).
function parseIsoDate(s) {
    if (!s) return 0;
    const t = Date.parse(String(s).trim());
    return isNaN(t) ? 0 : t;
}

function titleCase(slug) {
    return String(slug).split('-').filter(Boolean)
        .map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function seriesUrl(slug) {
    return BASE_URL + '/series/comic/' + slug;
}

function slugFromUrl(url) {
    const m = String(url).match(/\/series\/comic\/([^\/?#]+)/);
    return m ? m[1] : '';
}

// "Ongoing" / "Completed" / "On hiatus" from the site's ONGOING / COMPLETED / ON_HIATUS.
function prettyStatus(s) {
    if (!s) return 'Unknown';
    const t = String(s).toLowerCase().replace(/_/g, ' ');
    return t.charAt(0).toUpperCase() + t.slice(1);
}

// Genres from the listing API are slugs only. The site flags adult series with `nsfw`;
// surface that as an "Adult" tag so the host's Spicy Filter can see it.
function listingGenres(item) {
    const out = (item.genres || []).map(g => g.genre && g.genre.slug ? titleCase(g.genre.slug) : '')
        .filter(Boolean);
    if (item.nsfw && out.indexOf('Adult') === -1) out.push('Adult');
    return out;
}

function toListing(item, genres) {
    const chapters = item.chapters || [];
    return {
        title: item.title || '',
        url: seriesUrl(item.slug),
        coverUrl: absolutize(item.coverImage),
        status: prettyStatus(item.status),
        description: '',
        author: '',
        artist: '',
        genres: genres,
        lastUpdate: chapters.length > 0 ? parseIsoDate(chapters[0].publishedAt) : 0
    };
}

async function listSeries(sort, page, options) {
    const p = page > 1 ? Math.floor(page) : 1;
    const url = BASE_URL + '/api/series?page=' + p + '&sort=' + sort;
    const data = JSON.parse((await httpGet(url, { headers: defaultHeaders(true) })).body);
    let items = data.data || [];
    // The API has no adult filter, so drop flagged series here.
    if (options && options.hideAdult) items = items.filter(i => !i.nsfw && !i.isMature);
    return items.map(i => toListing(i, listingGenres(i)));
}

async function getPopularManga(page, options) {
    try {
        return await listSeries('popular', page, options);
    } catch (error) {
        console.log('Error fetching popular manga: ' + error);
        return [];
    }
}

async function getLatestManga(page, options) {
    try {
        return await listSeries('latest', page, options);
    } catch (error) {
        console.log('Error fetching latest manga: ' + error);
        return [];
    }
}

// /api/search has no paging, so only page 1 returns anything.
async function searchManga(query, page, options) {
    try {
        if (page > 1) return [];
        const url = BASE_URL + '/api/search?q=' + encodeURIComponent(query);
        const data = JSON.parse((await httpGet(url, { headers: defaultHeaders(true) })).body);
        let items = data.series || [];
        if (options && options.hideAdult) {
            items = items.filter(i => !i.isMature && !(i.nsfwGenreSlugs && i.nsfwGenreSlugs.length));
        }
        return items.map(i => {
            const genres = (i.nsfwGenreSlugs || []).map(titleCase);
            if (genres.length) genres.push('Adult');
            return toListing(i, genres);
        });
    } catch (error) {
        console.log('Search error: ' + error);
        return [];
    }
}

// Concatenate every flight chunk: each push argument is a JSON string literal.
function flight(html) {
    const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
    let out = '';
    let m;
    while ((m = re.exec(html)) !== null) {
        try { out += JSON.parse(m[1]); } catch (e) { /* skip undecodable chunk */ }
    }
    return out;
}

// JSON value (object or array) starting at the first `{` / `[` at or after `from`.
function jsonAt(text, from) {
    let i = from;
    while (i < text.length && text[i] !== '{' && text[i] !== '[') i++;
    let depth = 0, inStr = false;
    for (let j = i; j < text.length; j++) {
        const c = text[j];
        if (inStr) {
            if (c === '\\') j++;
            else if (c === '"') inStr = false;
        } else if (c === '"') inStr = true;
        else if (c === '{' || c === '[') depth++;
        else if (c === '}' || c === ']') {
            depth--;
            if (depth === 0) return JSON.parse(text.slice(i, j + 1));
        }
    }
    return null;
}

function seriesData(html) {
    const f = flight(html);
    const si = f.indexOf('"series":{');
    if (si < 0) return null;
    const series = jsonAt(f, si + '"series":'.length);
    const ci = f.indexOf('"chapters":[', si);
    const chapters = ci < 0 ? [] : (jsonAt(f, ci + '"chapters":'.length) || []);
    const pm = f.slice(si).match(/"currentPage":(\d+),"totalPages":(\d+)/);
    return { series: series, chapters: chapters, totalPages: pm ? parseInt(pm[2], 10) : 1 };
}

async function fetchSeriesPage(slug, page) {
    const url = seriesUrl(slug) + (page > 1 ? '?page=' + page : '');
    return seriesData((await httpGet(url, { headers: defaultHeaders(false) })).body);
}

function toChapter(slug, ch) {
    const n = parseFloat(ch.number);
    return {
        name: 'Chapter ' + ch.number + (ch.title && String(ch.title) !== String(ch.number) ? ' - ' + ch.title : ''),
        url: seriesUrl(slug) + '/chapter/' + ch.number,
        number: isNaN(n) ? -1 : n,
        uploadDate: parseIsoDate(ch.publishedAt)
    };
}

// The series page paginates its chapter list (100 per page, ascending). Pull every page
// and return newest first, skipping coin-locked chapters.
async function fetchChapters(slug, firstPage) {
    let first = firstPage || await fetchSeriesPage(slug, 1);
    if (!first) return [];
    let rows = first.chapters.slice();
    for (let p = 2; p <= first.totalPages && p <= 20; p++) {
        const next = await fetchSeriesPage(slug, p);
        if (next) rows = rows.concat(next.chapters);
    }
    const seen = {};
    const chapters = [];
    for (const ch of rows) {
        if (ch.isLocked || seen[ch.number] !== undefined) continue;
        seen[ch.number] = true;
        chapters.push(toChapter(slug, ch));
    }
    chapters.sort((a, b) => b.number - a.number);
    return chapters;
}

async function getMangaDetails(url) {
    try {
        const slug = slugFromUrl(url);
        if (!slug) return null;
        const first = await fetchSeriesPage(slug, 1);
        if (!first || !first.series) return null;
        const s = first.series;
        const chapters = await fetchChapters(slug, first);
        const genres = (s.genres || []).map(g => g.name).filter(Boolean);
        if (s.nsfw && genres.indexOf('Adult') === -1) genres.push('Adult');
        return {
            manga: {
                title: s.title || '',
                url: seriesUrl(slug),
                coverUrl: absolutize(s.coverImage),
                status: prettyStatus(s.status),
                description: s.description || '',
                author: '',
                artist: '',
                genres: genres,
                lastUpdate: chapters.length > 0 ? chapters[0].uploadDate : parseIsoDate(s.updatedAt)
            },
            chapters: chapters
        };
    } catch (error) {
        console.log('Error getting manga details: ' + error);
        return null;
    }
}

async function getChapterList(url) {
    try {
        const slug = slugFromUrl(url);
        return slug ? await fetchChapters(slug, null) : [];
    } catch (error) {
        console.log('Error getting chapter list: ' + error);
        return [];
    }
}

async function getPageList(url) {
    try {
        const html = (await httpGet(String(url), { headers: defaultHeaders(false) })).body;
        const f = flight(html);
        const pi = f.indexOf('"pages":[');
        if (pi < 0) return [];
        const pages = jsonAt(f, pi + '"pages":'.length) || [];
        const out = [];
        for (const p of pages) {
            const src = absolutize(p.imageUrl);
            if (src && out.indexOf(src) === -1) out.push(src);
        }
        return out;
    } catch (error) {
        console.log('Error getting page list: ' + error);
        return [];
    }
}
