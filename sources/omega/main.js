/**
 * @name Omega Scans (Beta)
 * @version 1.0
 * @lang en
 * @iconUrl https://omegascans.org/favicon.ico
 *
 * Adapted from FanaCumik-API by MasFana (MIT).
 *
 * Uses the site's public JSON API (api.omegascans.org). The catalog is almost
 * entirely adult and the API exposes no per-title adult flag (listings carry no tags),
 * so every entry is tagged "Adult" and the Spicy Filter hides them all. With
 * options.hideAdult set, listings return nothing.
 */

const API_URL = 'https://api.omegascans.org';
const SITE_URL = 'https://omegascans.org';

const httpGet = globalThis.httpGet;

function headers() {
    return {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept': 'application/json'
    };
}

async function getJson(url) {
    const body = (await httpGet(url, { headers: headers() })).body;
    return typeof body === 'string' ? JSON.parse(body) : body;
}

function parseIsoDate(s) {
    if (!s) return 0;
    const t = Date.parse(String(s).trim());
    if (isNaN(t)) return 0;
    return t.toFixed(0);
}

function stripHtml(input) {
    if (!input) return '';
    return String(input)
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#0?39;|&apos;/gi, "'")
        .replace(/&ldquo;|&rdquo;/gi, '"')
        .replace(/&lsquo;|&rsquo;/gi, "'")
        .replace(/&hellip;/gi, '...')
        .replace(/&amp;/gi, '&')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function seriesUrl(slug) {
    return SITE_URL + '/series/' + slug;
}

function slugFromUrl(url) {
    const m = String(url).match(/\/series\/([^/?#]+)/);
    return m ? m[1] : '';
}

function toManga(item) {
    return {
        title: item.title,
        url: seriesUrl(item.series_slug),
        coverUrl: item.thumbnail || '',
        status: item.status || 'Unknown',
        description: stripHtml(item.description),
        author: '',
        artist: '',
        genres: ['Adult'],
        lastUpdate: parseIsoDate(item.updated_at)
    };
}

function queryUrl(orderBy, page, extra) {
    const p = page > 1 ? page : 1;
    return API_URL + '/query?series_type=Comic&perPage=20&order=desc&orderBy=' + orderBy +
        '&page=' + p + (extra || '');
}

async function listing(url, options) {
    if (options && options.hideAdult) return [];
    const data = await getJson(url);
    return (data.data || []).map(toManga);
}

async function getPopularManga(page, options) {
    try {
        return await listing(queryUrl('total_views', page), options);
    } catch (error) {
        console.log('Error fetching popular manga: ' + error);
        return [];
    }
}

async function getLatestManga(page, options) {
    try {
        return await listing(queryUrl('latest', page), options);
    } catch (error) {
        console.log('Error fetching latest manga: ' + error);
        return [];
    }
}

async function searchManga(query, page, options) {
    try {
        return await listing(queryUrl('latest', page, '&query_string=' + encodeURIComponent(query)), options);
    } catch (error) {
        console.log('Search error: ' + error);
        return [];
    }
}

// Paid chapters (price > 0) stay locked until free_at passes; they have no pages, so skip
// them. Offline replays use the fixture capture time so goldens stay stable.
function nowMs() {
    return globalThis.OFFLINE ? Date.parse('2026-12-03T15:00:00Z') : Date.now();
}

function isLocked(c, now) {
    if (!(c.price > 0)) return false;
    const t = c.free_at ? Date.parse(c.free_at) : NaN;
    return isNaN(t) || t > now;
}

async function fetchChapters(slug, seriesId) {
    const data = await getJson(API_URL + '/chapter/query?page=1&perPage=10000&series_id=' + seriesId);
    const now = nowMs();
    const chapters = (data.data || []).filter(function (c) { return !isLocked(c, now); }).map(function (c) {
        const m = String(c.chapter_name || '').match(/\d+(?:\.\d+)?/g);
        const number = m ? parseFloat(m[m.length - 1]) : -1.0;
        return {
            name: c.chapter_name || ('Chapter ' + number),
            url: seriesUrl(slug) + '/' + c.chapter_slug,
            number: number,
            uploadDate: parseIsoDate(c.created_at)
        };
    });
    chapters.sort(function (a, b) { return b.number - a.number; });
    return chapters;
}

async function getMangaDetails(url) {
    try {
        const slug = slugFromUrl(url);
        const d = await getJson(API_URL + '/series/' + slug);
        if (!d || !d.id || !d.title) return null;
        const genres = (d.tags || []).map(t => t.name).filter(Boolean);
        if (genres.indexOf('Adult') === -1) genres.push('Adult');
        const author = d.author || '';
        const manga = {
            title: d.title,
            url: seriesUrl(slug),
            coverUrl: d.thumbnail || '',
            status: d.status || 'Unknown',
            description: stripHtml(d.description),
            author: author,
            artist: author,
            genres: genres,
            lastUpdate: 0
        };
        let chapters = [];
        try {
            chapters = await fetchChapters(slug, d.id);
        } catch (e) {
            console.log('Error fetching chapters: ' + e);
        }
        if (chapters.length > 0) manga.lastUpdate = chapters[0].uploadDate || 0;
        return { manga: manga, chapters: chapters };
    } catch (error) {
        console.log('Error getting manga details: ' + error);
        return null;
    }
}

async function getChapterList(url) {
    try {
        const slug = slugFromUrl(url);
        const d = await getJson(API_URL + '/series/' + slug);
        return await fetchChapters(slug, d.id);
    } catch (error) {
        console.log('Error getting chapter list: ' + error);
        return [];
    }
}

async function getPageList(url) {
    try {
        const m = String(url).match(/\/series\/([^/?#]+)\/([^/?#]+)/);
        if (!m) return [];
        const data = await getJson(API_URL + '/chapter/' + m[1] + '/' + m[2]);
        const images = data && data.chapter && data.chapter.chapter_data && data.chapter.chapter_data.images;
        return images || [];
    } catch (error) {
        console.log('Error getting page list: ' + error);
        return [];
    }
}
