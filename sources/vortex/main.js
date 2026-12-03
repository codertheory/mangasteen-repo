/**
 * @name VortexScans (Beta)
 * @version 1.0
 * @lang en
 * @iconUrl https://vortexscans.org/favicon.ico
 *
 * Adapted from FanaCumik-API by MasFana (MIT).
 *
 * The site is a server-rendered app that embeds its data as a serialized payload in
 * the HTML (initialPosts on /series, a chapter list on a series page, displaySrc on a
 * chapter page). Listings, chapters and pages are read from that payload because it
 * carries genres, dates and every chapter; the visible markup does not.
 *
 * The site's contentRating filter is not usable for the Spicy Filter (most series have
 * no rating set, so it drops almost the whole catalog). Listings carry genres instead.
 */

const BASE_URL = 'https://vortexscans.org';

const httpGet = globalThis.httpGet;
const ksoupSelect = globalThis.ksoupSelect || function () { return []; };

function defaultHeaders() {
    return {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    };
}

// Undo the escaping of a string literal in the serialized payload (\", \\, \uXXXX, \xXX).
function unescapePayload(s) {
    return s.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, function (_, c) {
        if (c.length > 1) return String.fromCharCode(parseInt(c.slice(1), 16));
        if (c === 'n') return '\n';
        if (c === 't') return '\t';
        return c;
    });
}

// ISO-8601 → Unix ms as a numeric string; 0 when absent or unparseable.
function parseIsoDate(s) {
    if (!s) return 0;
    const t = Date.parse(String(s).trim());
    if (isNaN(t)) return 0;
    return t.toFixed(0);
}

function seriesUrl(slug) {
    return BASE_URL + '/series/' + slug.replace(/ /g, '%20');
}

function statusLabel(raw) {
    if (!raw) return 'Unknown';
    const s = raw.toLowerCase();
    return s.charAt(0).toUpperCase() + s.slice(1);
}

const POST_RE = /\{id:\d+,slug:"((?:[^"\\]|\\.)*)",postTitle:"((?:[^"\\]|\\.)*)",featuredImage:"((?:[^"\\]|\\.)*)"/g;

// Series cards from the listing payload (/series, search results).
function parseListing(html) {
    const starts = [];
    let m;
    POST_RE.lastIndex = 0;
    while ((m = POST_RE.exec(html)) !== null) {
        starts.push({ at: m.index, slug: unescapePayload(m[1]), title: unescapePayload(m[2]), cover: unescapePayload(m[3]) });
    }
    const results = [];
    const seen = {};
    for (let i = 0; i < starts.length; i++) {
        const s = starts[i];
        if (seen[s.slug]) continue;
        seen[s.slug] = true;
        const seg = html.slice(s.at, i + 1 < starts.length ? starts[i + 1].at : s.at + 6000);

        const genres = [];
        const gStart = seg.indexOf('genres:');
        const cStart = seg.indexOf('chapters:');
        if (gStart !== -1) {
            const gSeg = seg.slice(gStart, cStart > gStart ? cStart : undefined);
            const gRe = /name:"((?:[^"\\]|\\.)*)"/g;
            let g;
            while ((g = gRe.exec(gSeg)) !== null) genres.push(unescapePayload(g[1]));
        }

        let lastUpdate = 0;
        const dRe = /createdAt:"([^"]+)"/g;
        let d;
        while ((d = dRe.exec(seg)) !== null) {
            const t = Date.parse(d[1]);
            if (!isNaN(t) && t > lastUpdate) lastUpdate = t;
        }

        const statusM = seg.match(/seriesStatus:"([A-Z_]*)"/);
        results.push({
            title: s.title,
            url: seriesUrl(s.slug),
            coverUrl: s.cover,
            status: statusLabel(statusM ? statusM[1] : ''),
            description: '',
            author: '',
            artist: '',
            genres: genres,
            lastUpdate: lastUpdate ? lastUpdate.toFixed(0) : 0
        });
    }
    return results;
}

function listingUrl(sortBy, page, query) {
    const p = page > 1 ? page : 1;
    let url = BASE_URL + '/series?page=' + p;
    if (sortBy) url += '&sortBy=' + sortBy;
    if (query) url += '&searchTerm=' + encodeURIComponent(query);
    return url;
}

async function getPopularManga(page, options) {
    try {
        const html = (await httpGet(listingUrl('popular', page), { headers: defaultHeaders() })).body;
        return parseListing(html);
    } catch (error) {
        console.log('Error fetching popular manga: ' + error);
        return [];
    }
}

async function getLatestManga(page, options) {
    try {
        const html = (await httpGet(listingUrl('latest_chapters', page), { headers: defaultHeaders() })).body;
        return parseListing(html);
    } catch (error) {
        console.log('Error fetching latest manga: ' + error);
        return [];
    }
}

async function searchManga(query, page, options) {
    try {
        const html = (await httpGet(listingUrl('', page, query), { headers: defaultHeaders() })).body;
        return parseListing(html);
    } catch (error) {
        console.log('Search error: ' + error);
        return [];
    }
}

// Chapters from the series page payload: {id:N,slug:"chapter-12",number:12,title:"",...createdAt:"..."}.
// Locked (paid or early-access) chapters are listed too; their page list is empty.
function parseChapters(html, slug) {
    const re = /\{id:\d+,slug:"(chapter-[^"]+)",number:([\d.]+),title:"((?:[^"\\]|\\.)*)"[^}]*?createdAt:"([^"]+)"/g;
    const chapters = [];
    const seen = {};
    let m;
    while ((m = re.exec(html)) !== null) {
        if (seen[m[1]]) continue;
        seen[m[1]] = true;
        const number = parseFloat(m[2]);
        const title = unescapePayload(m[3]).trim();
        chapters.push({
            name: title ? 'Chapter ' + number + ' - ' + title : 'Chapter ' + number,
            url: seriesUrl(slug) + '/' + m[1],
            number: isNaN(number) ? -1.0 : number,
            uploadDate: parseIsoDate(m[4])
        });
    }
    chapters.sort(function (a, b) { return b.number - a.number; });
    return chapters;
}

function slugFromUrl(url) {
    const m = String(url).match(/\/series\/([^/?#]+)/);
    if (!m) return '';
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
}

function parseDetails(html, url) {
    const titleEl = ksoupSelect(html, 'h1')[0];
    const ogImage = ksoupSelect(html, 'meta[property="og:image"]')[0];
    const descEl = ksoupSelect(html, '[itemprop="description"]')[0];
    const genres = ksoupSelect(html, 'a[itemprop="genre"]')
        .map(a => a.text.trim())
        .filter((g, i, arr) => g && arr.indexOf(g) === i);

    let author = '';
    const authorM = html.match(/"author":\{"@type":"Person","name":"((?:[^"\\]|\\.)*)"/);
    if (authorM) author = unescapePayload(authorM[1]).trim();

    let status = 'Unknown';
    const statusM = html.match(/Status<\/dt><dd[^>]*>(?:<[^>]*>)*\s*([A-Za-z ]+?)\s*</);
    if (statusM) status = statusM[1].trim();

    // The JSON-LD image is the real cover; og:image is a generated share card.
    const ldImage = html.match(/"image":"(https:[^"]+)"/);
    return {
        title: titleEl ? titleEl.text.trim() : '',
        url: url,
        coverUrl: ldImage ? ldImage[1] : (ogImage ? (ogImage.attr['content'] || '') : ''),
        status: status,
        description: descEl ? descEl.text.trim() : '',
        author: author,
        artist: author,
        genres: genres,
        lastUpdate: 0
    };
}

async function getMangaDetails(url) {
    try {
        const html = (await httpGet(url, { headers: defaultHeaders() })).body;
        const manga = parseDetails(html, url);
        const chapters = parseChapters(html, slugFromUrl(url));
        if (chapters.length > 0) manga.lastUpdate = chapters[0].uploadDate || 0;
        return { manga: manga, chapters: chapters };
    } catch (error) {
        console.log('Error getting manga details: ' + error);
        return null;
    }
}

async function getChapterList(url) {
    try {
        const html = (await httpGet(url, { headers: defaultHeaders() })).body;
        return parseChapters(html, slugFromUrl(url));
    } catch (error) {
        console.log('Error getting chapter list: ' + error);
        return [];
    }
}

// Page images exist only in the payload as displaySrc:"https://…/page-0001_….jpg",
// already in reading order. Locked chapters have none.
async function getPageList(url) {
    try {
        const html = (await httpGet(url, { headers: defaultHeaders() })).body;
        const pages = [];
        const re = /displaySrc:"(https:[^"]+)"/g;
        let m;
        while ((m = re.exec(html)) !== null) {
            if (pages.indexOf(m[1]) === -1) pages.push(m[1]);
        }
        return pages;
    } catch (error) {
        console.log('Error getting page list: ' + error);
        return [];
    }
}
